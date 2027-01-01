/**
 * Agent harness catalog: the seven selectable harnesses with their install state.
 *
 *   - cursor    → official managed-local harness, state from harnessStore.ts
 *   - ccursor   → built-in loop, always available
 *   - the rest  → external CLIs, looked up in the managed runtime root, then PATH, then common bin dirs;
 *                 harnessInstaller.ts installs them into the managed root
 *
 * Detection is synchronous and serves GET /ccursor/harness, so it never throws and version probing is
 * bounded: results are cached per binary, and one listing spends about PROBE_BUDGET_MS at most plus
 * the probe in flight. Every input is injectable so tests never depend on the machine's own CLIs.
 */
import type { HarnessMode } from '../../data/defaults'
import type { HarnessState } from './harnessStore'
import type { ExternalHarnessMode } from './harnessVersions'
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { HARNESS_MODES } from '../../data/defaults'
import { isHarnessInstalling } from './harnessInstaller'
import { getManagedMeta, HARNESS_COMMANDS, isExecutableFile, managedRuntimeRoot } from './harnessRuntimeLayout'
import { readHarnessState } from './harnessStore'
import { extractVersion, getCachedLatestVersion, isUpdateAvailable } from './harnessVersions'

export const HARNESS_ORDER: readonly HarnessMode[] = HARNESS_MODES

/**
 * Same values as readHarnessState() for the official Cursor harness. Of these, the other harnesses only
 * have updateAvailable and latestVersion.
 */
type CursorHarnessFields = Pick<
  HarnessState,
  'channel' | 'ideVersion' | 'requiredCursor' | 'compatibility' | 'compatible' | 'updateAvailable' | 'latestVersion'
>

export interface HarnessOptionState extends Partial<CursorHarnessFields> {
  id: HarnessMode
  name: string
  description: string
  /** Can be selected right now. */
  available: boolean
  installed: boolean
  version: string | null
  /** Why the harness is unavailable, in one sentence. */
  detail?: string
  /** Command for installing it by hand. */
  installHint?: string
  updateSupported?: boolean
  /** POST /ccursor/harness/install accepts it. */
  installable?: boolean
  /** An install is running right now. */
  installing?: boolean
  /** External only: the binary in use is the one in the managed runtime root. */
  managed?: boolean
}

export interface CatalogOptions {
  /** Holds <mode>/bin/<command>. Default: CCURSOR_HARNESS_RUNTIME_DIR or ~/.ccursor/harnesses. */
  managedRoot?: string
  /** PATH-style list. Default: process.env.PATH. */
  pathEnv?: string
  /** Searched after pathEnv. Default: the usual per-user and Homebrew bin dirs. */
  commonDirs?: readonly string[]
  /** Replaces the cached `<bin> --version` probe. */
  readVersion?: (bin: string) => string | null
  cursorState?: HarnessState
  /** Default: the last versions harnessVersions.ts looked up. */
  latestVersions?: Partial<Record<ExternalHarnessMode, string | null>>
  /** Default: the installs running in this process. */
  installingModes?: readonly ExternalHarnessMode[]
}

const LABELS: Record<HarnessMode, { name: string, description: string }> = {
  'cursor': { name: 'Cursor Agent Harness', description: 'Cursor\'s own agent, running your BYOK models.' },
  'claude-code': { name: 'Claude Code', description: 'Anthropic\'s Claude Code loop, with its own tools and session.' },
  'opencode': { name: 'opencode', description: 'Open-source opencode loop, with its own tools and skills.' },
  'codex': { name: 'Codex', description: 'OpenAI Codex harness, with its own tools and sandbox.' },
  'deepseek': { name: 'DeepSeek Harness', description: 'DeepSeek Harness, with its own tools and sessions.' },
  'zcode': { name: 'ZCode', description: 'Z.ai\'s ZCode harness, with its own tools and workflows.' },
  'ccursor': { name: 'CCursor', description: 'Built-in agent loop. Works with any BYOK model.' },
}

const INSTALL_HINTS: Record<ExternalHarnessMode, string> = {
  'claude-code': 'npm i -g @anthropic-ai/claude-code',
  'opencode': 'curl -fsSL https://opencode.ai/install | bash',
  'codex': 'npm i -g @openai/codex',
  'deepseek': 'npm i -g @deepseek-ai/dsh',
  'zcode': 'Build zai-org/ZCode CLI',
}

// ── Binary lookup ──

function defaultCommonDirs(): string[] {
  const home = homedir()
  return [
    join(home, '.local', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
}

function findBinary(mode: ExternalHarnessMode, managedRoot: string, options: CatalogOptions): string | null {
  const command = HARNESS_COMMANDS[mode]
  const names = process.platform === 'win32' ? [`${command}.exe`, `${command}.cmd`, command] : [command]
  // Relative PATH entries would resolve against the server's own cwd; ignore them.
  const searchDirs = [
    ...(options.pathEnv ?? process.env.PATH ?? '').split(delimiter),
    ...(options.commonDirs ?? defaultCommonDirs()),
  ].filter(dir => isAbsolute(dir))
  for (const dir of new Set([join(managedRoot, mode, 'bin'), ...searchDirs])) {
    for (const name of names) {
      const bin = join(dir, name)
      if (isExecutableFile(bin))
        return bin
    }
  }
  return null
}

// ── Version probe ──

const PROBE_TIMEOUT_MS = 2000
/** Once a listing has spent this long probing, leave the remaining versions to the next call. */
const PROBE_BUDGET_MS = 2000
/** Retry a failed probe eventually (it may have been a slow cold start), but not on every request. */
const FAILED_PROBE_TTL_MS = 10 * 60_000
const MAX_VERSION_LENGTH = 100

const versionCache = new Map<string, { mtimeMs: number, version: string | null, probedAt: number }>()

/** 'codex-cli 0.180.0' → '0.180.0'; lines without a version number stay as they are. */
function normalizeVersionOutput(line: string): string {
  return (extractVersion(line) ?? line).slice(0, MAX_VERSION_LENGTH)
}

function probeVersion(bin: string): string | null {
  try {
    const stdout = execFileSync(bin, ['--version'], {
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT_MS,
      // A CLI that ignores SIGTERM would otherwise block this call past the timeout.
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      // Node cannot execute a .cmd wrapper on Windows without a shell.
      shell: process.platform === 'win32',
      // npm-installed CLIs start with `#!/usr/bin/env node`, and node usually sits next to them; a
      // GUI-launched Cursor often has neither on PATH.
      env: { ...process.env, PATH: [dirname(bin), process.env.PATH].filter(Boolean).join(delimiter) },
    })
    const line = stdout.split('\n').map(text => text.trim()).find(Boolean)
    return line ? normalizeVersionOutput(line) : null
  }
  catch {
    return null
  }
}

/** Cached probe with its own time budget; create one per listing. */
function createVersionReader(): (bin: string) => string | null {
  let spentMs = 0
  return (bin) => {
    let mtimeMs: number
    try {
      mtimeMs = statSync(bin).mtimeMs
    }
    catch {
      return null
    }
    const cached = versionCache.get(bin)
    if (cached?.mtimeMs === mtimeMs && (cached.version !== null || Date.now() - cached.probedAt < FAILED_PROBE_TTL_MS))
      return cached.version
    if (spentMs >= PROBE_BUDGET_MS)
      return null
    const startedAt = Date.now()
    const version = probeVersion(bin)
    const probedAt = Date.now()
    spentMs += probedAt - startedAt
    versionCache.set(bin, { mtimeMs, version, probedAt })
    return version
  }
}

// ── Option state ──

function externalOption(mode: ExternalHarnessMode, options: CatalogOptions, readVersion: (bin: string) => string | null): HarnessOptionState {
  const managedRoot = options.managedRoot ?? managedRuntimeRoot()
  const latestVersion = options.latestVersions ? options.latestVersions[mode] ?? null : getCachedLatestVersion(mode)
  const base = {
    id: mode,
    ...LABELS[mode],
    installHint: INSTALL_HINTS[mode],
    updateSupported: true,
    installable: true,
    installing: options.installingModes ? options.installingModes.includes(mode) : isHarnessInstalling(mode),
    latestVersion,
  }
  const bin = findBinary(mode, managedRoot, options)
  if (!bin) {
    return {
      ...base,
      available: false,
      installed: false,
      managed: false,
      version: null,
      updateAvailable: null,
      detail: `Install it here, or put \`${HARNESS_COMMANDS[mode]}\` on your PATH.`,
    }
  }
  const managed = dirname(bin) === join(managedRoot, mode, 'bin')
  // The ZCode CLI has its own version numbers; the release it came from is what latestVersion counts.
  let version = managed && mode === 'zcode' ? getManagedMeta(mode, managedRoot)?.version ?? null : null
  try {
    version ??= readVersion(bin)
  }
  catch { /* the binary is there; only its version is unknown */ }
  return {
    ...base,
    available: true,
    installed: true,
    managed,
    version,
    updateAvailable: isUpdateAvailable(version, latestVersion),
  }
}

function cursorDetail(state: HarnessState): string | undefined {
  if (!state.installed)
    return 'Cursor\'s agent harness is not installed.'
  if (state.compatible === false)
    return `Needs Cursor ${state.requiredCursor}, but this is Cursor ${state.ideVersion}.`
  return undefined
}

function cursorOption(state: HarnessState): HarnessOptionState {
  const detail = cursorDetail(state)
  return {
    id: 'cursor',
    ...LABELS.cursor,
    available: state.installed && state.compatible !== false,
    installed: state.installed,
    version: state.version,
    ...(detail ? { detail } : {}),
    updateSupported: state.updateSupported,
    installable: false,
    installing: false,
    channel: state.channel,
    ideVersion: state.ideVersion,
    requiredCursor: state.requiredCursor,
    compatibility: state.compatibility,
    compatible: state.compatible,
    updateAvailable: state.updateAvailable,
    latestVersion: state.latestVersion,
  }
}

function buildOption(mode: HarnessMode, options: CatalogOptions, readVersion: (bin: string) => string | null): HarnessOptionState {
  if (mode === 'cursor')
    return cursorOption(options.cursorState ?? readHarnessState())
  if (mode === 'ccursor') {
    return {
      id: mode,
      ...LABELS.ccursor,
      available: true,
      installed: true,
      version: null,
      updateSupported: false,
      installable: false,
      installing: false,
      updateAvailable: null,
      latestVersion: null,
    }
  }
  return externalOption(mode, options, readVersion)
}

export function getHarnessOption(mode: HarnessMode, options: CatalogOptions = {}): HarnessOptionState {
  return buildOption(mode, options, options.readVersion ?? createVersionReader())
}

/** All harnesses in HARNESS_ORDER. */
export function listHarnessOptions(options: CatalogOptions = {}): HarnessOptionState[] {
  const readVersion = options.readVersion ?? createVersionReader()
  return HARNESS_ORDER.map(mode => buildOption(mode, options, readVersion))
}
