/**
 * Harness ↔ Cursor IDE compatibility.
 *
 * A harness generation declares `manifest.engines.cursor`, a range like ">=3.23.0-pre.17".
 * We compare it against the running Cursor IDE version (from app product.json). No external
 * semver dependency: Cursor versions are `major.minor.patch` with an optional `-pre.N` /
 * `-<label>.N` prerelease suffix, so a small precedence-correct comparator is enough.
 */

export type CompatStatus = 'compatible' | 'incompatible' | 'unknown'

export interface HarnessCompat {
  compatible: boolean | null
  status: CompatStatus
}

interface ParsedVersion {
  major: number
  minor: number
  patch: number
  /** Prerelease identifiers (empty = stable release, which outranks any prerelease). */
  pre: Array<string | number>
}

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-.]+))?$/

export function parseCursorVersion(input: string): ParsedVersion | null {
  const m = VERSION_RE.exec(input.trim())
  if (!m)
    return null
  const pre = m[4]
    ? m[4].split('.').map(id => (/^\d+$/.test(id) ? Number(id) : id))
    : []
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre }
}

/** Semver-style precedence: returns >0 if a>b, <0 if a<b, 0 if equal. */
export function compareCursorVersions(a: string, b: string): number {
  const pa = parseCursorVersion(a)
  const pb = parseCursorVersion(b)
  if (!pa || !pb)
    throw new Error(`cannot compare versions: ${a} vs ${b}`)
  if (pa.major !== pb.major)
    return pa.major - pb.major
  if (pa.minor !== pb.minor)
    return pa.minor - pb.minor
  if (pa.patch !== pb.patch)
    return pa.patch - pb.patch
  // A version with no prerelease outranks one that has a prerelease.
  if (pa.pre.length === 0 && pb.pre.length === 0)
    return 0
  if (pa.pre.length === 0)
    return 1
  if (pb.pre.length === 0)
    return -1
  const n = Math.min(pa.pre.length, pb.pre.length)
  for (let i = 0; i < n; i++) {
    const x = pa.pre[i]!
    const y = pb.pre[i]!
    if (x === y)
      continue
    const xNum = typeof x === 'number'
    const yNum = typeof y === 'number'
    if (xNum && yNum)
      return (x as number) - (y as number)
    // Numeric identifiers have lower precedence than non-numeric.
    if (xNum)
      return -1
    if (yNum)
      return 1
    return String(x) < String(y) ? -1 : 1
  }
  return pa.pre.length - pb.pre.length
}

const UNKNOWN: HarnessCompat = { compatible: null, status: 'unknown' }

/**
 * Evaluate whether `ideVersion` satisfies the harness `engines.cursor` range.
 * Only the ">= floor" form (optionally bare, read as ">=") is supported — that is the shape
 * Cursor actually ships. Unparseable input returns 'unknown' rather than guessing.
 */
export function evaluateHarnessCompat(range: string, ideVersion: string): HarnessCompat {
  const trimmed = (range ?? '').trim()
  if (!trimmed || !ideVersion)
    return UNKNOWN
  const floor = trimmed.startsWith('>=') ? trimmed.slice(2).trim() : trimmed
  if (parseCursorVersion(floor) === null || parseCursorVersion(ideVersion) === null)
    return UNKNOWN
  const satisfies = compareCursorVersions(ideVersion, floor) >= 0
  return { compatible: satisfies, status: satisfies ? 'compatible' : 'incompatible' }
}
