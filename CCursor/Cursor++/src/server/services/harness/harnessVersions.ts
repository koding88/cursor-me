/**
 * Latest published versions of the external agent harnesses, plus version parsing and comparison.
 *
 * Lookups go to the npm registry or GitHub releases. Results are cached in memory so the synchronous
 * harness catalog can read them without waiting on the network; a failed lookup keeps the old value.
 */
import type { HarnessMode } from '../../data/defaults'
import { HARNESS_MODES } from '../../data/defaults'
import { logger } from '../../logger'

export type ExternalHarnessMode = Exclude<HarnessMode, 'cursor' | 'ccursor'>

export const EXTERNAL_HARNESS_MODES = HARNESS_MODES.filter(
  (mode): mode is ExternalHarnessMode => mode !== 'cursor' && mode !== 'ccursor',
)

export interface LatestVersionResult {
  version: string | null
  error?: string
}

export const VERSION_CACHE_TTL_MS = 10 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000

export const HARNESS_NPM_PACKAGES: Record<Exclude<ExternalHarnessMode, 'zcode'>, string> = {
  'claude-code': '@anthropic-ai/claude-code',
  'opencode': '@opencode/cli',
  'codex': '@openai/codex',
  'deepseek': '@deepseek-ai/dsh',
}

export const ZCODE_RELEASES_API = 'https://api.github.com/repos/zai-org/ZCode/releases'
export const GITHUB_API_HEADERS = { 'accept': 'application/vnd.github+json', 'user-agent': 'cursorpp-harness' }

// ── Parsing and comparison ──

const RE_VERSION = /\d+(?:\.\d+)+(?:-[0-9A-Z.-]+)?/i
const RE_NUMERIC = /^\d+$/

/** First version number in a `--version` line: 'codex-cli 0.180.0' → '0.180.0'. */
export function extractVersion(text: string): string | null {
  return RE_VERSION.exec(text)?.[0] ?? null
}

function comparePrerelease(a: string, b: string): number {
  const left = a.split('.')
  const right = b.split('.')
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i]
    const y = right[i]
    if (x === y)
      continue
    // Semver: fewer identifiers sort first, and numeric identifiers sort before text.
    if (x === undefined)
      return -1
    if (y === undefined)
      return 1
    const xNumeric = RE_NUMERIC.test(x)
    const yNumeric = RE_NUMERIC.test(y)
    if (xNumeric && yNumeric) {
      if (Number(x) !== Number(y))
        return Number(x) < Number(y) ? -1 : 1
      continue
    }
    if (xNumeric !== yNumeric)
      return xNumeric ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/** -1, 0 or 1. Each side may carry extra text around the version; without a version on both sides it is 0. */
export function compareVersions(a: string, b: string): number {
  const left = extractVersion(a)
  const right = extractVersion(b)
  if (!left || !right)
    return 0
  const split = (version: string): [number[], string] => {
    const dash = version.indexOf('-')
    const core = dash < 0 ? version : version.slice(0, dash)
    return [core.split('.').map(Number), dash < 0 ? '' : version.slice(dash + 1)]
  }
  const [leftCore, leftPre] = split(left)
  const [rightCore, rightPre] = split(right)
  for (let i = 0; i < Math.max(leftCore.length, rightCore.length); i++) {
    const diff = (leftCore[i] ?? 0) - (rightCore[i] ?? 0)
    if (diff !== 0)
      return diff < 0 ? -1 : 1
  }
  if (!leftPre || !rightPre)
    return leftPre === rightPre ? 0 : leftPre ? -1 : 1
  return comparePrerelease(leftPre, rightPre)
}

/** null when either version is unknown or unreadable. */
export function isUpdateAvailable(installed: string | null, latest: string | null): boolean | null {
  if (!installed || !latest || !extractVersion(installed) || !extractVersion(latest))
    return null
  return compareVersions(latest, installed) > 0
}

// ── Lookup ──

let testVersions: Partial<Record<ExternalHarnessMode, string | null>> | null = null

async function requestLatestVersion(mode: ExternalHarnessMode, fetchImpl: typeof fetch): Promise<LatestVersionResult> {
  try {
    const url = mode === 'zcode'
      ? `${ZCODE_RELEASES_API}/latest`
      : `https://registry.npmjs.org/${HARNESS_NPM_PACKAGES[mode]}/latest`
    const res = await fetchImpl(url, {
      headers: mode === 'zcode' ? GITHUB_API_HEADERS : { accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok)
      return { version: null, error: `HTTP ${res.status}` }
    const json = await res.json() as { version?: unknown, tag_name?: unknown } | null
    const raw = mode === 'zcode' ? json?.tag_name : json?.version
    if (typeof raw !== 'string' || !raw)
      return { version: null, error: 'response has no version' }
    return { version: raw.replace(/^v/, '') }
  }
  catch (e) {
    return { version: null, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Uncached lookup; null on any failure. */
export async function fetchLatestHarnessVersion(mode: ExternalHarnessMode, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (testVersions)
    return testVersions[mode] ?? null
  const { version, error } = await requestLatestVersion(mode, fetchImpl)
  if (error)
    logger.debug({ harnessMode: mode, error }, '[HARNESS] latest version lookup failed')
  return version
}

// ── Cache ──

const cache = new Map<ExternalHarnessMode, { version: string, checkedAt: number }>()

/** Last known latest version, however old. */
export function getCachedLatestVersion(mode: ExternalHarnessMode): string | null {
  return cache.get(mode)?.version ?? null
}

export function getLatestVersionState(
  mode: ExternalHarnessMode,
  now: () => number = Date.now,
): { version: string | null, checkedAt: number | null, stale: boolean } {
  const entry = cache.get(mode)
  if (!entry)
    return { version: null, checkedAt: null, stale: true }
  return { ...entry, stale: now() - entry.checkedAt >= VERSION_CACHE_TTL_MS }
}

/** Looks up missing and stale versions (all of them with `force`) in parallel; never rejects. */
export async function refreshLatestVersions(
  modes: readonly ExternalHarnessMode[] = EXTERNAL_HARNESS_MODES,
  options: { force?: boolean, fetchImpl?: typeof fetch, now?: () => number } = {},
): Promise<Partial<Record<ExternalHarnessMode, string | null>>> {
  const now = options.now ?? Date.now
  await Promise.all(modes.map(async (mode) => {
    if (!options.force && !getLatestVersionState(mode, now).stale)
      return
    const version = await fetchLatestHarnessVersion(mode, options.fetchImpl)
    if (version)
      cache.set(mode, { version, checkedAt: now() })
  }))
  return Object.fromEntries(modes.map(mode => [mode, getCachedLatestVersion(mode)]))
}

/** Pins the latest versions and disables lookups; null restores normal lookups with an empty cache. */
export function setLatestVersionsForTests(map: Partial<Record<ExternalHarnessMode, string | null>> | null): void {
  resetVersionCacheForTests()
  testVersions = map
  for (const mode of EXTERNAL_HARNESS_MODES) {
    const version = map?.[mode]
    if (version)
      cache.set(mode, { version, checkedAt: Date.now() })
  }
}

export function resetVersionCacheForTests(): void {
  cache.clear()
  testVersions = null
}
