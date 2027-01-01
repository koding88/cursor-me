/**
 * Route B server-side tool RPCs (AiService), local implementations.
 *
 * Why not proxy to Cursor: a live test (docs §2.7, 31/12/2026) showed RunWebSearch / RunWebFetch /
 * RunXSearch / RunGenerateImage / RunGenerateVideo all return HTTP 403 permission_denied for a
 * token + default model (they require local-agent-loop / callSignature / turnToken context the
 * BYOK server cannot mint). So Route B serves them locally:
 *   - web search / fetch: the existing handlers/agent/web.ts implementation.
 *   - xsearch / image / video: a structured unsupported error (never a proxy).
 *
 * Web functions are injectable so the mapping is unit-testable without network.
 */
import type {
  RunGenerateImageResponse,
  RunGenerateVideoResponse,
  RunWebFetchRequest,
  RunWebFetchResponse,
  RunWebSearchRequest,
  RunWebSearchResponse,
  RunXSearchResponse,
} from '../../gen/aiserver_v1_pb'
import { create } from '@bufbuild/protobuf'
import {
  RunGenerateImageResponseSchema,
  RunGenerateVideoResponseSchema,
  RunWebFetchResponseSchema,
  RunWebSearchResponseSchema,
  RunXSearchResponseSchema,
} from '../../gen/aiserver_v1_pb'
import { performWebFetch, performWebSearch } from '../../handlers/agent/web'
import { logger } from '../../logger'

interface SearchRefLike { title: string, url: string, chunk: string }

export interface WebDeps {
  performWebSearch?: (term: string) => Promise<SearchRefLike[]>
  performWebFetch?: (url: string) => Promise<{ url: string, markdown: string }>
}

export async function runWebSearchLocal(req: RunWebSearchRequest, deps: WebDeps = {}): Promise<RunWebSearchResponse> {
  const search = deps.performWebSearch ?? performWebSearch
  const refs = await search(req.searchTerm)
  logger.info({ term: req.searchTerm, results: refs.length }, '[SVC] RunWebSearch (local)')
  return create(RunWebSearchResponseSchema, {
    documents: refs.map(r => ({ url: r.url, title: r.title, text: r.chunk })),
  })
}

export async function runWebFetchLocal(req: RunWebFetchRequest, deps: WebDeps = {}): Promise<RunWebFetchResponse> {
  const fetchFn = deps.performWebFetch ?? performWebFetch
  try {
    const { markdown } = await fetchFn(req.url)
    return create(RunWebFetchResponseSchema, { result: { case: 'success', value: { content: markdown } } })
  }
  catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const isTimeout = /timeout|timed out|aborted/i.test(message)
    logger.warn({ url: req.url, error: message }, '[SVC] RunWebFetch (local) failed')
    return create(RunWebFetchResponseSchema, { result: { case: 'error', value: { error: message, isTimeout } } })
  }
}

const UNSUPPORTED = 'Not supported in BYOK (Route B): this tool requires Cursor server-side infrastructure. Use a different approach.'

export function runXSearchLocal(): RunXSearchResponse {
  return create(RunXSearchResponseSchema, { result: { case: 'error', value: { error: UNSUPPORTED } } })
}

export function runGenerateImageLocal(): RunGenerateImageResponse {
  return create(RunGenerateImageResponseSchema, {
    result: { case: 'error', value: { error: UNSUPPORTED, modelRestricted: false, contentSafetyBlocked: false } },
  })
}

export function runGenerateVideoLocal(): RunGenerateVideoResponse {
  return create(RunGenerateVideoResponseSchema, {
    result: { case: 'error', value: { error: UNSUPPORTED, modelRestricted: false, contentSafetyBlocked: false } },
  })
}
