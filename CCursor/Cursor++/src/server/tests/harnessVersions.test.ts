import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  compareVersions,
  extractVersion,
  fetchLatestHarnessVersion,
  getCachedLatestVersion,
  getLatestVersionState,
  isUpdateAvailable,
  refreshLatestVersions,
  resetVersionCacheForTests,
  setLatestVersionsForTests,
  VERSION_CACHE_TTL_MS,
} from '../services/harness/harnessVersions'

/** Latest-version lookup, cache and version comparison. No network: every fetch is a fake. */
beforeEach(resetVersionCacheForTests)
afterEach(resetVersionCacheForTests)

function fakeFetch(respond: (url: string) => Response) {
  return vi.fn<typeof fetch>(async input => respond(String(input)))
}

describe('fetchLatestHarnessVersion', () => {
  it.each([
    ['claude-code', 'https://registry.npmjs.org/@anthropic-ai/claude-code/latest'],
    ['opencode', 'https://registry.npmjs.org/@opencode/cli/latest'],
    ['codex', 'https://registry.npmjs.org/@openai/codex/latest'],
    ['deepseek', 'https://registry.npmjs.org/@deepseek-ai/dsh/latest'],
  ] as const)('%s: reads the npm dist-tag', async (mode, url) => {
    const fetchImpl = fakeFetch(() => Response.json({ version: '1.2.3' }))
    expect(await fetchLatestHarnessVersion(mode, fetchImpl)).toBe('1.2.3')
    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([url])
  })

  it('zcode: reads the GitHub release tag without its v', async () => {
    const fetchImpl = fakeFetch(() => Response.json({ tag_name: 'v4.0.0' }))
    expect(await fetchLatestHarnessVersion('zcode', fetchImpl)).toBe('4.0.0')
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.github.com/repos/zai-org/ZCode/releases/latest',
      expect.objectContaining({ headers: { 'accept': 'application/vnd.github+json', 'user-agent': 'cursorpp-harness' } }),
    )
  })

  it.each<[string, () => Response]>([
    ['an HTTP error', () => new Response('nope', { status: 404 })],
    ['a body that is not JSON', () => new Response('<html>')],
    ['a missing version', () => Response.json({})],
    ['a null body', () => Response.json(null)],
    ['a network error', () => {
      throw new TypeError('fetch failed')
    }],
  ])('returns null on %s', async (_name, respond) => {
    expect(await fetchLatestHarnessVersion('codex', fakeFetch(respond))).toBeNull()
    expect(await fetchLatestHarnessVersion('zcode', fakeFetch(respond))).toBeNull()
  })
})

describe('version cache', () => {
  it('fetches once within the TTL, again when stale or forced', async () => {
    let time = 1000
    let version = '1.0.0'
    const fetchImpl = fakeFetch(() => Response.json({ version }))
    const now = () => time
    expect(getLatestVersionState('codex')).toEqual({ version: null, checkedAt: null, stale: true })

    expect(await refreshLatestVersions(['codex'], { fetchImpl, now })).toEqual({ codex: '1.0.0' })
    version = '2.0.0'
    time += VERSION_CACHE_TTL_MS - 1
    expect(await refreshLatestVersions(['codex'], { fetchImpl, now })).toEqual({ codex: '1.0.0' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    time += 1
    expect(getLatestVersionState('codex', now)).toEqual({ version: '1.0.0', checkedAt: 1000, stale: true })
    expect(await refreshLatestVersions(['codex'], { fetchImpl, now })).toEqual({ codex: '2.0.0' })
    version = '3.0.0'
    expect(await refreshLatestVersions(['codex'], { fetchImpl, now, force: true })).toEqual({ codex: '3.0.0' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('refreshes every external harness by default; one failure does not affect the others', async () => {
    const fetchImpl = fakeFetch((url) => {
      if (url.includes('codex'))
        throw new TypeError('fetch failed')
      return Response.json({ version: '1.0.0', tag_name: 'v4.0.0' })
    })
    expect(await refreshLatestVersions(undefined, { fetchImpl })).toEqual({
      'claude-code': '1.0.0',
      'opencode': '1.0.0',
      'codex': null,
      'deepseek': '1.0.0',
      'zcode': '4.0.0',
    })
  })

  it('keeps the old version when a refresh fails', async () => {
    await refreshLatestVersions(['codex'], { fetchImpl: fakeFetch(() => Response.json({ version: '1.0.0' })) })
    const failing = fakeFetch(() => new Response('', { status: 500 }))
    expect(await refreshLatestVersions(['codex'], { fetchImpl: failing, force: true })).toEqual({ codex: '1.0.0' })
    expect(getCachedLatestVersion('codex')).toBe('1.0.0')
  })

  it('pinned test versions replace lookups until reset', async () => {
    const fetchImpl = fakeFetch(() => Response.json({ version: '9.9.9' }))
    setLatestVersionsForTests({ codex: '1.0.0' })
    expect(getCachedLatestVersion('codex')).toBe('1.0.0')
    expect(getLatestVersionState('codex').stale).toBe(false)
    expect(await refreshLatestVersions(['codex', 'zcode'], { fetchImpl, force: true })).toEqual({ codex: '1.0.0', zcode: null })
    expect(fetchImpl).not.toHaveBeenCalled()

    setLatestVersionsForTests(null)
    expect(getCachedLatestVersion('codex')).toBeNull()
    expect(await refreshLatestVersions(['codex'], { fetchImpl })).toEqual({ codex: '9.9.9' })
  })
})

describe('version comparison', () => {
  it.each([
    ['2.1.358 (Claude Code)', '2.1.358'],
    ['opencode v2.7.0', '2.7.0'],
    ['codex-cli 0.180.0', '0.180.0'],
    ['0.4.0-rc.2', '0.4.0-rc.2'],
    ['unknown', null],
  ])('extracts the version from %s', (text, version) => {
    expect(extractVersion(text)).toBe(version)
  })

  it.each([
    ['2.1.358', '2.1.359', -1],
    ['2.1.358 (Claude Code)', '2.1.358', 0],
    ['codex-cli 0.180.0', '0.99.0', 1],
    ['v2.7.0', '2.7', 0],
    ['4.0.0', '4.0.0', 0],
    ['0.4.0-rc.2', '0.4.0', -1],
    ['0.4.0-rc.2', '0.4.0-rc.10', -1],
    ['0.4.0-rc', '0.4.0-rc.1', -1],
    ['0.4.0-1', '0.4.0-alpha', -1],
    ['0.4.0-rc.2', '0.3.9', 1],
  ])('compares %s with %s', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected)
    expect(compareVersions(b, a)).toBe(expected === 0 ? 0 : -expected)
  })

  it('reports an update only when both versions are known', () => {
    expect(isUpdateAvailable('2.1.358 (Claude Code)', '2.1.359')).toBe(true)
    expect(isUpdateAvailable('2.1.359', '2.1.359')).toBe(false)
    expect(isUpdateAvailable('0.4.0', '0.4.0-rc.2')).toBe(false)
    expect(isUpdateAvailable(null, '1.0.0')).toBeNull()
    expect(isUpdateAvailable('1.0.0', null)).toBeNull()
    expect(isUpdateAvailable('dev build', '1.0.0')).toBeNull()
  })
})
