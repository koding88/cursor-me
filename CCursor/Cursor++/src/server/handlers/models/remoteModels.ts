/**
 * Remote model discovery + live capability metadata.
 *
 * fetchRemoteModels keeps the existing provider-specific list endpoints (Anthropic /v1/models,
 * Gemini /v1beta/models, OpenAI-compatible /models) and additionally extracts whatever capability
 * metadata the provider exposes, then merges it with the models.dev catalog snapshot in
 * capabilityResolver.
 */
import { createHash } from 'node:crypto'
import type { ModelCapabilities, ResolvedCapabilities } from '../../config/capabilityResolver'
import {
  parseGeminiMetadata,
  parseGenericModelMetadata,
  parseLiteLLMModel,
  parseOllamaShow,
  resolveModelCapabilities,
} from '../../config/capabilityResolver'

export interface ProviderConnectionInput {
  id?: string
  name?: string
  type: string
  baseUrl: string
  auth?: { kind?: string, value?: string }
  headers?: Record<string, string>
}

export interface RemoteModelInfo extends ResolvedCapabilities {
  id: string
  created: number
  ownedBy: string
  displayName: string
}

const RE_TIMEOUT_MS = 10_000
const OLLAMA_SHOW_CACHE_TTL_MS = 10 * 60 * 1000
const ollamaShowCache = new Map<string, { at: number, value: any }>()

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function buildHeaders(p: ProviderConnectionInput, jsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {}
  if (jsonBody)
    headers['Content-Type'] = 'application/json'
  if (p.type === 'gemini') {
    if (p.auth?.value) {
      headers['x-goog-api-key'] = p.auth.value
      headers['x-goog-api-client'] = 'google-genai-sdk/2.7.0'
    }
  }
  else if (p.auth?.value) {
    headers.Authorization = `Bearer ${p.auth.value}`
    if (p.type === 'anthropic') {
      headers['x-api-key'] = p.auth.value
      headers['anthropic-version'] = '2023-06-01'
    }
  }
  if (p.headers && typeof p.headers === 'object') {
    for (const [k, v] of Object.entries(p.headers)) {
      if (typeof v === 'string')
        headers[k] = v
    }
  }
  return headers
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = RE_TIMEOUT_MS): Promise<{ ok: boolean, status: number, statusText: string, text: string, json?: any }> {
  const resp = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  const text = await resp.text().catch(() => '')
  let json: any
  try {
    json = text ? JSON.parse(text) : undefined
  }
  catch {
    json = undefined
  }
  return { ok: resp.ok, status: resp.status, statusText: resp.statusText, text, json }
}

function isOfficialHost(host: string): boolean {
  const h = host.toLowerCase()
  return h.endsWith('openai.com') || h.endsWith('anthropic.com') || h.endsWith('googleapis.com')
    || h === 'openrouter.ai' || h.endsWith('.openrouter.ai')
}

export function isOllamaBase(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl)
    const host = u.hostname.toLowerCase()
    if (host === 'ollama.com' || host.endsWith('.ollama.com'))
      return true
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      if (u.port === '11434')
        return true
      // Ollama is frequently exposed at /api on a custom port; the native probes below
      // safely fail with 404 on non-Ollama servers.
      return u.pathname.startsWith('/api') || /ollama/i.test(baseUrl)
    }
    return host.includes('ollama')
  }
  catch {
    return false
  }
}

function ollamaNativeRoot(baseUrl: string): string {
  const base = trimSlash(baseUrl)
  return base.replace(/\/v1$/, '')
}

function cacheKeyFor(...parts: string[]): string {
  return createHash('sha1').update(parts.join('|')).digest('hex')
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return out
}

async function getOllamaShow(p: ProviderConnectionInput, modelId: string): Promise<any | undefined> {
  const root = ollamaNativeRoot(p.baseUrl)
  const key = cacheKeyFor(root, p.auth?.value || '', modelId)
  const cached = ollamaShowCache.get(key)
  if (cached && Date.now() - cached.at < OLLAMA_SHOW_CACHE_TTL_MS)
    return cached.value
  try {
    const res = await fetchJson(`${root}/api/show`, {
      method: 'POST',
      headers: buildHeaders(p, true),
      body: JSON.stringify({ model: modelId }),
    }, 8_000)
    if (!res.ok || !res.json)
      return undefined
    ollamaShowCache.set(key, { at: Date.now(), value: res.json })
    return res.json
  }
  catch {
    return undefined
  }
}

async function fetchLiteLLMInfo(p: ProviderConnectionInput): Promise<Map<string, ModelCapabilities>> {
  const out = new Map<string, ModelCapabilities>()
  try {
    const u = new URL(p.baseUrl)
    if (isOfficialHost(u.hostname))
      return out
  }
  catch {
    return out
  }
  const base = trimSlash(p.baseUrl)
  const origin = new URL(base).origin
  const urls = [...new Set([`${origin}/model/info`, `${base}/model/info`])]
  for (const url of urls) {
    try {
      const res = await fetchJson(url, { headers: buildHeaders(p) }, 6_000)
      if (!res.ok || !res.json || !Array.isArray(res.json.data))
        continue
      for (const item of res.json.data) {
        if (!item || typeof item !== 'object')
          continue
        const name = typeof item.model_name === 'string'
          ? item.model_name
          : typeof item.model === 'string' ? item.model : undefined
        if (!name)
          continue
        const caps = parseLiteLLMModel(item)
        if (Object.keys(caps).length > 0)
          out.set(name, caps)
      }
      if (out.size > 0)
        return out
    }
    catch {
      // Not a LiteLLM server — continue with empty map.
    }
  }
  return out
}

interface RawModel {
  id: string
  created: number
  ownedBy: string
  displayName: string
  providerCaps: ModelCapabilities
}

export async function fetchRemoteModels(p: ProviderConnectionInput): Promise<RemoteModelInfo[]> {
  const base = trimSlash(p.baseUrl || '')
  if (!base)
    throw new Error('Base URL not set')
  if (!p.auth?.value)
    throw new Error('Auth value not set')

  const headers = buildHeaders(p)
  const rawModels: RawModel[] = []

  if (p.type === 'gemini') {
    let pageToken: string | undefined
    for (let page = 0; page < 5; page++) {
      const url = `${base}/v1beta/models${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ''}`
      const res = await fetchJson(url, { headers })
      if (!res.ok)
        throw new Error(`${res.status} ${res.statusText}: ${res.text.slice(0, 200)}`)
      const list = Array.isArray(res.json?.models) ? res.json.models : []
      for (const m of list) {
        const id = m?.id || m?.name || m?.model || ''
        if (!id)
          continue
        const caps = parseGeminiMetadata(m)
        rawModels.push({
          id,
          created: 0,
          ownedBy: '',
          displayName: typeof m?.displayName === 'string' && m.displayName ? m.displayName : '',
          providerCaps: caps,
        })
      }
      pageToken = typeof res.json?.nextPageToken === 'string' && res.json.nextPageToken ? res.json.nextPageToken : undefined
      if (!pageToken)
        break
    }
  }
  else {
    const url = p.type === 'anthropic' ? `${base}/v1/models` : `${base}/models`
    const res = await fetchJson(url, { headers })
    if (!res.ok)
      throw new Error(`${res.status} ${res.statusText}: ${res.text.slice(0, 200)}`)
    const raw = Array.isArray(res.json?.data)
      ? res.json.data
      : Array.isArray(res.json?.models) ? res.json.models : []
    for (const m of raw) {
      const id = m?.id || m?.name || m?.model || ''
      if (!id)
        continue
      const caps = p.type === 'anthropic'
        ? parseGenericModelMetadata({ display_name: m?.display_name ?? m?.displayName })
        : parseGenericModelMetadata(m)
      rawModels.push({
        id,
        created: typeof m?.created === 'number' ? m.created : 0,
        ownedBy: typeof m?.owned_by === 'string' ? m.owned_by : '',
        displayName: typeof m?.display_name === 'string'
          ? m.display_name
          : typeof m?.displayName === 'string' ? m.displayName : '',
        providerCaps: caps,
      })
    }
  }

  // Enrich with native provider metadata when available.
  if (isOllamaBase(base)) {
    const limit = 80
    const targets = rawModels.slice(0, limit)
    await mapLimit(targets, 4, async (rm) => {
      const show = await getOllamaShow(p, rm.id)
      if (!show)
        return
      const caps = parseOllamaShow(show)
      if (Object.keys(caps).length > 0)
        rm.providerCaps = { ...rm.providerCaps, ...caps }
    })
  }
  else if (p.type !== 'gemini' && p.type !== 'anthropic') {
    const missingContext = rawModels.some(rm => rm.providerCaps.contextLimit === undefined)
    if (missingContext) {
      const litellm = await fetchLiteLLMInfo(p)
      if (litellm.size > 0) {
        for (const rm of rawModels) {
          const caps = litellm.get(rm.id)
          if (caps)
            rm.providerCaps = { ...rm.providerCaps, ...caps }
        }
      }
    }
  }

  const models: RemoteModelInfo[] = rawModels.map((rm) => {
    const resolved = resolveModelCapabilities({
      providerType: p.type,
      providerName: p.name,
      baseUrl: p.baseUrl,
      modelId: rm.id,
      providerCapabilities: rm.providerCaps,
    })
    return {
      ...resolved,
      id: rm.id,
      created: rm.created,
      ownedBy: rm.ownedBy,
      displayName: resolved.displayName || rm.displayName || '',
    }
  })
  models.sort((a, b) => (b.created || 0) - (a.created || 0))
  return models
}

export async function detectModelCapabilities(input: {
  provider: ProviderConnectionInput
  modelId: string
}): Promise<ResolvedCapabilities> {
  const { provider, modelId } = input
  let providerCaps: ModelCapabilities | null = null
  let providerName = provider.name
  let baseUrl = provider.baseUrl

  if (isOllamaBase(provider.baseUrl)) {
    const show = await getOllamaShow(provider, modelId)
    if (show)
      providerCaps = parseOllamaShow(show)
  }
  else if (provider.baseUrl && provider.auth?.value) {
    try {
      const models = await fetchRemoteModels(provider)
      const exact = models.find(m => m.id === modelId)
      const normalized = models.find(m => m.id.toLowerCase() === modelId.toLowerCase())
      const hit = exact || normalized
      if (hit) {
        // Already merged by fetchRemoteModels; strip list-only fields.
        const { id: _id, created: _created, ownedBy: _ownedBy, ...caps } = hit
        return caps
      }
    }
    catch {
      // Network/list failure — fall back to catalog.
    }
  }

  return resolveModelCapabilities({
    providerType: provider.type,
    providerName,
    baseUrl,
    modelId,
    providerCapabilities: providerCaps,
  })
}
