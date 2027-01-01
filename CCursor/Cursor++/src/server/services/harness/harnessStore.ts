/**
 * Cursor agent-harness runtime state + CDN update.
 *
 * Runtime layout (macOS): ~/Library/Application Support/Cursor/agent-harness/
 *   current                        → generation hash currently served
 *   channel                        → e.g. "stable"
 *   versions/<generation>/manifest.json  → { generation, engines:{cursor}, files:{name:{bytes,sha256}} }
 *
 * CDN: <origin>/channels/<channel>/latest.json → { generation, label, publishedAt, sequence }
 *      <origin>/generations/<generation>/<file>
 *
 * Paths, origin and fetch are injectable so tests never touch the real filesystem or CDN.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { logger } from '../../logger'
import { evaluateHarnessCompat } from './compat'

const CDN_ORIGIN = 'https://downloads.cursor.com/agent-host-harness'

export interface HarnessState {
  available: boolean
  installed: boolean
  version: string | null
  generation: string | null
  channel: string | null
  ideVersion: string | null
  requiredCursor: string | null
  compatible: boolean | null
  compatibility: 'compatible' | 'incompatible' | 'unknown'
  updateAvailable: boolean | null
  latestVersion: string | null
  updateSupported: boolean
  error?: string
}

export interface HarnessStoreOptions {
  root?: string
  ideVersion?: string
}

/** Default macOS runtime root. */
export function defaultHarnessRoot(): string {
  return join(homedir(), 'Library', 'Application Support', 'Cursor', 'agent-harness')
}

/** Read the Cursor IDE version from app product.json; '' when unavailable. */
export function readIdeVersion(execPath: string = process.execPath): string {
  const candidates: string[] = []
  if (process.env.CURSOR_APP_ROOT)
    candidates.push(process.env.CURSOR_APP_ROOT)
  try {
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    if (typeof resourcesPath === 'string' && resourcesPath)
      candidates.push(join(resourcesPath, 'app'))
  }
  catch { /* noop */ }
  // Extension hosts normally run without CURSOR_APP_ROOT: walk up from the helper binary to
  // find the enclosing Cursor app's Resources/app/product.json (macOS, Windows and Linux layouts).
  let dir = dirname(execPath)
  for (let i = 0; i < 12; i++) {
    candidates.push(join(dir, 'Contents', 'Resources', 'app'), join(dir, 'resources', 'app'), dir)
    const parent = dirname(dir)
    if (parent === dir)
      break
    dir = parent
  }
  for (const appRoot of candidates) {
    try {
      const product = JSON.parse(readFileSync(join(appRoot, 'product.json'), 'utf8')) as { version?: string }
      if (typeof product.version === 'string' && product.version)
        return product.version
    }
    catch { /* try next candidate */ }
  }
  return ''
}

interface HarnessManifest {
  generation?: string
  mainVersion?: string
  label?: string
  engines?: { cursor?: string }
  files?: Record<string, { bytes: number, sha256: string }>
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim()
  }
  catch {
    return null
  }
}

function readManifest(root: string, generation: string): HarnessManifest | null {
  try {
    return JSON.parse(readFileSync(join(root, 'versions', generation, 'manifest.json'), 'utf8')) as HarnessManifest
  }
  catch {
    return null
  }
}

function emptyState(ideVersion: string, error?: string): HarnessState {
  return {
    available: false,
    installed: false,
    version: null,
    generation: null,
    channel: null,
    ideVersion: ideVersion || null,
    requiredCursor: null,
    compatible: null,
    compatibility: 'unknown',
    updateAvailable: null,
    latestVersion: null,
    updateSupported: true,
    ...(error ? { error } : {}),
  }
}

export function readHarnessState(opts: HarnessStoreOptions = {}): HarnessState {
  const root = opts.root ?? defaultHarnessRoot()
  const ideVersion = opts.ideVersion ?? readIdeVersion()
  if (!existsSync(root))
    return emptyState(ideVersion)

  const generation = readText(join(root, 'current'))
  const channel = readText(join(root, 'channel'))
  if (!generation)
    return emptyState(ideVersion)

  const manifest = readManifest(root, generation)
  const requiredCursor = manifest?.engines?.cursor ?? null
  const compat = requiredCursor ? evaluateHarnessCompat(requiredCursor, ideVersion) : { compatible: null as boolean | null, status: 'unknown' as const }

  return {
    available: true,
    installed: true,
    version: manifest?.mainVersion ?? generation,
    generation,
    channel,
    ideVersion: ideVersion || null,
    requiredCursor,
    compatible: compat.compatible,
    compatibility: compat.status,
    updateAvailable: null,
    latestVersion: null,
    updateSupported: true,
  }
}

type FetchLike = (url: string) => Promise<{ ok: boolean, status: number, text: () => Promise<string>, arrayBuffer: () => Promise<ArrayBuffer> }>

export interface HarnessUpdateOptions extends HarnessStoreOptions {
  origin?: string
  fetch?: FetchLike
  channel?: string
}

export interface HarnessUpdateResult {
  ok: boolean
  updated: boolean
  fromVersion: string | null
  toVersion: string | null
  version: string | null
  restartRequired: boolean
  message?: string
  state: HarnessState
}

const TIMEOUT_MS = 30_000

function withResult(base: Partial<HarnessUpdateResult>, state: HarnessState): HarnessUpdateResult {
  const version = state.version ?? state.generation
  return {
    ok: false,
    updated: false,
    fromVersion: version,
    toVersion: null,
    version,
    restartRequired: false,
    ...base,
    state,
  }
}

export async function updateHarness(opts: HarnessUpdateOptions = {}): Promise<HarnessUpdateResult> {
  const root = opts.root ?? defaultHarnessRoot()
  const ideVersion = opts.ideVersion ?? readIdeVersion()
  const origin = opts.origin ?? CDN_ORIGIN
  const doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike)
  const before = readHarnessState({ root, ideVersion })
  const channel = opts.channel ?? before.channel ?? 'stable'

  const fetchText = async (url: string): Promise<string> => {
    const res = await doFetch(url)
    if (!res.ok)
      throw new Error(`HTTP ${res.status} for ${url}`)
    return res.text()
  }

  try {
    const latest = JSON.parse(await fetchText(`${origin}/channels/${channel}/latest.json`)) as { generation?: string }
    const toGeneration = latest.generation
    if (!toGeneration)
      return withResult({ message: 'latest.json missing generation' }, before)

    if (toGeneration === before.generation)
      return withResult({ ok: true, updated: false, message: 'already on the latest generation' }, before)

    const manifest = JSON.parse(await fetchText(`${origin}/generations/${toGeneration}/manifest.json`)) as HarnessManifest
    if (manifest.generation && manifest.generation !== toGeneration)
      return withResult({ message: 'manifest generation mismatch' }, before)
    const files = manifest.files ?? {}
    if (Object.keys(files).length === 0)
      return withResult({ message: 'manifest has no files' }, before)

    // Download + verify every file into a staging dir before swapping current.
    const genDir = join(root, 'versions', toGeneration)
    const staging = `${genDir}.incoming-${process.pid}-${Date.now()}`
    mkdirSync(staging, { recursive: true })
    try {
      for (const [name, meta] of Object.entries(files)) {
        const res = await doFetch(`${origin}/generations/${toGeneration}/${name}`)
        if (!res.ok)
          throw new Error(`HTTP ${res.status} for file ${name}`)
        const buf = Buffer.from(await res.arrayBuffer())
        const sha256 = createHash('sha256').update(buf).digest('hex')
        if (sha256 !== meta.sha256)
          throw new Error(`sha256 mismatch for ${name}`)
        writeFileSync(join(staging, name), buf)
      }
      writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest))
      // Atomic-ish swap: move staging into place, then flip the current pointer last.
      if (existsSync(genDir))
        renameSync(genDir, `${genDir}.old-${Date.now()}`)
      renameSync(staging, genDir)
      const tmpCurrent = join(root, `current.tmp-${process.pid}-${Date.now()}`)
      writeFileSync(tmpCurrent, toGeneration)
      renameSync(tmpCurrent, join(root, 'current'))
    }
    catch (e) {
      // Leave `current` untouched on any failure.
      try {
        rmSync(staging, { recursive: true, force: true })
      }
      catch { /* noop */ }
      throw e
    }

    const after = readHarnessState({ root, ideVersion })
    const fromVersion = before.version ?? before.generation
    const toVersion = after.version ?? toGeneration
    logger.info({ from: fromVersion, to: toVersion }, '[HARNESS] updated generation')
    return withResult({
      ok: true,
      updated: true,
      fromVersion,
      toVersion,
      version: toVersion,
      restartRequired: true,
      message: `Updated harness ${fromVersion ?? '(none)'} → ${toVersion}`,
    }, after)
  }
  catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    logger.warn({ error: message }, '[HARNESS] update failed')
    const state = readHarnessState({ root, ideVersion })
    return withResult({ ok: false, updated: false, message }, state)
  }
}

export { TIMEOUT_MS }
