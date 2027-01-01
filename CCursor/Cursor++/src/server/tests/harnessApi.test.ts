import type { AddressInfo } from 'node:net'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setHarnessInstallerForTests } from '../services/harness/harnessInstaller'
import { resetVersionCacheForTests, setLatestVersionsForTests } from '../services/harness/harnessVersions'

/**
 * GET/POST /ccursor/harness and POST /ccursor/harness/{update,install,check} contract.
 *
 * startServer() opens the agent DB via @vscode/sqlite3 (absent on CI); stub only the DB lifecycle
 * so the real Fastify routes run. setup.ts points HOME at a temp dir. No real harness is installed
 * in the test environment, so switching to 'cursor' is rejected with 409. External CLIs are looked up
 * only in a temp runtime dir, never on the machine's PATH, and the installer is a fake.
 */
vi.mock('../database/sqlite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../database/sqlite')>()
  return { ...actual, initDatabase: async () => {}, closeAgentDatabase: async () => {} }
})

const runtimeDir = mkdtempSync(join(tmpdir(), 'ccursor-harness-api-'))
vi.mock('../services/harness/harnessCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/harness/harnessCatalog')>()
  const isolated = () => ({ managedRoot: runtimeDir, pathEnv: '', commonDirs: [] })
  return {
    ...actual,
    listHarnessOptions: (options = {}) => actual.listHarnessOptions({ ...options, ...isolated() }),
    getHarnessOption: (mode, options = {}) => actual.getHarnessOption(mode, { ...options, ...isolated() }),
  } satisfies typeof actual
})

const { startServer, stopServer } = await import('../index')

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(err => (err ? reject(err) : resolve(port)))
    })
  })
}

const HARNESS_KEYS = [
  'available',
  'installed',
  'version',
  'generation',
  'channel',
  'ideVersion',
  'requiredCursor',
  'compatible',
  'compatibility',
  'updateAvailable',
  'latestVersion',
  'updateSupported',
]

describe('harness mode REST API', () => {
  let baseUrl = ''
  beforeAll(async () => {
    const port = await getFreePort()
    await startServer({ host: '127.0.0.1', port })
    baseUrl = `http://127.0.0.1:${port}`
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setHarnessInstallerForTests(null)
    setLatestVersionsForTests(null)
  })
  afterAll(async () => {
    try {
      await stopServer()
    }
    catch { /* noop */ }
    rmSync(runtimeDir, { recursive: true, force: true })
  })

  const postMode = (mode: unknown) => fetch(`${baseUrl}/ccursor/harness`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  })

  it('gET returns mode + full cursorHarness shape', async () => {
    const res = await fetch(`${baseUrl}/ccursor/harness`)
    expect(res.status).toBe(200)
    const body = await res.json() as any
    expect(body.mode).toBe('cursor')
    for (const key of HARNESS_KEYS)
      expect(body.cursorHarness).toHaveProperty(key)
    expect(['compatible', 'incompatible', 'unknown']).toContain(body.cursorHarness.compatibility)
  })

  it('gET lists the seven harnesses in display order', async () => {
    const body = await (await fetch(`${baseUrl}/ccursor/harness`)).json() as any
    expect(body.harnesses.map((h: any) => [h.id, h.name, h.available])).toEqual([
      ['cursor', 'Cursor Agent Harness', false],
      ['claude-code', 'Claude Code', false],
      ['opencode', 'opencode', false],
      ['codex', 'Codex', false],
      ['deepseek', 'DeepSeek Harness', false],
      ['zcode', 'ZCode', false],
      ['ccursor', 'CCursor', true],
    ])
    expect(body.harnesses[0]).toMatchObject({
      compatibility: body.cursorHarness.compatibility,
      ideVersion: body.cursorHarness.ideVersion,
    })
  })

  it('pOST rejects an invalid mode with 400', async () => {
    const res = await postMode('bogus')
    expect(res.status).toBe(400)
    const body = await res.json() as any
    expect(body.error).toBe('mode must be one of: cursor, claude-code, opencode, codex, deepseek, zcode, ccursor')
  })

  it('pOST rejects an external harness that is missing and accepts it once installed', async () => {
    const before = (await (await fetch(`${baseUrl}/ccursor/harness`)).json() as any).mode
    const missing = await postMode('codex')
    expect(missing.status).toBe(409)
    const rejected = await missing.json() as any
    expect(rejected.error).toContain('put `codex` on your PATH')
    expect(rejected.mode).toBe(before)
    expect(rejected.harnesses).toHaveLength(7)

    const bin = join(runtimeDir, 'codex', 'bin', 'codex')
    mkdirSync(join(bin, '..'), { recursive: true })
    writeFileSync(bin, '#!/bin/sh\necho codex-cli 1.2.3\n')
    chmodSync(bin, 0o755)
    const ok = await postMode('codex')
    expect(ok.status).toBe(200)
    const body = await ok.json() as any
    expect(body.mode).toBe('codex')
    expect(body.harnesses.find((h: any) => h.id === 'codex')).toMatchObject({ available: true, version: '1.2.3' })
  })

  it('pOST rejects switching to cursor when the harness is not installed with 409', async () => {
    const res = await postMode('cursor')
    expect(res.status).toBe(409)
    const body = await res.json() as any
    expect(body.error).toBeTruthy()
  })

  it('pOST ccursor succeeds and returns the harness shape', async () => {
    const res = await postMode('ccursor')
    expect(res.status).toBe(200)
    const body = await res.json() as any
    expect(body.mode).toBe('ccursor')
    for (const key of HARNESS_KEYS)
      expect(body.cursorHarness).toHaveProperty(key)
  })

  const postInstall = (mode?: unknown) => fetch(`${baseUrl}/ccursor/harness/install`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  })
  const findHarness = (body: any, id: string) => body.harnesses.find((h: any) => h.id === id)

  it('install runs the installer and returns its result with the harness state', async () => {
    setLatestVersionsForTests({ opencode: '2.7.0' })
    setHarnessInstallerForTests(async (mode) => {
      const bin = join(runtimeDir, mode, 'bin', 'opencode')
      mkdirSync(join(bin, '..'), { recursive: true })
      writeFileSync(bin, '#!/bin/sh\necho opencode v2.7.0\n')
      chmodSync(bin, 0o755)
      return { ok: true, action: 'installed', version: '2.7.0' }
    })
    const { mode } = await (await fetch(`${baseUrl}/ccursor/harness`)).json() as any
    const res = await postInstall('opencode')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json() as any
    expect(body).toMatchObject({ ok: true, action: 'installed', version: '2.7.0', mode })
    expect(body).toHaveProperty('cursorHarness.compatibility')
    expect(findHarness(body, 'opencode')).toMatchObject({
      available: true,
      managed: true,
      installing: false,
      version: '2.7.0',
      latestVersion: '2.7.0',
      updateAvailable: false,
    })
  })

  it('install rejects harnesses it cannot install with 400', async () => {
    const installer = vi.fn()
    setHarnessInstallerForTests(installer)
    for (const [mode, error] of [
      ['cursor', 'Use /ccursor/harness/update for Cursor Agent Harness'],
      ['ccursor', 'mode must be one of: claude-code, opencode, codex, deepseek, zcode'],
      ['../evil', 'mode must be one of: claude-code, opencode, codex, deepseek, zcode'],
      [undefined, 'mode must be one of: claude-code, opencode, codex, deepseek, zcode'],
    ]) {
      const res = await postInstall(mode)
      expect(res.status).toBe(400)
      const body = await res.json() as any
      expect(body.error).toBe(error)
      expect(body.harnesses).toHaveLength(7)
    }
    expect(installer).not.toHaveBeenCalled()
  })

  it('install answers 409 while the same harness is installing, and GET shows it', async () => {
    let finish = () => {}
    const started = new Promise<void>((resolveStarted) => {
      setHarnessInstallerForTests(async () => {
        resolveStarted()
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return { ok: true, action: 'installed', version: '1.0.0' }
      })
    })
    const first = postInstall('claude-code')
    await started
    expect(findHarness(await (await fetch(`${baseUrl}/ccursor/harness`)).json(), 'claude-code').installing).toBe(true)
    const second = await postInstall('claude-code')
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ ok: false, error: 'Claude Code is already installing' })
    finish()
    const done = await first
    expect(done.status).toBe(200)
    expect(findHarness(await done.json(), 'claude-code').installing).toBe(false)
  })

  it('install answers 502 with the reason when it fails', async () => {
    setHarnessInstallerForTests(async () => ({ ok: false, action: 'installed', version: null, error: 'npm install failed (exit 1)' }))
    const res = await postInstall('deepseek')
    expect(res.status).toBe(502)
    const body = await res.json() as any
    expect(body).toMatchObject({ ok: false, error: 'npm install failed (exit 1)' })
    expect(body.harnesses).toHaveLength(7)
  })

  it('check looks up the latest versions, and still answers 200 offline', async () => {
    resetVersionCacheForTests()
    const realFetch = globalThis.fetch
    const stubRemote = (respond: () => Response) => vi.stubGlobal('fetch', async (input: any, init: any) =>
      String(input).startsWith(baseUrl) ? await realFetch(input, init) : respond())
    const check = async () => {
      const res = await fetch(`${baseUrl}/ccursor/harness/check`, { method: 'POST' })
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
      return await res.json()
    }

    stubRemote(() => {
      throw new TypeError('fetch failed')
    })
    expect(findHarness(await check(), 'codex').latestVersion).toBeNull()

    stubRemote(() => Response.json({ version: '9.0.0', tag_name: 'v9.0.0' }))
    const body = await check()
    // codex 1.2.3 was put in place by an earlier test.
    expect(findHarness(body, 'codex')).toMatchObject({ version: '1.2.3', latestVersion: '9.0.0', updateAvailable: true })
    expect(findHarness(body, 'zcode')).toMatchObject({ latestVersion: '9.0.0', updateAvailable: null })
  })
})
