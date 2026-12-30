import type { ServerResponse } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function generatePkce(): { verifier: string, challenge: string } {
  const verifier = randomToken(32)
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

function htmlPage(title: string, message: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#161616;color:#f2f2f2;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}main{max-width:420px;padding:24px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#b9b9b9;line-height:1.5;margin:0}</style></head>
<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`
}

export interface CallbackServer {
  port: number
  redirect: string
  /** Resolves when the browser hits the callback with a valid code; rejects on error/timeout. */
  wait: () => Promise<{ code: string, params: URLSearchParams, response: ServerResponse }>
  /** Send the final page to the browser and close the server. */
  finish: (response: ServerResponse | undefined, error?: string) => void
  /** Reject a pending login and close the server. */
  cancel: (reason?: string) => void
  close: () => void
}

export async function startCallbackServer(options: {
  path: string
  expectedState: string
  providerName: string
  timeoutMs?: number
}): Promise<CallbackServer> {
  let settled = false
  let pendingResolve: (value: { code: string, params: URLSearchParams, response: ServerResponse }) => void
  let pendingReject: (error: Error) => void
  const pending = new Promise<{ code: string, params: URLSearchParams, response: ServerResponse }>((resolve, reject) => {
    pendingResolve = resolve
    pendingReject = reject
  })
  // Avoid unhandled rejection when the login is cancelled before anyone awaits.
  pending.catch(() => {})

  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method !== 'GET' || url.pathname !== options.path) {
        res.writeHead(404).end('Not found')
        return
      }
      const params = url.searchParams
      const error = params.get('error_description') || params.get('error')
      if (error) {
        if (!settled) {
          settled = true
          pendingReject(new Error(error))
        }
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(htmlPage(`${options.providerName} sign-in failed`, error))
        return
      }
      if (params.get('state') !== options.expectedState) {
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(htmlPage(`${options.providerName} sign-in failed`, 'Invalid OAuth state'))
        if (!settled) {
          settled = true
          pendingReject(new Error('Invalid OAuth state'))
        }
        return
      }
      const code = params.get('code')
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(htmlPage(`${options.providerName} sign-in failed`, 'Missing authorization code'))
        if (!settled) {
          settled = true
          pendingReject(new Error('Missing authorization code'))
        }
        return
      }
      if (settled) {
        res.writeHead(409).end('OAuth callback already received')
        return
      }
      settled = true
      pendingResolve({ code, params, response: res })
    }
    catch (err) {
      res.writeHead(500).end('OAuth callback error')
      if (!settled) {
        settled = true
        pendingReject(err instanceof Error ? err : new Error(String(err)))
      }
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const timeout = setTimeout(() => {
    if (!settled) {
      settled = true
      pendingReject(new Error(`${options.providerName} sign-in timed out`))
    }
  }, options.timeoutMs ?? 5 * 60 * 1000)
  timeout.unref?.()

  const close = () => {
    clearTimeout(timeout)
    try {
      server.closeAllConnections?.()
    }
    catch {}
    try {
      server.close()
    }
    catch {}
  }

  return {
    port,
    redirect: `http://127.0.0.1:${port}${options.path}`,
    wait: () => pending,
    finish: (res, error) => {
      clearTimeout(timeout)
      if (res && !res.writableEnded) {
        res.writeHead(error ? 400 : 200, { 'Content-Type': 'text/html' })
        res.end(error
          ? htmlPage(`${options.providerName} sign-in failed`, error)
          : htmlPage(`${options.providerName} connected`, 'You can close this window and return to Cursor.'))
      }
      close()
    },
    cancel: (reason = 'Sign-in cancelled') => {
      if (!settled) {
        settled = true
        pendingReject(new Error(reason))
      }
      close()
    },
    close,
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
