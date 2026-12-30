import type { AddressInfo } from 'node:net'
import { createServer } from 'node:net'
import { createClient, createRouterTransport } from '@connectrpc/connect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { InAppAdService } from '../gen/aiserver_v1_pb'
import routes from '../services'

/**
 * The in-app ad endpoints do not touch SQLite, but startServer() opens the agent
 * database via @vscode/sqlite3 (loaded from a local Cursor install). Stub only the
 * DB lifecycle so the real Fastify routes run.
 */
vi.mock('../database/sqlite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../database/sqlite')>()
  return {
    ...actual,
    initDatabase: async () => {},
    closeAgentDatabase: async () => {},
  }
})

const { startServer, stopServer } = await import('../index')

const transport = createRouterTransport(routes)
const inAppAd = createClient(InAppAdService, transport)

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close((err) => {
        if (err)
          reject(err)
        else
          resolve(port)
      })
    })
  })
}

describe('in-app ad service stubs', () => {
  it('returns hasSeen true and resolves markAdAsSeen', async () => {
    await expect(inAppAd.hasSeenAd({} as any)).resolves.toMatchObject({ hasSeen: true })
    await expect(inAppAd.markAdAsSeen({} as any)).resolves.toBeDefined()
  })

  it('resolves resetUserAdViews without unimplemented', async () => {
    await expect(inAppAd.resetUserAdViews({})).resolves.toBeDefined()
  })

  it('returns empty ad previews', async () => {
    const res = await inAppAd.getAllAdPreviews({})
    expect(res.ads).toEqual([])
  })
})

describe('inAppAdService/GetNotices endpoint', () => {
  let baseUrl = ''

  beforeAll(async () => {
    const port = await getFreePort()
    expect(port).not.toBe(39831)
    await startServer({ host: '127.0.0.1', port })
    baseUrl = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    try {
      await stopServer()
    }
    catch { /* noop */ }
  })

  it('answers Connect JSON POST with empty notices', async () => {
    const res = await fetch(`${baseUrl}/aiserver.v1.InAppAdService/GetNotices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      },
      body: JSON.stringify({ surface: 'IN_APP_AD_SURFACE_IDE' }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('application/json')
    const body = await res.json() as { notices?: unknown[] }
    expect(body.notices ?? []).toEqual([])
  })

  it('answers Connect proto POST with an empty proto response', async () => {
    const res = await fetch(`${baseUrl}/aiserver.v1.InAppAdService/GetNotices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/proto',
        'Connect-Protocol-Version': '1',
      },
      body: new Uint8Array([0x08, 0x01]),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('application/proto')
    expect((await res.arrayBuffer()).byteLength).toBe(0)
  })
})
