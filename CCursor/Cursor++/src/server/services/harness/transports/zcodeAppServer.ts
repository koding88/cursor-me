/**
 * `zcode app-server --stdio` as a process: newline-delimited JSON-RPC in both directions.
 *
 * Requests resolve out of band; everything the server sends on its own (notifications and its requests
 * to us) comes out of `next()` in the order it was written.
 */
import type { ChildProcess } from 'node:child_process'
import type { JsonObject } from '../adapters/types'
import { spawn } from 'node:child_process'
import process from 'node:process'
import { errorText, obj, str } from '../adapters/shared'

/** ZCode needs up to 1.5s to stop its own shells, which are not in its process group. */
const KILL_GRACE_MS = 2000
/** After the CLI exits, something it left behind can hold stdout open forever. */
const EXIT_DRAIN_MS = 500
const STDERR_TAIL_CHARS = 2000

type RpcId = string | number

export interface ServerMessage {
  /** Set when the server expects a response. */
  id?: RpcId
  method: string
  params: JsonObject
}

interface PendingRequest {
  resolve: (result: JsonObject) => void
  reject: (error: Error) => void
}

/** Detached process groups to take down if this server exits mid-run. */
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

export class ZcodeAppServer {
  private readonly child: ChildProcess
  private readonly pending = new Map<RpcId, PendingRequest>()
  private readonly queue: ServerMessage[] = []
  private nextId = 1
  private partial = ''
  private stderr = ''
  private ended = false
  private stopped = false
  private wake: (() => void) | undefined
  private exitReason = ''

  constructor(bin: string, args: string[], options: { cwd: string, env: Record<string, string> }) {
    this.child = spawn(bin, args, {
      ...options,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    })
    const { child } = this
    if (child.pid !== undefined && process.platform !== 'win32') {
      liveGroups.add(child.pid)
      if (!exitHookInstalled) {
        exitHookInstalled = true
        process.once('exit', () => liveGroups.forEach(pid => signalGroup(pid, 'SIGKILL')))
      }
    }
    for (const stream of [child.stdin, child.stdout, child.stderr])
      stream?.on('error', () => {})
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => this.read(chunk))
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL_CHARS)
    })
    child.on('error', error => this.end(`could not be started: ${error.message}`))
    child.on('exit', (code, signal) => {
      this.exitReason = `exited with ${code === null ? `signal ${signal}` : `code ${code}`}.`
      setTimeout(() => this.end(this.exitReason), EXIT_DRAIN_MS).unref()
    })
    child.on('close', () => this.end(this.exitReason))
  }

  request(method: string, params: JsonObject): Promise<JsonObject> {
    if (this.ended)
      return Promise.reject(new Error(this.failure()))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write({ id, method, params })
    })
  }

  respond(id: RpcId, result: unknown): void {
    this.write({ id, result })
  }

  /** ZCode falls back to its defaults for host features we do not offer. */
  respondUnsupported(id: RpcId, method: string): void {
    this.write({ id, error: { code: -32601, message: `Method not found: ${method}` } })
  }

  /** The next message, undefined when none came within `timeoutMs`, or null once the process is done. */
  async next(timeoutMs: number): Promise<ServerMessage | undefined | null> {
    if (this.queue.length === 0 && !this.ended) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = undefined
    }
    return this.queue.shift() ?? (this.ended ? null : undefined)
  }

  /** Why the process is gone. */
  failure(): string {
    return `ZCode ${this.exitReason || 'was stopped.'}${this.stderr.trim() ? ` ${this.stderr.trim()}` : ''}`
  }

  /** Kill the process tree. Safe to call repeatedly and after exit. */
  stop(): void {
    if (this.stopped)
      return
    this.stopped = true
    this.end('was stopped.')
    const { child } = this
    child.stdin?.destroy()
    child.stdout?.destroy()
    child.stderr?.destroy()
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

  private write(message: JsonObject): void {
    if (!this.ended && this.child.stdin?.writable)
      this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private read(chunk: string): void {
    const lines = (this.partial + chunk).split('\n')
    this.partial = lines.pop()!
    for (const line of lines)
      this.receive(line)
    this.wake?.()
  }

  private receive(line: string): void {
    let message: JsonObject
    try {
      message = obj(JSON.parse(line))
    }
    catch {
      return
    }
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : undefined
    if (typeof message.method === 'string') {
      this.queue.push({ id, method: message.method, params: obj(message.params) })
      return
    }
    const request = id === undefined ? undefined : this.pending.get(id)
    if (!request)
      return
    this.pending.delete(id!)
    if (message.error)
      request.reject(new Error(errorText(message.error, `ZCode rejected a request (${str(obj(message.error).code)}).`)))
    else
      request.resolve(obj(message.result))
  }

  private end(reason: string): void {
    if (this.ended)
      return
    this.ended = true
    this.exitReason ||= reason
    for (const request of this.pending.values())
      request.reject(new Error(this.failure()))
    this.pending.clear()
    this.wake?.()
  }
}
