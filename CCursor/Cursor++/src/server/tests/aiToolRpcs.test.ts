import { describe, expect, it } from 'vitest'
import {
  runGenerateImageLocal,
  runGenerateVideoLocal,
  runWebFetchLocal,
  runWebSearchLocal,
  runXSearchLocal,
} from '../services/harness/aiToolRpcs'

/**
 * Route B local tool RPCs (AiService): web search/fetch wired to the local web handlers;
 * xsearch/image/video return structured unsupported errors — never proxied to Cursor.
 */
describe('runWebSearchLocal', () => {
  it('maps SearchRef[] to WebSearchDocument[]', async () => {
    const res = await runWebSearchLocal({ searchTerm: 'cats' } as any, {
      performWebSearch: async term => [{ title: `T ${term}`, url: 'https://x', chunk: 'body' }],
    })
    expect(res.documents).toHaveLength(1)
    expect(res.documents[0]).toMatchObject({ url: 'https://x', title: 'T cats', text: 'body' })
  })
})

describe('runWebFetchLocal', () => {
  it('returns success content on fetch', async () => {
    const res = await runWebFetchLocal({ url: 'https://x' } as any, {
      performWebFetch: async () => ({ url: 'https://x', markdown: '# page' }),
    })
    expect(res.result.case).toBe('success')
    expect((res.result.value as any).content).toBe('# page')
  })

  it('returns a structured error when fetch throws', async () => {
    const res = await runWebFetchLocal({ url: 'https://x' } as any, {
      performWebFetch: async () => {
        throw new Error('boom')
      },
    })
    expect(res.result.case).toBe('error')
    expect((res.result.value as any).error).toContain('boom')
  })
})

describe('unsupported tool RPCs', () => {
  it('runXSearchLocal returns a structured error', () => {
    const res = runXSearchLocal()
    expect(res.result.case).toBe('error')
    expect((res.result.value as any).error.length).toBeGreaterThan(0)
  })

  it('runGenerateImageLocal returns a structured error', () => {
    const res = runGenerateImageLocal()
    expect(res.result.case).toBe('error')
    expect((res.result.value as any).error.length).toBeGreaterThan(0)
  })

  it('runGenerateVideoLocal returns a structured error', () => {
    const res = runGenerateVideoLocal()
    expect(res.result.case).toBe('error')
    expect((res.result.value as any).error.length).toBeGreaterThan(0)
  })
})
