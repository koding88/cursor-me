/**
 * One harness CLI process: stdout lines as an async iterable, a hard timeout, and a kill that takes
 * the whole process group with it (harnesses start shells, servers and background jobs of their own).
 */
import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import process from 'node:process'

const KILL_GRACE_MS = 2000
/** After the CLI exits, a background job it left behind can hold stdout open forever. */
const EXIT_DRAIN_MS = 2000
const STDERR_TAIL_CHARS = 2000

export interface HarnessExit {
  code: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  spawnError?: Error
}

export interface HarnessProcess {
  /** Ends when the process is done or stop() is called. */
  lines: AsyncIterable<string>
  /** Valid once `lines` has ended. */
  exit: () => HarnessExit
  stderrTail: () => string
  /** End `lines` now and kill the process group. Safe to call repeatedly and after exit. */
  stop: () => void
}

/** Process groups to take down if this server exits mid-run; they are detached and would survive it. */
const liveGroups = new Set<number>()
let exitHookInstalled = false

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal)
    return true
  }
  catch {
    return false
  }
}

function killTree(child: ChildProcess): void {
  const { pid } = child
  if (pid === undefined)
    return
  if (process.platform === 'win32') {
    if (child.exitCode === null)
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
    return
  }
  if (!signalGroup(pid, 'SIGTERM')) {
    liveGroups.delete(pid)
    return
  }
  setTimeout(() => {
    signalGroup(pid, 'SIGKILL')
    liveGroups.delete(pid)
  }, KILL_GRACE_MS).unref()
}

export function startHarnessProcess(
  bin: string,
  args: string[],
  options: { cwd: string, env: Record<string, string>, timeoutMs: number },
): HarnessProcess {
  const exit: HarnessExit = { code: null, signal: null, timedOut: false }
  const queue: string[] = []
  let partial = ''
  let stderr = ''
  let ended = false
  let stopped = false
  let wake: (() => void) | null = null
  const notify = (): void => {
    wake?.()
    wake = null
  }

  const child = spawn(bin, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })
  if (child.pid !== undefined && process.platform !== 'win32') {
    liveGroups.add(child.pid)
    if (!exitHookInstalled) {
      exitHookInstalled = true
      process.once('exit', () => liveGroups.forEach(pid => signalGroup(pid, 'SIGKILL')))
    }
  }

  let drainTimer: NodeJS.Timeout | undefined
  const end = (): void => {
    if (ended)
      return
    ended = true
    if (partial)
      queue.push(partial)
    clearTimeout(timeout)
    clearTimeout(drainTimer)
    notify()
  }
  const stop = (): void => {
    end()
    if (stopped)
      return
    stopped = true
    child.stdout.destroy()
    child.stderr.destroy()
    killTree(child)
  }
  const timeout = setTimeout(() => {
    exit.timedOut = true
    stop()
  }, options.timeoutMs)

  // Not node:readline: it also splits on U+2028/U+2029, which are legal inside JSON strings.
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    if (ended)
      return
    const parts = (partial + chunk).split('\n')
    partial = parts.pop()!
    queue.push(...parts)
    notify()
  })
  child.stdout.on('error', () => {})
  child.stderr.on('error', () => {})
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS)
  })
  child.on('error', (error) => {
    exit.spawnError = error
    end()
  })
  child.on('exit', (code, signal) => {
    exit.code = code
    exit.signal = signal
    drainTimer = setTimeout(end, EXIT_DRAIN_MS)
  })
  child.on('close', end)

  async function* lines(): AsyncGenerator<string> {
    while (true) {
      while (queue.length > 0) {
        // Whatever is still buffered after a stop is from a run nobody wants any more.
        if (stopped)
          return
        yield queue.shift()!
      }
      if (ended)
        return
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
  }

  return { lines: lines(), exit: () => exit, stderrTail: () => stderr.trim(), stop }
}
