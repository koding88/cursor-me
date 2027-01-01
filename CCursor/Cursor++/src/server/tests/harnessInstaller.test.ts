import type { CommandResult, InstallOptions } from '../services/harness/harnessInstaller'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DownloadError,
  findNodeExecutable,
  findNpmExecutable,
  HarnessInstallBusyError,
  installableHarnessModes,
  installHarness,
  isHarnessInstalling,
  isInstallableHarnessMode,
} from '../services/harness/harnessInstaller'
import { getManagedMeta } from '../services/harness/harnessRuntimeLayout'
import { getCachedLatestVersion, resetVersionCacheForTests } from '../services/harness/harnessVersions'

/**
 * External harness installer. No network and no real npm: `npm install` is a fake that writes small
 * shell scripts where the real packages put their CLIs. The wrappers are real and are really executed.
 */
let tmp = ''
let root = ''
let node = ''
const npm = '/fake/bin/npm'

beforeEach(() => {
  // The space checks that wrappers quote their paths.
  tmp = mkdtempSync(join(tmpdir(), 'ccursor harness-installer-'))
  root = join(tmp, 'root')
  // A "node" that runs its script argument with sh, so scripts can be shell scripts too.
  node = script(join(tmp, 'node', 'node'), 'exec /bin/sh "$@"')
  resetVersionCacheForTests()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetVersionCacheForTests()
  rmSync(tmp, { recursive: true, force: true })
})

function script(path: string, body: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

const NPM_CASES = [
  { mode: 'claude-code', command: 'claude', pkg: '@anthropic-ai/claude-code', file: 'node_modules/.bin/claude', viaNode: false },
  { mode: 'opencode', command: 'opencode', pkg: '@opencode/cli', file: 'node_modules/.bin/opencode', viaNode: false },
  {
    mode: 'codex',
    command: 'codex',
    pkg: '@openai/codex',
    file: 'node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex',
    viaNode: false,
  },
  { mode: 'deepseek', command: 'dsh', pkg: '@deepseek-ai/dsh', file: 'node_modules/@deepseek-ai/dsh/lib/bin.js', viaNode: true },
] as const

const CODEX_FILE = NPM_CASES[2].file

/** Runs anything but npm for real. */
function runReal(command: string, args: string[]): CommandResult {
  try {
    return { code: 0, stdout: execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), stderr: '' }
  }
  catch {
    return { code: 1, stdout: '', stderr: 'failed' }
  }
}

function fakeRunner(install: (staging: string) => CommandResult | void | Promise<void>) {
  return vi.fn<NonNullable<InstallOptions['runCommand']>>(async (command, args) => {
    if (command !== npm)
      return runReal(command, args)
    return await install(args[args.indexOf('--prefix') + 1]) ?? { code: 0, stdout: '', stderr: '' }
  })
}

function npmOptions(file: string, version: string, overrides: InstallOptions = {}): InstallOptions {
  return {
    runtimeRoot: root,
    npmPath: npm,
    nodePath: node,
    platform: 'darwin',
    arch: 'arm64',
    latestVersion: version,
    runCommand: fakeRunner((staging) => {
      script(join(staging, file), `echo "tool v${version} (build)"`)
    }),
    ...overrides,
  }
}

function npmCalls(options: InstallOptions) {
  return vi.mocked(options.runCommand!).mock.calls.filter(([command]) => command === npm)
}

/** Names left in <root>/<mode>; a clean install has no dot dirs besides the meta file. */
const contents = (mode: string) => readdirSync(join(root, mode)).sort()

it('covers exactly the external harnesses', () => {
  expect(installableHarnessModes).toEqual(['claude-code', 'opencode', 'codex', 'deepseek', 'zcode'])
  expect(['cursor', 'ccursor', undefined].some(isInstallableHarnessMode)).toBe(false)
})

describe('npm harnesses', () => {
  it.each(NPM_CASES)('$mode: installs $pkg and writes a working $command wrapper', async ({ mode, command, pkg, file, viaNode }) => {
    const options = npmOptions(file, '1.2.3')
    expect(await installHarness(mode, options)).toEqual({ ok: true, action: 'installed', version: '1.2.3' })

    const [[, args, { cwd, env }]] = npmCalls(options)
    const staging = args[2]
    expect(args).toEqual(['install', '--prefix', staging, `${pkg}@latest`, '--no-audit', '--no-fund', '--loglevel=error'])
    expect(dirname(staging)).toBe(join(root, mode))
    expect(cwd).toBe(staging)
    expect(env?.PATH?.startsWith('/fake/bin:')).toBe(true)

    const wrapper = join(root, mode, 'bin', command)
    const installed = join(root, mode, 'npm', file)
    expect(readFileSync(wrapper, 'utf8')).toBe(`#!/bin/sh\nexec ${viaNode ? `"${node}" ` : ''}"${installed}" "$@"\n`)
    expect(statSync(wrapper).mode & 0o777).toBe(0o755)
    expect(runReal(wrapper, ['--version']).stdout).toBe('tool v1.2.3 (build)\n')
    expect(getManagedMeta(mode, root)).toEqual({ version: '1.2.3', installedAt: expect.any(String) })
    expect(contents(mode)).toEqual(['.harness-meta.json', 'bin', 'npm'])
  })

  it('updates in place and leaves session files alone', async () => {
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    mkdirSync(join(root, 'codex', 'sessions'))
    writeFileSync(join(root, 'codex', 'sessions', 'a.json'), '{}')
    writeFileSync(join(root, 'codex', 'npm', 'from-1.0.0'), '')

    expect(await installHarness('codex', npmOptions(CODEX_FILE, '2.0.0'))).toEqual({ ok: true, action: 'updated', version: '2.0.0' })
    expect(runReal(join(root, 'codex', 'bin', 'codex'), []).stdout).toContain('2.0.0')
    expect(existsSync(join(root, 'codex', 'npm', 'from-1.0.0'))).toBe(false)
    expect(contents('codex')).toEqual(['.harness-meta.json', 'bin', 'npm', 'sessions'])
    expect(readFileSync(join(root, 'codex', 'sessions', 'a.json'), 'utf8')).toBe('{}')
  })

  it('does nothing when the latest version is already installed and runs', async () => {
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    const again = npmOptions(CODEX_FILE, '1.0.0')
    expect(await installHarness('codex', again)).toEqual({ ok: true, action: 'updated', version: '1.0.0', alreadyUpToDate: true })
    expect(npmCalls(again)).toHaveLength(0)
  })

  it('reinstalls the latest version when the installed CLI no longer runs', async () => {
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    rmSync(join(root, 'codex', 'npm'), { recursive: true })
    expect(await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))).toEqual({ ok: true, action: 'updated', version: '1.0.0' })
  })

  it('looks up the latest version when it is not given, and caches it', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ version: '1.0.0' }))
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0', { latestVersion: undefined, fetchImpl }))
    expect(getManagedMeta('codex', root)?.version).toBe('1.0.0')
    expect(getCachedLatestVersion('codex')).toBe('1.0.0')
  })

  it('still installs when the latest version is unknown', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('', { status: 500 }))
    const result = await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0', { latestVersion: null, fetchImpl }))
    expect(result).toEqual({ ok: true, action: 'installed', version: '1.0.0' })
    expect(getManagedMeta('codex', root)?.version).toBe('1.0.0')
  })

  it('codex: falls back to codex.js on node when there is no native binary', async () => {
    const file = 'node_modules/@openai/codex/bin/codex.js'
    expect(await installHarness('codex', npmOptions(file, '1.0.0', { nodePath: null }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('Node.js is required'),
    })
    expect(await installHarness('codex', npmOptions(file, '1.0.0'))).toMatchObject({ ok: true, version: '1.0.0' })
    expect(readFileSync(join(root, 'codex', 'bin', 'codex'), 'utf8')).toContain(`exec "${node}" "${join(root, 'codex', 'npm', file)}"`)
  })

  it('explains that npm is missing', async () => {
    expect(await installHarness('claude-code', npmOptions('unused', '1.0.0', { npmPath: null }))).toEqual({
      ok: false,
      action: 'installed',
      version: null,
      error: 'Node.js and npm are required to install this harness. Install Node.js 22 or newer and try again.',
    })
  })

  it.each<[string, () => CommandResult | void, string]>([
    [
      'npm fails',
      () => ({ code: 1, stdout: '', stderr: 'npm error code E404\nnpm error Not found\nnpm error A complete log of this run can be found in: /x\n' }),
      'code E404 Not found',
    ],
    ['npm fails silently', () => ({ code: 7, stdout: '', stderr: '' }), 'npm install failed (exit 7)'],
    ['the package has no CLI', () => {}, 'npm install finished, but codex was not in the package.'],
  ])('keeps the previous install when %s', async (_name, install, error) => {
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    const result = await installHarness('codex', npmOptions(CODEX_FILE, '2.0.0', { runCommand: fakeRunner(install) }))
    expect(result).toEqual({ ok: false, action: 'updated', version: null, error })
    expect(runReal(join(root, 'codex', 'bin', 'codex'), []).stdout).toContain('1.0.0')
    expect(getManagedMeta('codex', root)?.version).toBe('1.0.0')
    expect(contents('codex')).toEqual(['.harness-meta.json', 'bin', 'npm'])
  })

  it('restores the previous files when the wrapper cannot be written', async () => {
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    const wrapper = join(root, 'codex', 'bin', 'codex')
    rmSync(wrapper)
    mkdirSync(join(wrapper, 'in-the-way'), { recursive: true })
    expect((await installHarness('codex', npmOptions(CODEX_FILE, '2.0.0'))).ok).toBe(false)
    expect(runReal(join(root, 'codex', 'npm', CODEX_FILE), []).stdout).toContain('1.0.0')
    expect(contents('codex')).toEqual(['.harness-meta.json', 'bin', 'npm'])
  })

  it('removes work dirs abandoned by an earlier process, but not recent ones', async () => {
    const recent = `.install-${Date.now()}-aaaa`
    for (const name of ['.install-1000-aaaa', '.old-1000-aaaa', recent])
      mkdirSync(join(root, 'codex', name), { recursive: true })
    await installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))
    expect(contents('codex')).toEqual(['.harness-meta.json', recent, 'bin', 'npm'].sort())
  })

  it('rejects a second install of the same harness while one is running', async () => {
    let finish = () => {}
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const running = installHarness('codex', npmOptions(CODEX_FILE, '1.0.0', {
      runCommand: fakeRunner(async (staging) => {
        await gate
        script(join(staging, CODEX_FILE), 'echo 1.0.0')
      }),
    }))
    expect(isHarnessInstalling('codex')).toBe(true)
    expect(isHarnessInstalling('opencode')).toBe(false)
    await expect(installHarness('codex', npmOptions(CODEX_FILE, '1.0.0'))).rejects.toBeInstanceOf(HarnessInstallBusyError)
    finish()
    expect((await running).ok).toBe(true)
    expect(isHarnessInstalling('codex')).toBe(false)
  })

  it('reports a command that cannot be started, using the real process runner', async () => {
    const options = npmOptions(CODEX_FILE, '1.0.0', { npmPath: join(tmp, 'no-such-npm'), runCommand: undefined })
    expect(await installHarness('codex', options)).toMatchObject({ ok: false, error: expect.stringContaining('ENOENT') })
  })
})

describe('zcode', () => {
  const ASSET = 'https://github.com/zai-org/ZCode/releases/download/v4.0.0/ZCode-4.0.0-mac-arm64.zip'

  function zcodeOptions(overrides: InstallOptions = {}): InstallOptions {
    return {
      runtimeRoot: root,
      nodePath: node,
      platform: 'darwin',
      arch: 'arm64',
      fetchImpl: vi.fn<typeof fetch>(async () => Response.json({ tag_name: 'v4.0.0' })),
      runCommand: async (command, args) => runReal(command, args),
      downloadFile: vi.fn(async (_url: string, dest: string) => writeFileSync(dest, 'zip')),
      extractEntry: vi.fn(async (_zip: string, _entry: string, dest: string) => writeFileSync(dest, 'echo 0.18.0\n')),
      ...overrides,
    }
  }

  it('installs zcode.cjs from the release zip and records the release version', async () => {
    const options = zcodeOptions()
    expect(await installHarness('zcode', options)).toEqual({ ok: true, action: 'installed', version: '4.0.0' })
    expect(options.downloadFile).toHaveBeenCalledWith(ASSET, expect.stringContaining(join(root, 'zcode', '.download-')))
    expect(vi.mocked(options.extractEntry!).mock.calls[0][1]).toBe('ZCode.app/Contents/Resources/glm/zcode.cjs')

    const wrapper = join(root, 'zcode', 'bin', 'zcode')
    expect(readFileSync(wrapper, 'utf8')).toBe(`#!/bin/sh\nexec "${node}" "${join(root, 'zcode', 'cli', 'zcode.cjs')}" "$@"\n`)
    expect(runReal(wrapper, ['--version']).stdout).toBe('0.18.0\n')
    expect(getManagedMeta('zcode', root)).toEqual({ version: '4.0.0', cliVersion: '0.18.0', installedAt: expect.any(String) })
    expect(contents('zcode')).toEqual(['.harness-meta.json', 'bin', 'cli'])

    const again = zcodeOptions()
    expect(await installHarness('zcode', again)).toMatchObject({ ok: true, version: '4.0.0', alreadyUpToDate: true })
    expect(again.downloadFile).not.toHaveBeenCalled()
  })

  it('streams the download to disk', async () => {
    let zip = ''
    const options = zcodeOptions({
      latestVersion: '4.0.0',
      downloadFile: undefined,
      fetchImpl: async () => new Response('zip bytes'),
      extractEntry: async (zipPath, _entry, dest) => {
        zip = readFileSync(zipPath, 'utf8')
        writeFileSync(dest, 'echo 0.18.0\n')
      },
    })
    expect((await installHarness('zcode', options)).ok).toBe(true)
    expect(zip).toBe('zip bytes')
  })

  it('looks the zip up in the release when the usual name is a 404', async () => {
    const renamed = 'https://github.com/zai-org/ZCode/releases/download/v4.0.0/Renamed-mac-arm64.zip'
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      assets: [
        { name: 'Renamed-mac-x64.zip', browser_download_url: 'https://github.com/wrong' },
        { name: 'Renamed-mac-arm64.zip', browser_download_url: renamed },
      ],
    }))
    const downloadFile = vi.fn(async (url: string, dest: string) => {
      if (url === ASSET)
        throw new DownloadError(404, url)
      writeFileSync(dest, 'zip')
    })
    expect((await installHarness('zcode', zcodeOptions({ latestVersion: '4.0.0', fetchImpl, downloadFile }))).ok).toBe(true)
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.github.com/repos/zai-org/ZCode/releases/tags/v4.0.0')
    expect(downloadFile.mock.calls.map(([url]) => url)).toEqual([ASSET, renamed])
  })

  it.each<[string, InstallOptions, string]>([
    ['node is missing', { nodePath: null }, 'Node.js is required'],
    ['the platform is not macOS', { platform: 'linux' }, 'ZCode automatic install is only available on macOS.'],
    ['the release cannot be found', { fetchImpl: async () => new Response('', { status: 404 }) }, 'Could not determine the latest ZCode version.'],
    ['the download is empty', { downloadFile: async (_url, dest) => writeFileSync(dest, '') }, 'download was empty'],
    ['the CLI is not in the zip', { extractEntry: async (_zip, _entry, dest) => writeFileSync(dest, '') }, 'does not contain its CLI'],
  ])('fails cleanly when %s', async (_name, overrides, error) => {
    expect(await installHarness('zcode', zcodeOptions(overrides))).toEqual({
      ok: false,
      action: 'installed',
      version: null,
      error: expect.stringContaining(error),
    })
    expect(existsSync(join(root, 'zcode')) ? contents('zcode') : []).toEqual([])
  })
})

describe('node and npm lookup', () => {
  it('prefers the env overrides, then PATH', () => {
    const onPath = join(tmp, 'on-path')
    script(join(onPath, 'npm'), '')
    script(join(onPath, 'node'), '')
    vi.stubEnv('PATH', onPath)
    vi.stubEnv('CCURSOR_NPM_PATH', '')
    vi.stubEnv('CCURSOR_NODE_PATH', '')
    expect(findNpmExecutable()).toBe(join(onPath, 'npm'))
    expect(findNodeExecutable()).toBe(join(onPath, 'node'))

    vi.stubEnv('CCURSOR_NPM_PATH', script(join(tmp, 'custom', 'npm'), ''))
    vi.stubEnv('CCURSOR_NODE_PATH', node)
    expect(findNpmExecutable()).toBe(join(tmp, 'custom', 'npm'))
    expect(findNodeExecutable()).toBe(node)
  })

  it('takes the newest nvm version when PATH has none', () => {
    // setup.ts points HOME at a temp dir.
    const versions = join(process.env.HOME!, '.nvm', 'versions', 'node')
    for (const version of ['v9.9.0', 'v24.2.0', 'v22.20.0'])
      script(join(versions, version, 'bin', 'npm'), '')
    vi.stubEnv('PATH', '')
    vi.stubEnv('CCURSOR_NPM_PATH', '')
    try {
      expect(findNpmExecutable()).toBe(join(versions, 'v24.2.0', 'bin', 'npm'))
    }
    finally {
      rmSync(join(process.env.HOME!, '.nvm'), { recursive: true })
    }
  })
})
