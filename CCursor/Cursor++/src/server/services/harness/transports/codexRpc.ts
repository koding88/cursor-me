/**
 * JSON-RPC over the stdio of one `codex app-server` process ("jsonrpc" is omitted on the wire).
 *
 * Shutdown order matters: Codex puts the shells it starts into their own sessions, so only Codex can
 * take them down. It does so on SIGTERM (within ~30ms) and when stdin closes, which also covers this
 * server dying first. SIGKILL is the fallback for a hung process.
 */
import type { JsonObject } from '../adapters/types'
import { spawn } from 'node:child_process'
import process from 'node:process'
import { obj, str } from '../adapters/shared'

const KILL_GRACE_MS = 2000
const STDERR_TAIL_CHARS = 2000
const METHOD_NOT_FOUND = -32601

export interface CodexRpcHandlers {
  onNotification: (method: string, params: JsonObject) => void
  /** Resolve with the result; undefined means the method is not supported. */
  onRequest: (method: string, params: JsonObject) => Promise<JsonObject | undefined>
  /** The process is gone. Not called after stop(). */
  onExit: (reason: string) => void
}

export interface CodexRpc {
  request: (method: string, params: JsonObject, timeoutMs?: number) => Promise<JsonObject>
  notify: (method: string, params?: JsonObject) => void
  /** Fire-and-forget request, for when nobody is left to read the response. */
  post: (method: string, params: JsonObject) => void
  /** Kill the process and everything it started. Never throws; safe to call repeatedly. */
  stop: () => void
}

interface Pending {
  resolve: (result: JsonObject) => void
  reject: (error: Error) => void
  timer?: NodeJS.Timeout
}

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal)
    return true
  }
  catch {
    return false
  }
}

export function startCodexRpc(
  bin: string,
  args: string[],
  options: { cwd: string, env: Record<string, string> },
  handlers: CodexRpcHandlers,
): CodexRpc {
  const pending = new Map<number, Pending>()
  let nextId = 0
  let partial = ''
  let stderr = ''
  let stopped = false
  let exited = false

  const child = spawn(bin, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })

  const send = (message: JsonObject): void => {
    if (!stopped && !exited && child.stdin.writable)
      child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  const rejectPending = (reason: string): void => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer)
      reject(new Error(reason))
    }
    pending.clear()
  }

  const onGone = (reason: string): void => {
    if (exited)
      return
    exited = true
    rejectPending(reason)
    if (!stopped)
      handlers.onExit(reason)
  }

  const answer = async (id: unknown, method: string, params: JsonObject): Promise<void> => {
    try {
      const result = await handlers.onRequest(method, params)
      send(result ? { id, result } : { id, error: { code: METHOD_NOT_FOUND, message: `${method} is not supported by this client` } })
    }
    catch {
      send({ id, error: { code: -32603, message: 'The client could not handle this request' } })
    }
  }

  const onMessage = (line: string): void => {
    let message: JsonObject
    try {
      message = obj(JSON.parse(line))
    }
    catch {
      return
    }
    if (typeof message.method === 'string') {
      if (message.id === undefined)
        handlers.onNotification(message.method, obj(message.params))
      else
        void answer(message.id, message.method, obj(message.params))
      return
    }
    const call = pending.get(Number(message.id))
    if (!call)
      return
    pending.delete(Number(message.id))
    clearTimeout(call.timer)
    if (message.error)
      call.reject(new Error(str(obj(message.error).message) || 'Codex rejected a request.'))
    else
      call.resolve(obj(message.result))
  }

  // Not node:readline: it also splits on U+2028/U+2029, which are legal inside JSON strings.
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    if (stopped)
      return
    const parts = (partial + chunk).split('\n')
    partial = parts.pop()!
    for (const line of parts) {
      if (line.trim())
        onMessage(line)
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS)
  })
  // EPIPE and friends: the exit handler reports what happened.
  for (const stream of [child.stdin, child.stdout, child.stderr])
    stream.on('error', () => {})
  child.on('error', error => onGone(`Codex could not be started: ${error.message}`))
  child.on('exit', (code, signal) => {
    // Give stderr a moment to arrive; 'close' alone could wait for a leftover background job.
    setTimeout(() => onGone(stderr.trim() || `Codex exited with ${code === null ? `signal ${signal}` : `code ${code}`}.`), 50)
  })

  const stop = (): void => {
    if (stopped)
      return
    stopped = true
    rejectPending('Codex was stopped.')
    child.stdin.end()
    child.stdout.destroy()
    child.stderr.destroy()
    const { pid } = child
    if (pid === undefined)
      return
    if (process.platform === 'win32') {
      if (child.exitCode === null)
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
      return
    }
    if (signalGroup(pid, 'SIGTERM'))
      setTimeout(() => signalGroup(pid, 'SIGKILL'), KILL_GRACE_MS).unref()
  }

  return {
    request: (method, params, timeoutMs) => new Promise((resolve, reject) => {
      if (stopped || exited)
        return reject(new Error('Codex is not running.'))
      const id = ++nextId
      const timer = timeoutMs
        ? setTimeout(() => {
            pending.delete(id)
            reject(new Error(`Codex did not answer ${method} in time.`))
          }, timeoutMs)
        : undefined
      pending.set(id, { resolve, reject, timer })
      send({ id, method, params })
    }),
    notify: (method, params) => send({ method, ...(params ? { params } : {}) }),
    post: (method, params) => send({ id: ++nextId, method, params }),
    stop,
  }
}
