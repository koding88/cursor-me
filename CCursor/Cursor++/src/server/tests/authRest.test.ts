import type { AddressInfo } from 'node:net'
import { createServer } from 'node:net'
import { createClient, createRouterTransport } from '@connectrpc/connect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DashboardService } from '../gen/aiserver_v1_pb'
import routes from '../services'

/**
 * The auth REST stubs do not touch SQLite, but startServer() opens the agent
 * database via @vscode/sqlite3 (loaded from a local Cursor install, absent on
 * CI/dev machines). Stub only the DB lifecycle so the real Fastify routes run.
 */
vi.mock('../database/sqlite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../database/sqlite')>()
  return {
    ...actual,
    initDatabase: async () => {},
    closeAgentDatabase: async () => {},
  }
})

const { BYOK_AUTH_ID, buildByokAuthPollResponse, startServer, stopServer } = await import('../index')

/**
 * REST auth stubs used by the BYOK client:
 *   - GET /auth/stripe_profile → JSON string "byok_local" (client calls res.json())
 *   - GET /auth/poll → JWT whose payload.sub equals authId (same id as DashboardService GetMe),
 *     refreshToken must not carry the device-bound `session_rt_` prefix.
 *
 * Server runs on an ephemeral free port; setup.ts points HOME at a temp dir, so
 * routes.json / providers.json / sqlite never touch the real ~/.ccursor.
 */

const EXPECTED_BYOK_AUTH_ID = 'auth0|user_BYOK01J4XQQFHW0644WB114'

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

function decodeJwtPart(part: string): unknown {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

describe('buildByokAuthPollResponse', () => {
  it('returns a three-part JWT whose payload.sub matches authId', () => {
    const res = buildByokAuthPollResponse()
    const parts = res.accessToken.split('.')
    expect(parts).toHaveLength(3)
    for (const part of parts)
      expect(part.length).toBeGreaterThan(0)

    const header = decodeJwtPart(parts[0]) as { alg?: string }
    expect(header.alg).toBe('none')

    const payload = decodeJwtPart(parts[1]) as { sub?: string, iat?: number, exp?: number }
    expect(payload.sub).toBe(EXPECTED_BYOK_AUTH_ID)
    expect(payload.sub).toBe(res.authId)
    expect(typeof payload.iat).toBe('number')
    expect(typeof payload.exp).toBe('number')
    expect(payload.exp!).toBeGreaterThan(payload.iat!)
  })

  it('uses the shared authId that DashboardService GetMe reports', async () => {
    const dashboard = createClient(DashboardService, createRouterTransport(routes))
    const me = await dashboard.getMe({})
    expect(BYOK_AUTH_ID).toBe(EXPECTED_BYOK_AUTH_ID)
    expect(buildByokAuthPollResponse().authId).toBe(me.authId)
  })

  it('returns a non-empty refreshToken that is not device-bound', () => {
    const res = buildByokAuthPollResponse()
    expect(res.refreshToken.length).toBeGreaterThan(0)
    expect(res.refreshToken.startsWith('session_rt_')).toBe(false)
  })
})

describe('rEST auth endpoints', () => {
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

  it('gET /auth/stripe_profile responds with JSON string "byok_local"', async () => {
    const res = await fetch(`${baseUrl}/auth/stripe_profile`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('application/json')
    const text = await res.text()
    expect(text).toBe(JSON.stringify('byok_local'))
    expect(JSON.parse(text)).toBe('byok_local')
  })

  it('gET /auth/poll returns accessToken/refreshToken/authId with matching JWT sub', async () => {
    const res = await fetch(`${baseUrl}/auth/poll`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('application/json')
    const body = await res.json() as { accessToken?: string, refreshToken?: string, authId?: string }

    expect(body.authId).toBe(EXPECTED_BYOK_AUTH_ID)
    expect(typeof body.accessToken).toBe('string')
    expect(typeof body.refreshToken).toBe('string')
    expect(body.refreshToken!.length).toBeGreaterThan(0)
    expect(body.refreshToken!.startsWith('session_rt_')).toBe(false)

    const parts = body.accessToken!.split('.')
    expect(parts).toHaveLength(3)
    const payload = decodeJwtPart(parts[1]) as { sub?: string }
    expect(payload.sub).toBe(body.authId)
    expect(payload.sub).toBe(EXPECTED_BYOK_AUTH_ID)
  })
})
