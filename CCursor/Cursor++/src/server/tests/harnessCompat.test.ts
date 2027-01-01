import { describe, expect, it } from 'vitest'
import { compareCursorVersions, evaluateHarnessCompat } from '../services/harness/compat'

/**
 * Harness ↔ Cursor compatibility semver.
 *
 * manifest.engines.cursor is a range like ">=3.23.0-pre.17". It is compared against the running
 * Cursor IDE version (3.36.19 here), prereleases included. A full stable (3.36.19) outranks any
 * prerelease of the same base (3.36.19-pre.1), per semver precedence.
 */
describe('compareCursorVersions', () => {
  it('orders by major.minor.patch', () => {
    expect(compareCursorVersions('3.36.19', '3.23.0')).toBeGreaterThan(0)
    expect(compareCursorVersions('3.23.0', '3.36.19')).toBeLessThan(0)
    expect(compareCursorVersions('3.36.19', '3.36.19')).toBe(0)
  })

  it('treats a prerelease as lower than its stable release', () => {
    expect(compareCursorVersions('3.23.0', '3.23.0-pre.17')).toBeGreaterThan(0)
    expect(compareCursorVersions('3.23.0-pre.17', '3.23.0')).toBeLessThan(0)
  })

  it('orders two prereleases of the same base numerically', () => {
    expect(compareCursorVersions('3.23.0-pre.17', '3.23.0-pre.2')).toBeGreaterThan(0)
    expect(compareCursorVersions('3.23.0-pre.2', '3.23.0-pre.17')).toBeLessThan(0)
  })
})

describe('evaluateHarnessCompat', () => {
  it('reports compatible when the IDE satisfies >= range (stable above prerelease floor)', () => {
    const r = evaluateHarnessCompat('>=3.23.0-pre.17', '3.36.19')
    expect(r.compatible).toBe(true)
    expect(r.status).toBe('compatible')
  })

  it('reports incompatible when the IDE is below the floor', () => {
    const r = evaluateHarnessCompat('>=3.40.0', '3.36.19')
    expect(r.compatible).toBe(false)
    expect(r.status).toBe('incompatible')
  })

  it('accepts a bare version as an implicit >= floor', () => {
    expect(evaluateHarnessCompat('3.23.0', '3.36.19').compatible).toBe(true)
    expect(evaluateHarnessCompat('3.40.0', '3.36.19').compatible).toBe(false)
  })

  it('returns unknown when the range or IDE version cannot be parsed', () => {
    expect(evaluateHarnessCompat('', '3.36.19')).toEqual({ compatible: null, status: 'unknown' })
    expect(evaluateHarnessCompat('>=3.23.0', '')).toEqual({ compatible: null, status: 'unknown' })
    expect(evaluateHarnessCompat('not-a-range', '3.36.19')).toEqual({ compatible: null, status: 'unknown' })
  })
})
