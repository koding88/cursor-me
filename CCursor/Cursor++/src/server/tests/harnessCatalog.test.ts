import type { CatalogOptions } from '../services/harness/harnessCatalog'
import type { HarnessState } from '../services/harness/harnessStore'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HARNESS_MODES } from '../data/defaults'
import { getHarnessOption, HARNESS_ORDER, listHarnessOptions } from '../services/harness/harnessCatalog'
import { setLatestVersionsForTests } from '../services/harness/harnessVersions'

/**
 * Harness catalog: order, labels, binary lookup and version probing.
 * Every lookup location is a temp dir, so the CLIs installed on this machine never matter.
 */
let tmp = ''
let isolated: CatalogOptions

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ccursor-harness-catalog-'))
  isolated = { managedRoot: join(tmp, 'managed'), pathEnv: '', commonDirs: [] }
})

afterEach(() => {
  setLatestVersionsForTests(null)
  rmSync(tmp, { recursive: true, force: true })
})

function fakeCli(path: string, script: string, mode = 0o755): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, mode)
  return path
}

const CURSOR_STATE: HarnessState = {
  available: true,
  installed: true,
  version: '2.0.0',
  generation: 'abc',
  channel: 'stable',
  ideVersion: '3.23.0',
  requiredCursor: '>=3.23.0',
  compatible: true,
  compatibility: 'compatible',
  updateAvailable: null,
  latestVersion: null,
  updateSupported: true,
}

const EXTERNAL = [
  ['claude-code', 'claude'],
  ['opencode', 'opencode'],
  ['codex', 'codex'],
  ['deepseek', 'dsh'],
  ['zcode', 'zcode'],
] as const

describe('harness catalog', () => {
  it('lists the seven harnesses in display order with their labels', () => {
    expect(HARNESS_ORDER).toEqual(HARNESS_MODES)
    const options = listHarnessOptions({ ...isolated, cursorState: CURSOR_STATE })
    expect(options.map(({ id, name, description }) => [id, name, description])).toEqual([
      ['cursor', 'Cursor Agent Harness', 'Cursor\'s own agent, running your BYOK models.'],
      ['claude-code', 'Claude Code', 'Anthropic\'s Claude Code loop, with its own tools and session.'],
      ['opencode', 'opencode', 'Open-source opencode loop, with its own tools and skills.'],
      ['codex', 'Codex', 'OpenAI Codex harness, with its own tools and sandbox.'],
      ['deepseek', 'DeepSeek Harness', 'DeepSeek Harness, with its own tools and sessions.'],
      ['zcode', 'ZCode', 'Z.ai\'s ZCode harness, with its own tools and workflows.'],
      ['ccursor', 'CCursor', 'Built-in agent loop. Works with any BYOK model.'],
    ])
  })

  it('keeps ccursor available with nothing installed', () => {
    expect(getHarnessOption('ccursor', isolated)).toMatchObject({ available: true, installed: true, version: null })
  })

  it('offers install and update for the external harnesses only', () => {
    const options = listHarnessOptions({ ...isolated, cursorState: CURSOR_STATE })
    expect(options.map(o => [o.id, o.installable, o.updateSupported, o.installing])).toEqual([
      ['cursor', false, true, false],
      ...EXTERNAL.map(([mode]) => [mode, true, true, false]),
      ['ccursor', false, false, false],
    ])
    expect(options.at(-1)).toMatchObject({ latestVersion: null, updateAvailable: null })
  })
})

describe('cursor option', () => {
  it('carries the official harness fields', () => {
    const { generation, available, ...shared } = CURSOR_STATE
    const option = getHarnessOption('cursor', { cursorState: CURSOR_STATE })
    expect(option).toMatchObject({ ...shared, available: true })
    expect(option).not.toHaveProperty('detail')
  })

  it('is unavailable with a reason when missing or incompatible', () => {
    const missing = getHarnessOption('cursor', { cursorState: { ...CURSOR_STATE, installed: false, available: false, compatible: null } })
    expect(missing).toMatchObject({ available: false, installed: false, detail: expect.stringContaining('not installed') })

    const incompatible = getHarnessOption('cursor', {
      cursorState: { ...CURSOR_STATE, ideVersion: '3.20.0', compatible: false, compatibility: 'incompatible' },
    })
    expect(incompatible).toMatchObject({ available: false, installed: true, detail: 'Needs Cursor >=3.23.0, but this is Cursor 3.20.0.' })
  })

  it('stays available when compatibility is unknown', () => {
    const cursorState: HarnessState = { ...CURSOR_STATE, compatible: null, compatibility: 'unknown' }
    expect(getHarnessOption('cursor', { cursorState }).available).toBe(true)
  })
})

describe('external harness lookup', () => {
  it.each(EXTERNAL)('%s: absent binary is unavailable and says how to get %s', (mode, command) => {
    const option = getHarnessOption(mode, isolated)
    expect(option).toMatchObject({ available: false, installed: false, managed: false, version: null, updateAvailable: null })
    expect(option.detail).toBe(`Install it here, or put \`${command}\` on your PATH.`)
    expect(option.installHint).toBeTruthy()
  })

  it.each(EXTERNAL)('%s: finds %s on PATH and reads its version', (mode, command) => {
    fakeCli(join(tmp, 'bin', command), '[ "$1" = --version ] && printf "\\n  1.2.3  \\nmore\\n"')
    const option = getHarnessOption(mode, { ...isolated, pathEnv: join(tmp, 'bin') })
    expect(option).toMatchObject({ available: true, installed: true, version: '1.2.3' })
    expect(option).not.toHaveProperty('detail')
  })

  it('prefers the managed runtime, then PATH order, then common dirs', () => {
    const managed = fakeCli(join(tmp, 'managed', 'codex', 'bin', 'codex'), '')
    const first = fakeCli(join(tmp, 'a', 'codex'), '')
    const second = fakeCli(join(tmp, 'b', 'codex'), '')
    const common = fakeCli(join(tmp, 'common', 'codex'), '')
    const options: CatalogOptions = {
      ...isolated,
      pathEnv: [join(tmp, 'a'), join(tmp, 'b')].join(delimiter),
      commonDirs: [join(tmp, 'common')],
      readVersion: bin => bin,
    }
    for (const expected of [managed, first, second, common]) {
      expect(getHarnessOption('codex', options).version).toBe(expected)
      rmSync(expected)
    }
    expect(getHarnessOption('codex', options).installed).toBe(false)
  })

  it('ignores non-executable files and directories', () => {
    fakeCli(join(tmp, 'a', 'codex'), 'echo 1', 0o644)
    mkdirSync(join(tmp, 'b', 'codex'), { recursive: true })
    const pathEnv = [join(tmp, 'a'), join(tmp, 'b')].join(delimiter)
    expect(getHarnessOption('codex', { ...isolated, pathEnv }).installed).toBe(false)
  })
})

describe('external harness versions', () => {
  it('compares the installed version with the latest one', () => {
    fakeCli(join(tmp, 'bin', 'codex'), 'echo codex-cli 0.180.0')
    const options = { ...isolated, pathEnv: join(tmp, 'bin') }
    const check = (latest: string | null) => {
      const { version, latestVersion, updateAvailable } = getHarnessOption('codex', { ...options, latestVersions: { codex: latest } })
      return [version, latestVersion, updateAvailable]
    }
    expect(check('0.181.0')).toEqual(['0.180.0', '0.181.0', true])
    expect(check('0.180.0')).toEqual(['0.180.0', '0.180.0', false])
    expect(check(null)).toEqual(['0.180.0', null, null])

    setLatestVersionsForTests({ codex: '0.182.0' })
    expect(getHarnessOption('codex', options)).toMatchObject({ latestVersion: '0.182.0', updateAvailable: true })
  })

  it('shows the latest version and a running install while nothing is installed', () => {
    expect(getHarnessOption('codex', { ...isolated, latestVersions: { codex: '1.0.0' }, installingModes: ['codex'] }))
      .toMatchObject({ installed: false, latestVersion: '1.0.0', updateAvailable: null, installing: true })
  })

  it.each([
    ['2.1.358 (Claude Code)', '2.1.358'],
    ['opencode v2.7.0', '2.7.0'],
    ['0.4.0-rc.2', '0.4.0-rc.2'],
    ['nightly', 'nightly'],
  ])('shows "%s" as %s', (output, version) => {
    fakeCli(join(tmp, 'bin', 'codex'), `echo "${output}"`)
    expect(getHarnessOption('codex', { ...isolated, pathEnv: join(tmp, 'bin') }).version).toBe(version)
  })

  it('zcode: uses the release version of a managed install, not the CLI version', () => {
    const managedRoot = join(tmp, 'managed')
    fakeCli(join(managedRoot, 'zcode', 'bin', 'zcode'), 'echo 0.18.0')
    const options = { ...isolated, latestVersions: { zcode: '4.0.0' } }
    expect(getHarnessOption('zcode', options)).toMatchObject({ managed: true, version: '0.18.0' })

    writeFileSync(join(managedRoot, 'zcode', '.harness-meta.json'), JSON.stringify({ version: '4.0.0', cliVersion: '0.18.0' }))
    expect(getHarnessOption('zcode', options)).toMatchObject({ managed: true, version: '4.0.0', updateAvailable: false })

    rmSync(join(managedRoot, 'zcode', 'bin'), { recursive: true })
    fakeCli(join(tmp, 'bin', 'zcode'), 'echo 0.18.0')
    expect(getHarnessOption('zcode', { ...options, pathEnv: join(tmp, 'bin') })).toMatchObject({ managed: false, version: '0.18.0' })
  })
})

describe('version probe', () => {
  it('stays installed with a null version when the CLI fails or the reader throws', () => {
    fakeCli(join(tmp, 'bin', 'codex'), 'echo broken >&2; exit 1')
    const options = { ...isolated, pathEnv: join(tmp, 'bin') }
    const expected = { available: true, installed: true, version: null }
    expect(getHarnessOption('codex', options)).toMatchObject(expected)
    const readVersion = () => {
      throw new Error('boom')
    }
    expect(getHarnessOption('codex', { ...options, readVersion })).toMatchObject(expected)
  })

  it('probes a binary once until its mtime changes', () => {
    const log = join(tmp, 'runs')
    const bin = fakeCli(join(tmp, 'bin', 'codex'), `echo run >> "${log}"\necho 1.0.0`)
    const options = { ...isolated, pathEnv: join(tmp, 'bin') }
    const runs = () => readFileSync(log, 'utf8').trim().split('\n').length
    expect(getHarnessOption('codex', options).version).toBe('1.0.0')
    expect(getHarnessOption('codex', options).version).toBe('1.0.0')
    expect(runs()).toBe(1)

    fakeCli(bin, `echo run >> "${log}"\necho 2.0.0`)
    utimesSync(bin, new Date(), new Date(Date.now() + 60_000))
    expect(getHarnessOption('codex', options).version).toBe('2.0.0')
    expect(runs()).toBe(2)
  })

  it('kills a hanging CLI, then leaves the other versions to the next listing', () => {
    // Ignores SIGTERM, so only SIGKILL ends it.
    fakeCli(join(tmp, 'bin', 'claude'), 'trap "" TERM\nwhile :; do :; done')
    const ran = join(tmp, 'codex-ran')
    fakeCli(join(tmp, 'bin', 'codex'), `touch "${ran}"\necho 1.0.0`)
    const options = { ...isolated, pathEnv: join(tmp, 'bin'), cursorState: CURSOR_STATE }
    const pick = () => Object.fromEntries(listHarnessOptions(options).map(o => [o.id, o]))

    const first = pick()
    expect(first['claude-code']).toMatchObject({ installed: true, version: null })
    expect(first.codex).toMatchObject({ installed: true, version: null })
    expect(existsSync(ran)).toBe(false)

    const startedAt = Date.now()
    const second = pick()
    expect(second['claude-code'].version).toBeNull()
    expect(second.codex.version).toBe('1.0.0')
    // The hang is cached, so it is not paid again.
    expect(Date.now() - startedAt).toBeLessThan(1500)
  }, 15_000)
})
