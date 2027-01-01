import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Harness mode storage (routes.json `harnessMode`).
 *
 * Stored top-level alongside byokMode; default 'cursor' (official Cursor agent harness);
 * preserved across redirect regeneration (setByokMode / release-defaults equivalents).
 * Reads/writes ~/.ccursor/routes.json so the test points HOME at a temp dir and never touches real config.
 */
const tmp = mkdtempSync(join(tmpdir(), 'ccursor-harness-mode-'))
const realHome = process.env.HOME
let store: typeof import('../config/routesStore')
let paths: typeof import('../config/paths')
let defaults: typeof import('../data/defaults')

beforeAll(async () => {
  process.env.HOME = tmp
  paths = await import('../config/paths')
  store = await import('../config/routesStore')
  defaults = await import('../data/defaults')
  await store.ensureRoutesFile()
})

afterAll(() => {
  process.env.HOME = realHome
  rmSync(tmp, { recursive: true, force: true })
})

describe('harness mode storage', () => {
  it('writes only inside the temporary HOME', () => {
    expect(paths.getRoutesFilePath().startsWith(tmp)).toBe(true)
  })

  it('defaults to cursor (Cursor Agent Harness)', () => {
    expect(defaults.DEFAULT_ROUTES.harnessMode).toBe('cursor')
    expect(store.getHarnessMode()).toBe('cursor')
  })

  it('accepts and persists every mode, in the fixed order', async () => {
    expect(defaults.HARNESS_MODES).toEqual(['cursor', 'claude-code', 'opencode', 'codex', 'deepseek', 'zcode', 'ccursor'])
    for (const mode of defaults.HARNESS_MODES) {
      expect(defaults.isHarnessMode(mode)).toBe(true)
      await store.setHarnessMode(mode)
      expect(store.getHarnessMode()).toBe(mode)
      const onDisk = JSON.parse(readFileSync(paths.getRoutesFilePath(), 'utf8'))
      expect(onDisk.harnessMode).toBe(mode)
    }
    await store.setHarnessMode('cursor')
  })

  it('isHarnessMode rejects anything else', () => {
    for (const value of ['bogus', 'Cursor', '', null, undefined, 0, ['cursor'], {}])
      expect(defaults.isHarnessMode(value)).toBe(false)
  })

  it('preserves harnessMode across a byokMode (redirect) regeneration', async () => {
    for (const mode of ['ccursor', 'codex'] as const) {
      await store.setHarnessMode(mode)
      await store.setByokMode(0)
      expect(store.getHarnessMode()).toBe(mode)
      await store.setByokMode(1)
      expect(store.getHarnessMode()).toBe(mode)
    }
    await store.setHarnessMode('cursor')
  })

  it('normalizes an unknown/missing harnessMode to the cursor default on load', async () => {
    const path = paths.getRoutesFilePath()
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    raw.harnessMode = 'bogus'
    writeFileSync(path, JSON.stringify(raw))
    expect(store.getHarnessMode()).toBe('cursor')
    delete raw.harnessMode
    writeFileSync(path, JSON.stringify(raw))
    expect(store.loadRoutes().harnessMode).toBe('cursor')
  })
})
