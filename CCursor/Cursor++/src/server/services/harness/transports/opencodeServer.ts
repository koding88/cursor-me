/**
 * A private `opencode serve --stdio` process and its HTTP API.
 *
 * It listens on a random loopback port behind a per-process password, and exits by itself when its
 * stdin closes, so it cannot outlive this server.
 */
import type { JsonObject } from '../adapters/types'
import type { ChildProcess } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import process from 'node:process'
import { errorText, obj, str } from '../adapters/shared'

const START_TIMEOUT_MS = 30_000
const KILL_GRACE_MS = 2000
const STDERR_TAIL_CHARS = 2000

export class OpencodeApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export interface OpencodeServer {
  /** Settles once the server accepts requests, or has failed to start. */
  ready: Promise<void>
  /** Resolves to the response's `data`, or to the whole body when it has none. */
  request: (method: string, path: string, body?: unknown) => Promise<unknown>
  /** Resolves once subscribed. Events are not replayed, so a lost connection is an error. */
  subscribe: (onEvent: (type: string, data: JsonObject) => void, onLost: (error: Error) => void) => Promise<void>
  /** Kill the process and everything it started. Safe to call repeatedly. */
  stop: () => void
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  }
  catch {
    // Already gone.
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
  signalGroup(pid, 'SIGTERM')
  setTimeout(() => signalGroup(pid, 'SIGKILL'), KILL_GRACE_MS).unref()
}

function parseJson(text: string): JsonObject {
  try {
    return obj(JSON.parse(text))
  }
  catch {
    return {}
  }
}

async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (type: string, data: JsonObject) => void): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    const frames = buffer.split('\n\n')
    buffer = frames.pop()!
    for (const frame of frames) {
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
      if (!data)
        continue
      const event = parseJson(data)
      onEvent(str(event.type), obj(event.data))
    }
  }
}

export function startOpencodeServer(bin: string, options: { cwd: string, env: Record<string, string>, password: string }): OpencodeServer {
  const abort = new AbortController()
  const headers = {
    'authorization': `Basic ${Buffer.from(`opencode:${options.password}`).toString('base64')}`,
    'content-type': 'application/json',
  }
  let url = ''
  let stopped = false
  let stderr = ''

  const child = spawn(bin, ['serve', '--stdio', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })
  for (const stream of [child.stdin, child.stdout, child.stderr])
    stream.on('error', () => {})
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS)
  })

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('opencode did not start in time.')), START_TIMEOUT_MS)
    timer.unref()
    let stdout = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (url)
        return
      stdout += chunk
      const line = stdout.split('\n').slice(0, -1).find(item => str(parseJson(item).url))
      if (!line)
        return
      url = str(parseJson(line).url)
      clearTimeout(timer)
      resolve()
    })
    child.on('error', error => reject(new Error(`opencode could not be started: ${error.message}`)))
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      reject(new Error(stderr.trim() || `opencode exited with ${code === null ? `signal ${signal}` : `code ${code}`}.`))
    })
  })
  // Whoever started the server may have stopped it without waiting.
  ready.catch(() => {})

  return {
    ready,
    request: async (method, path, body) => {
      const response = await fetch(url + path, {
        method,
        headers,
        signal: abort.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const result = parseJson(await response.text())
      if (!response.ok)
        throw new OpencodeApiError(response.status, errorText(result, `opencode rejected a request (HTTP ${response.status}).`))
      return 'data' in result ? result.data : result
    },
    subscribe: async (onEvent, onLost) => {
      const response = await fetch(`${url}/api/event`, { headers, signal: abort.signal })
      if (!response.ok || !response.body)
        throw new OpencodeApiError(response.status, `opencode refused the event stream (HTTP ${response.status}).`)
      const lost = (): void => {
        if (!stopped)
          onLost(new Error(stderr.trim() || 'opencode stopped unexpectedly.'))
      }
      readEvents(response.body, onEvent).then(lost, lost)
    },
    stop: () => {
      if (stopped)
        return
      stopped = true
      abort.abort()
      child.stdin.end()
      child.stdout.destroy()
      child.stderr.destroy()
      killTree(child)
    },
  }
}
