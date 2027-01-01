/**
 * Installs and updates the external agent harnesses in the managed runtime root
 * (layout: harnessRuntimeLayout.ts).
 *
 *   claude-code, opencode, codex, deepseek → `npm install <package>@latest`
 *   zcode                                  → zcode.cjs taken from the ZCode macOS release zip
 *
 * Everything is prepared in a staging dir and then renamed into place, so a failed install leaves the
 * previous one working.
 *
 * Windows: wrappers are `.cmd` files; the catalog looks for them and processes run through the
 * shell, since Node cannot execute `.cmd` files directly.
 */
import type { ExternalHarnessMode } from './harnessVersions'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createWriteStream, existsSync, readdirSync, realpathSync } from 'node:fs'
import { chmod, cp, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { getManagedMeta, HARNESS_COMMANDS, isExecutableFile, managedMetaPath, managedRuntimeRoot } from './harnessRuntimeLayout'
import {
  compareVersions,
  EXTERNAL_HARNESS_MODES,
  extractVersion,
  GITHUB_API_HEADERS,
  HARNESS_NPM_PACKAGES,
  isUpdateAvailable,
  refreshLatestVersions,
  ZCODE_RELEASES_API,
} from './harnessVersions'

export interface CommandOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

export interface InstallOptions {
  runtimeRoot?: string
  fetchImpl?: typeof fetch
  runCommand?: (command: string, args: string[], options: CommandOptions) => Promise<CommandResult>
  /** Default: looked up on this machine. null means "not installed". */
  npmPath?: string | null
  /** Default: looked up on this machine. null means "not installed". */
  nodePath?: string | null
  platform?: NodeJS.Platform
  arch?: string
  /** Default: looked up online. */
  latestVersion?: string | null
  /** Rejects with a DownloadError for HTTP failures. */
  downloadFile?: (url: string, dest: string) => Promise<void>
  /** Writes one zip entry to dest. */
  extractEntry?: (zipPath: string, entry: string, dest: string) => Promise<void>
}

export interface InstallResult {
  ok: boolean
  action: 'installed' | 'updated'
  version: string | null
  alreadyUpToDate?: boolean
  error?: string
}

export class HarnessInstallBusyError extends Error {
  constructor(readonly mode: ExternalHarnessMode) {
    super(`${mode} is already installing`)
    this.name = 'HarnessInstallBusyError'
  }
}

export class DownloadError extends Error {
  constructor(readonly status: number, url: string) {
    super(`Download failed (HTTP ${status}): ${url}`)
    this.name = 'DownloadError'
  }
}

const INSTALL_TIMEOUT_MS = 10 * 60_000
const VERSION_TIMEOUT_MS = 10_000
const MAX_OUTPUT_CHARS = 64 * 1024
const MAX_ERROR_CHARS = 500
/** Work dirs older than this were left by a process that died mid-install. */
const ABANDONED_AFTER_MS = 60 * 60_000

const NPM_MISSING = 'Node.js and npm are required to install this harness. Install Node.js 22 or newer and try again.'
const NODE_MISSING = 'Node.js is required to run this harness. Install Node.js 22 or newer and try again.'

const ZCODE_ENTRY = 'ZCode.app/Contents/Resources/glm/zcode.cjs'

// ── Entry points ──

export const installableHarnessModes: readonly ExternalHarnessMode[] = EXTERNAL_HARNESS_MODES

export function isInstallableHarnessMode(value: unknown): value is ExternalHarnessMode {
  return (installableHarnessModes as readonly unknown[]).includes(value)
}

type Installer = (mode: ExternalHarnessMode, options: InstallOptions) => Promise<InstallResult>

const inFlight = new Map<ExternalHarnessMode, Promise<InstallResult>>()
let testInstaller: Installer | null = null

export function isHarnessInstalling(mode: ExternalHarnessMode): boolean {
  return inFlight.has(mode)
}

/** Replaces the real installer (busy tracking still applies); null restores it. */
export function setHarnessInstallerForTests(installer: Installer | null): void {
  testInstaller = installer
}

/**
 * Installs the latest version, or updates the managed one. Failures resolve with `ok: false`; the
 * only rejection is HarnessInstallBusyError, when this harness is already being installed.
 */
export async function installHarness(mode: ExternalHarnessMode, options: InstallOptions = {}): Promise<InstallResult> {
  if (inFlight.has(mode))
    throw new HarnessInstallBusyError(mode)
  const run = (testInstaller ?? performInstall)(mode, options)
  inFlight.set(mode, run)
  try {
    return await run
  }
  finally {
    inFlight.delete(mode)
  }
}

// ── Processes ──

async function runProcess(command: string, args: string[], options: CommandOptions & { stdoutFd?: number }): Promise<CommandResult> {
  return await new Promise((resolve) => {
    // Its own process group on POSIX, so a timeout also ends npm's lifecycle scripts.
    const detached = process.platform !== 'win32'
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', options.stdoutFd ?? 'pipe', 'pipe'],
      windowsHide: true,
      // npm.cmd and the managed .cmd wrappers need a shell on Windows.
      shell: process.platform === 'win32',
      detached,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    // Keep the tail: that is where CLIs print the reason they failed.
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-MAX_OUTPUT_CHARS)
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAX_OUTPUT_CHARS)
    })
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          try {
            if (detached && child.pid)
              process.kill(-child.pid, 'SIGKILL')
            else
              child.kill('SIGKILL')
          }
          catch { /* already gone */ }
        }, options.timeoutMs)
      : undefined
    child.once('error', (error) => {
      clearTimeout(timer)
      resolve({ code: 1, stdout, stderr: error.message })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (timedOut)
        stderr += `\nTimed out after ${Math.round((options.timeoutMs ?? 0) / 1000)}s.`
      resolve({ code: timedOut ? 1 : code ?? 1, stdout, stderr })
    })
  })
}

/** Last lines worth showing from a failed command's stderr. */
function summarizeFailure(stderr: string, fallback: string): string {
  const lines = stderr
    .split('\n')
    .map(line => line.replace(/^npm (?:error|ERR!)\s*/, '').trim())
    .filter(line => line && !line.startsWith('A complete log of this run'))
  return lines.slice(-3).join(' ').slice(0, MAX_ERROR_CHARS) || fallback
}

// ── Node and npm lookup ──

/** Usual Node locations. A GUI-launched Cursor often has none of them on PATH. */
function commonNodeDirs(): string[] {
  const home = homedir()
  const nvmVersions = join(home, '.nvm', 'versions', 'node')
  let nvm: string[] = []
  try {
    nvm = readdirSync(nvmVersions).sort((a, b) => compareVersions(b, a)).map(version => join(nvmVersions, version, 'bin'))
  }
  catch { /* nvm is not installed */ }
  return [
    ...nvm,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.volta', 'bin'),
    join(home, '.fnm', 'aliases', 'default', 'bin'),
    join(home, '.asdf', 'shims'),
  ]
}

function findTool(names: string[], override: string | undefined, extraDirs: string[] = []): string | null {
  if (override && isAbsolute(override) && isExecutableFile(override))
    return override
  const pathDirs = (process.env.PATH ?? '').split(delimiter).filter(dir => isAbsolute(dir))
  for (const dir of new Set([...pathDirs, ...commonNodeDirs(), ...extraDirs])) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (isExecutableFile(candidate))
        return candidate
    }
  }
  return null
}

export function findNpmExecutable(): string | null {
  return findTool(process.platform === 'win32' ? ['npm.cmd', 'npm'] : ['npm'], process.env.CCURSOR_NPM_PATH)
}

export function findNodeExecutable(npmPath?: string | null): string | null {
  const node = findTool(
    [process.platform === 'win32' ? 'node.exe' : 'node'],
    process.env.CCURSOR_NODE_PATH,
    npmPath ? [dirname(npmPath)] : [],
  )
  // fnm's per-shell dirs disappear, and wrappers outlive the shell; use the version they link to.
  return node?.includes('fnm_multishells') ? realpathSync(node) : node
}

// ── Files ──

interface InstallContext {
  mode: ExternalHarnessMode
  modeDir: string
  runtimeRoot: string
  wrapper: string
  platform: NodeJS.Platform
  arch: string
  latestVersion: string | null
  runCommand: NonNullable<InstallOptions['runCommand']>
  options: InstallOptions
}

function uniqueSuffix(): string {
  return `${Date.now()}-${randomBytes(4).toString('hex')}`
}

async function removeQuietly(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true }).catch(() => {})
}

async function removeAbandonedWorkDirs(modeDir: string): Promise<void> {
  for (const name of await readdir(modeDir).catch(() => [])) {
    const startedAt = /^\.(?:install|old|download)-(\d+)-/.exec(name)?.[1]
    if (startedAt && Date.now() - Number(startedAt) > ABANDONED_AFTER_MS)
      await removeQuietly(join(modeDir, name))
  }
}

async function moveDir(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV')
      throw e
    await cp(from, to, { recursive: true, verbatimSymlinks: true })
    await removeQuietly(from)
  }
}

/** Moves staging to target, then publishes the wrapper; if either fails, the previous target comes back. */
async function activate(context: InstallContext, staging: string, target: string, command: string[]): Promise<void> {
  const previous = join(context.modeDir, `.old-${uniqueSuffix()}`)
  const hadPrevious = existsSync(target)
  if (hadPrevious)
    await rename(target, previous)
  try {
    await moveDir(staging, target)
    await writeWrapper(context, command)
  }
  catch (e) {
    await removeQuietly(target)
    if (hadPrevious)
      await rename(previous, target)
    throw e
  }
  await removeQuietly(previous)
}

async function writeFileAtomic(path: string, content: string, mode: number): Promise<void> {
  const temp = `${path}.tmp-${uniqueSuffix()}`
  try {
    await writeFile(temp, content, { mode })
    // writeFile's mode is reduced by the umask.
    await chmod(temp, mode)
    await rename(temp, path)
  }
  catch (e) {
    await removeQuietly(temp)
    throw e
  }
}

async function writeWrapper(context: InstallContext, command: string[]): Promise<void> {
  await mkdir(dirname(context.wrapper), { recursive: true })
  const content = context.platform === 'win32'
    ? `@${command.map(part => `"${part.replaceAll('%', '%%')}"`).join(' ')} %*\r\n`
    : `#!/bin/sh\nexec ${command.map(part => `"${part.replace(/[\\"$`]/g, '\\$&')}"`).join(' ')} "$@"\n`
  await writeFileAtomic(context.wrapper, content, 0o755)
}

/** First line the installed CLI prints for --version; null when it does not run. */
async function readCliVersion(context: InstallContext): Promise<string | null> {
  const result = await context.runCommand(context.wrapper, ['--version'], { env: process.env, timeoutMs: VERSION_TIMEOUT_MS })
  if (result.code !== 0)
    return null
  return result.stdout.split('\n').map(line => line.trim()).find(Boolean) ?? null
}

// ── npm harnesses ──

const CODEX_TARGETS: Record<string, string> = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
}

interface Launch {
  /** Path inside the npm dir, so it holds both before and after the staging dir is moved. */
  file: string
  needsNode: boolean
}

/** Ways to start each CLI, best first. */
function launchCandidates(mode: Exclude<ExternalHarnessMode, 'zcode'>, platform: NodeJS.Platform, arch: string): Launch[] {
  const packageDir = join('node_modules', HARNESS_NPM_PACKAGES[mode])
  const shim = (name: string) => join('node_modules', '.bin', platform === 'win32' ? `${name}.cmd` : name)
  switch (mode) {
    case 'claude-code':
      return [
        { file: shim('claude'), needsNode: false },
        { file: join(packageDir, 'bin', 'claude.exe'), needsNode: false },
      ]
    case 'opencode':
      return [
        { file: shim('opencode'), needsNode: false },
        { file: join(packageDir, 'bin', 'opencode.exe'), needsNode: false },
      ]
    case 'codex': {
      const target = CODEX_TARGETS[`${platform}-${arch}`]
      const script = { file: join(packageDir, 'bin', 'codex.js'), needsNode: true }
      if (!target)
        return [script]
      const binary = platform === 'win32' ? 'codex.exe' : 'codex'
      return [{ file: join(`${packageDir}-${platform}-${arch}`, 'vendor', target, 'bin', binary), needsNode: false }, script]
    }
    case 'deepseek':
      return [{ file: join(packageDir, 'lib', 'bin.js'), needsNode: true }]
  }
}

async function installFromNpm(context: InstallContext, mode: Exclude<ExternalHarnessMode, 'zcode'>): Promise<string | null> {
  const { options, modeDir } = context
  const npm = options.npmPath === undefined ? findNpmExecutable() : options.npmPath
  if (!npm)
    throw new Error(NPM_MISSING)
  const node = options.nodePath === undefined ? findNodeExecutable(npm) : options.nodePath

  const staging = join(modeDir, `.install-${uniqueSuffix()}`)
  try {
    await mkdir(staging, { recursive: true, mode: 0o700 })
    const result = await context.runCommand(
      npm,
      ['install', '--prefix', staging, `${HARNESS_NPM_PACKAGES[mode]}@latest`, '--no-audit', '--no-fund', '--loglevel=error'],
      {
        cwd: staging,
        // npm and the packages' install scripts start with `#!/usr/bin/env node`.
        env: {
          ...process.env,
          PATH: [dirname(npm), node && dirname(node), process.env.PATH].filter(Boolean).join(delimiter),
        },
        timeoutMs: INSTALL_TIMEOUT_MS,
      },
    )
    if (result.code !== 0)
      throw new Error(summarizeFailure(result.stderr, `npm install failed (exit ${result.code})`))

    const launch = launchCandidates(mode, context.platform, context.arch).find(({ file }) => existsSync(join(staging, file)))
    if (!launch)
      throw new Error(`npm install finished, but ${HARNESS_COMMANDS[mode]} was not in the package.`)
    if (launch.needsNode && !node)
      throw new Error(NODE_MISSING)
    await chmod(join(staging, launch.file), 0o755)

    const target = join(modeDir, 'npm')
    const installed = join(target, launch.file)
    await activate(context, staging, target, launch.needsNode && node ? [node, installed] : [installed])
  }
  finally {
    await removeQuietly(staging)
  }

  const output = await readCliVersion(context)
  const version = (output && extractVersion(output)) ?? output ?? context.latestVersion
  await writeMeta(context, { version: context.latestVersion ?? version })
  return version
}

// ── ZCode ──

async function downloadToFile(url: string, dest: string, fetchImpl: typeof fetch): Promise<void> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(INSTALL_TIMEOUT_MS) })
  if (!res.ok)
    throw new DownloadError(res.status, url)
  if (!res.body)
    throw new Error(`Download was empty: ${url}`)
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(dest))
}

async function unzipEntry(zipPath: string, entry: string, dest: string): Promise<void> {
  const file = await open(dest, 'w')
  try {
    const result = await runProcess('unzip', ['-p', zipPath, entry], {
      env: process.env,
      stdoutFd: file.fd,
      timeoutMs: INSTALL_TIMEOUT_MS,
    })
    if (result.code !== 0)
      throw new Error(summarizeFailure(result.stderr, `unzip failed (exit ${result.code})`))
  }
  finally {
    await file.close()
  }
}

async function requireNonEmpty(path: string, message: string): Promise<void> {
  const size = await stat(path).then(info => info.size, () => 0)
  if (size === 0)
    throw new Error(message)
}

/** The release's own asset list, for when its zip is not named the usual way. */
async function findZcodeAsset(version: string, arch: string, fetchImpl: typeof fetch): Promise<string | null> {
  const res = await fetchImpl(`${ZCODE_RELEASES_API}/tags/v${version}`, {
    headers: GITHUB_API_HEADERS,
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok)
    return null
  const release = await res.json() as { assets?: { name?: string, browser_download_url?: string }[] } | null
  return release?.assets?.find(asset => asset.name?.endsWith(`mac-${arch}.zip`))?.browser_download_url ?? null
}

async function installZcode(context: InstallContext): Promise<string | null> {
  const { options, modeDir, arch, latestVersion } = context
  if (context.platform !== 'darwin')
    throw new Error('ZCode automatic install is only available on macOS.')
  if (arch !== 'arm64' && arch !== 'x64')
    throw new Error(`ZCode has no macOS build for ${arch}.`)
  const node = options.nodePath === undefined ? findNodeExecutable() : options.nodePath
  if (!node)
    throw new Error(NODE_MISSING)
  if (!latestVersion)
    throw new Error('Could not determine the latest ZCode version.')

  const fetchImpl = options.fetchImpl ?? fetch
  const download = options.downloadFile ?? ((url, dest) => downloadToFile(url, dest, fetchImpl))
  const extract = options.extractEntry ?? unzipEntry
  const suffix = uniqueSuffix()
  const zip = join(modeDir, `.download-${suffix}.zip`)
  const staging = join(modeDir, `.install-${suffix}`)
  try {
    await mkdir(staging, { recursive: true, mode: 0o700 })
    try {
      await download(`https://github.com/zai-org/ZCode/releases/download/v${latestVersion}/ZCode-${latestVersion}-mac-${arch}.zip`, zip)
    }
    catch (e) {
      const assetUrl = e instanceof DownloadError && e.status === 404
        ? await findZcodeAsset(latestVersion, arch, fetchImpl)
        : null
      if (!assetUrl)
        throw e
      await download(assetUrl, zip)
    }
    await requireNonEmpty(zip, 'The ZCode download was empty.')
    await extract(zip, ZCODE_ENTRY, join(staging, 'zcode.cjs'))
    await requireNonEmpty(join(staging, 'zcode.cjs'), 'The ZCode download does not contain its CLI.')

    const target = join(modeDir, 'cli')
    await activate(context, staging, target, [node, join(target, 'zcode.cjs')])
  }
  finally {
    await removeQuietly(staging)
    await removeQuietly(zip)
  }

  await writeMeta(context, { version: latestVersion, cliVersion: await readCliVersion(context) })
  return latestVersion
}

// ── Install ──

async function writeMeta(context: InstallContext, meta: { version: string | null, cliVersion?: string | null }): Promise<void> {
  const content = `${JSON.stringify({ ...meta, installedAt: new Date().toISOString() }, null, 2)}\n`
  await writeFileAtomic(managedMetaPath(context.mode, context.runtimeRoot), content, 0o644)
}

/** Version of a managed install that still runs, on the same scale as the latest version. */
async function readInstalledVersion(context: InstallContext): Promise<string | null> {
  const output = await readCliVersion(context)
  if (!output)
    return null
  return context.mode === 'zcode'
    ? getManagedMeta('zcode', context.runtimeRoot)?.version ?? null
    : extractVersion(output)
}

async function performInstall(mode: ExternalHarnessMode, options: InstallOptions): Promise<InstallResult> {
  const runtimeRoot = options.runtimeRoot ?? managedRuntimeRoot()
  const platform = options.platform ?? process.platform
  const modeDir = join(runtimeRoot, mode)
  const command = HARNESS_COMMANDS[mode]
  const wrapper = join(modeDir, 'bin', platform === 'win32' ? `${command}.cmd` : command)
  const action = existsSync(wrapper) ? 'updated' : 'installed'
  try {
    const latestVersion = options.latestVersion
      ?? (await refreshLatestVersions([mode], { force: true, fetchImpl: options.fetchImpl }))[mode]
      ?? null
    const context: InstallContext = {
      mode,
      modeDir,
      runtimeRoot,
      wrapper,
      platform,
      arch: options.arch ?? process.arch,
      latestVersion,
      runCommand: options.runCommand ?? runProcess,
      options,
    }
    if (action === 'updated') {
      const installed = await readInstalledVersion(context)
      if (isUpdateAvailable(installed, latestVersion) === false)
        return { ok: true, action, version: installed, alreadyUpToDate: true }
    }
    await removeAbandonedWorkDirs(modeDir)
    const version = mode === 'zcode' ? await installZcode(context) : await installFromNpm(context, mode)
    return { ok: true, action, version }
  }
  catch (e) {
    return { ok: false, action, version: null, error: e instanceof Error ? e.message : String(e) }
  }
}
