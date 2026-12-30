import type { CatalogEntry } from './catalogStore'
/**
 * Model capability resolver — auto-detect context/output/vision/tools/thinking + reasoning levels.
 *
 * Priority:
 *   1. Live provider metadata (OpenRouter/OpenAI-compatible extra fields, Gemini models.list,
 *      LiteLLM /model/info, Ollama /api/show)
 *   2. models.dev catalog snapshot (exact id, provider-preferred, then conservative fuzzy match)
 *   3. none — the UI leaves fields for manual input instead of inventing numbers
 *
 * The resolver never rewrites apiModel / display name: provider prefix + tag are kept intact.
 */
import Fuse from 'fuse.js'
import { getAllCatalogEntries } from './catalogStore'

export const REASONING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export interface CatalogMatch {
  providerKey: string
  id: string
  name: string
  score?: number
}

export interface ModelCapabilities {
  contextLimit?: number
  maxOutputTokens?: number
  supportsAgent?: boolean
  supportsImages?: boolean
  thinking?: boolean
  reasoningLevels?: string[]
  reasoningToggle?: boolean
  reasoningBudget?: { min?: number, max?: number }
  displayName?: string
  family?: string
}

export interface ResolvedCapabilities extends ModelCapabilities {
  source?: string
  sources: string[]
  catalogMatch?: CatalogMatch
}

export interface ResolveInput {
  providerType?: string
  providerName?: string
  baseUrl?: string
  modelId: string
  providerCapabilities?: ModelCapabilities | null
}

function positiveNumber(...values: unknown[]): number | undefined {
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0)
      return Math.round(v)
  }
  return undefined
}

function normalizeLevels(values: unknown): string[] | undefined {
  if (!Array.isArray(values))
    return undefined
  const out: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string')
      continue
    const v = raw.trim().toLowerCase()
    if ((REASONING_LEVELS as readonly string[]).includes(v) && !out.includes(v))
      out.push(v)
  }
  if (out.length === 0)
    return undefined
  out.sort((a, b) => (REASONING_LEVELS as readonly string[]).indexOf(a) - (REASONING_LEVELS as readonly string[]).indexOf(b))
  return out
}

function parseBudget(value: unknown): { min?: number, max?: number } | undefined {
  if (!value || typeof value !== 'object')
    return undefined
  const v = value as Record<string, unknown>
  const min = positiveNumber(v.min)
  const max = positiveNumber(v.max)
  if (min === undefined && max === undefined)
    return undefined
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) }
}

function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined)
      out[k] = v
  }
  return out as T
}

// ── Model id normalization + catalog lookup ──

/**
 * Normalize a model id for catalog matching only. The caller's apiModel is never modified.
 * Strips provider prefix, `:tag`, `@default`, `[1m]`, date suffixes and punctuation differences.
 */
export function normalizeModelId(id: string): string {
  let s = String(id || '').trim().toLowerCase()
  s = s.replace(/^~/, '')
  s = s.replace(/^models\//, '')
  s = s.replace(/\[[^\]]*\]$/, '')
  s = s.replace(/@[\w.-]+$/, '')
  s = s.replace(/:\w[\w.-]*$/, '')
  s = s.replace(/[-_.](\d{4}-\d{2}-\d{2})$/, '')
  s = s.replace(/[-_.](\d{8})$/, '')
  // Provider prefix (vendor/name) is not part of model identity for catalog lookup.
  s = s.replace(/^.*\//, '')
  // keep -latest because catalogs use it; don't strip it here.
  s = s.replace(/[._/]/g, '-')
  s = s.replace(/[^a-z0-9-]+/g, '-')
  s = s.replace(/-+/g, '-').replace(/^-|-$/g, '')
  return s
}

function modelBasename(id: string): string {
  const trimmed = String(id || '').trim()
  const slash = trimmed.lastIndexOf('/')
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed
}

const VARIANT_WORDS = new Set([
  'mini',
  'nano',
  'micro',
  'pro',
  'flash',
  'lite',
  'opus',
  'sonnet',
  'haiku',
  'fable',
  'mythos',
  'max',
  'code',
  'vision',
  'thinking',
  'turbo',
  'fast',
  'air',
  'plus',
  'chat',
  'reasoner',
  'coder',
  'instruct',
])

function variantWords(normalized: string): string[] {
  return normalized.split('-').filter(t => VARIANT_WORDS.has(t)).sort()
}

function sameVariants(a: string, b: string): boolean {
  const va = variantWords(a).join(',')
  const vb = variantWords(b).join(',')
  return va === vb
}

function providerHints(input: ResolveInput): string[] {
  const hints = new Set<string>()
  const type = (input.providerType || '').toLowerCase()
  if (type === 'anthropic')
    hints.add('anthropic')
  if (type === 'openai-chat' || type === 'openai-responses')
    hints.add('openai')
  if (type === 'gemini')
    hints.add('google')

  const base = (input.baseUrl || '').toLowerCase()
  if (base.includes('openrouter.ai'))
    hints.add('openrouter')
  if (base.includes('deepseek.com'))
    hints.add('deepseek')
  if (base.includes('ollama.com'))
    hints.add('ollama-cloud')
  if (base.includes('z.ai') || base.includes('bigmodel.cn')) {
    hints.add('zai-coding-plan')
    hints.add('zhipuai')
  }
  if (base.includes('moonshot'))
    hints.add('moonshotai')
  if (base.includes('anthropic.com'))
    hints.add('anthropic')
  if (base.includes('openai.com'))
    hints.add('openai')
  if (base.includes('googleapis.com'))
    hints.add('google')
  if (base.includes('x.ai'))
    hints.add('xai')
  if (base.includes('groq.com'))
    hints.add('groq')
  if (base.includes('cerebras.ai'))
    hints.add('cerebras')
  if (base.includes('mistral.ai'))
    hints.add('mistral')
  if (base.includes('alibaba') || base.includes('dashscope'))
    hints.add('alibaba')
  if (base.includes('siliconflow'))
    hints.add('siliconflow')
  if (base.includes('fireworks'))
    hints.add('fireworks-ai')
  if (base.includes('together'))
    hints.add('togetherai')
  if (base.includes('nvidia'))
    hints.add('nvidia')

  const name = (input.providerName || '').toLowerCase()
  if (name) {
    for (const hint of [
      'anthropic',
      'openai',
      'google',
      'openrouter',
      'deepseek',
      'ollama',
      'zai',
      'moonshot',
      'xai',
      'groq',
      'cerebras',
      'mistral',
      'alibaba',
      'siliconflow',
      'fireworks',
      'together',
      'nvidia',
    ]) {
      if (name.includes(hint))
        hints.add(hint)
    }
  }
  return [...hints]
}

interface IndexedCatalogEntry {
  entry: CatalogEntry
  normalizedId: string
  normalizedBase: string
  providerKey: string
  providerName: string
}

let indexEntriesRef: CatalogEntry[] | null = null
let indexByNormalized = new Map<string, IndexedCatalogEntry[]>()
let indexFuse: Fuse<IndexedCatalogEntry> | null = null

function catalogIndex(): { byNormalized: Map<string, IndexedCatalogEntry[]>, fuse: Fuse<IndexedCatalogEntry> } {
  const entries = getAllCatalogEntries()
  if (indexEntriesRef === entries && indexFuse) {
    return { byNormalized: indexByNormalized, fuse: indexFuse }
  }
  indexEntriesRef = entries
  indexByNormalized = new Map()
  const indexed: IndexedCatalogEntry[] = []
  for (const entry of entries) {
    const normalizedId = normalizeModelId(entry.id)
    const normalizedBase = normalizeModelId(modelBasename(entry.id))
    const item: IndexedCatalogEntry = {
      entry,
      normalizedId,
      normalizedBase,
      providerKey: entry.providerKey.toLowerCase(),
      providerName: entry.providerName.toLowerCase(),
    }
    indexed.push(item)
    for (const key of new Set([normalizedId, normalizedBase])) {
      if (!key)
        continue
      const list = indexByNormalized.get(key)
      if (list)
        list.push(item)
      else
        indexByNormalized.set(key, [item])
    }
  }
  indexFuse = new Fuse(indexed, {
    keys: [
      { name: 'normalizedId', weight: 2 },
      { name: 'normalizedBase', weight: 1 },
    ],
    threshold: 0.35,
    ignoreLocation: true,
    includeScore: true,
    minMatchCharLength: 3,
  })
  return { byNormalized: indexByNormalized, fuse: indexFuse }
}

function scoreEntry(item: IndexedCatalogEntry, hints: string[]): number {
  if (hints.length === 0)
    return 0
  for (const hint of hints) {
    if (item.providerKey === hint || item.providerKey.startsWith(`${hint}-`))
      return 2
    if (item.providerName.includes(hint) || hint.includes(item.providerKey))
      return 1
  }
  return 0
}

/**
 * Fuzzy catalog matches must agree on the numeric version: glm-5.4 cannot borrow glm-5.2.
 * A one-segment shorthand (deepseek-v4 vs deepseek-v4-1) is allowed when the major matches.
 */
function versionCompatible(query: string, target: string): boolean {
  const a = query.split('-').filter(part => /^\d+$/.test(part))
  const b = target.split('-').filter(part => /^\d+$/.test(part))
  if (a.length === b.length)
    return a.every((part, i) => part === b[i])
  if (a.length === 0 || b.length === 0)
    return true
  return a[0] === b[0]
}

function pickBest(items: IndexedCatalogEntry[], hints: string[], rawBase?: string): IndexedCatalogEntry | undefined {
  if (items.length === 0)
    return undefined
  const wanted = rawBase?.toLowerCase()
  return [...items].sort((a, b) => {
    const exactA = wanted && modelBasename(a.entry.id).toLowerCase() === wanted ? 1 : 0
    const exactB = wanted && modelBasename(b.entry.id).toLowerCase() === wanted ? 1 : 0
    if (exactA !== exactB)
      return exactB - exactA
    return scoreEntry(b, hints) - scoreEntry(a, hints)
  })[0]
}

export function findCatalogEntry(modelId: string, hints: string[]): { entry: CatalogEntry, score?: number } | undefined {
  const { byNormalized, fuse } = catalogIndex()
  const basename = modelBasename(modelId)
  const fullNorm = normalizeModelId(modelId)
  const baseNorm = normalizeModelId(basename)
  if (!fullNorm && !baseNorm)
    return undefined

  const exact: IndexedCatalogEntry[] = []
  for (const key of new Set([fullNorm, baseNorm])) {
    for (const item of byNormalized.get(key) ?? [])
      exact.push(item)
  }
  if (exact.length > 0)
    return { entry: pickBest(exact, hints, basename)!.entry }

  // Conservative fuzzy match: same variant tokens (mini/pro/flash/...) and same numeric version
  // (glm-5.4 must not borrow glm-5.2 metadata), decent score.
  const query = baseNorm || fullNorm
  let best: { item: IndexedCatalogEntry, score: number, hintScore: number } | undefined
  for (const r of fuse.search(query, { limit: 20 })) {
    const item = r.item
    const score = r.score ?? 1
    if (score > 0.24)
      continue
    const target = item.normalizedBase || item.normalizedId
    if (!sameVariants(query, target))
      continue
    if (!versionCompatible(query, target))
      continue
    const hintScore = scoreEntry(item, hints)
    const candidate = { item, score, hintScore }
    if (!best
      || candidate.hintScore > best.hintScore
      || (candidate.hintScore === best.hintScore && candidate.score < best.score)) {
      best = candidate
    }
  }
  if (!best)
    return undefined
  return { entry: best.item.entry, score: best.score }
}

export function catalogEntryToCapabilities(entry: CatalogEntry): ModelCapabilities {
  return compact({
    contextLimit: entry.contextLimit,
    maxOutputTokens: entry.outputLimit,
    supportsAgent: entry.toolCall,
    supportsImages: entry.hasImages,
    thinking: entry.reasoning,
    ...(entry.reasoningLevels?.length ? { reasoningLevels: entry.reasoningLevels } : {}),
    ...(entry.reasoningToggle ? { reasoningToggle: true } : {}),
    ...(entry.reasoningBudget ? { reasoningBudget: entry.reasoningBudget } : {}),
    displayName: entry.name,
    ...(entry.family ? { family: entry.family } : {}),
  })
}

// ── Live provider metadata parsers ──

function parseInputModalities(raw: any): string[] {
  const candidates = [
    raw?.architecture?.input_modalities,
    raw?.modalities?.input,
    raw?.input_modalities,
  ]
  for (const c of candidates) {
    if (Array.isArray(c))
      return c.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.toLowerCase())
  }
  const modality = raw?.architecture?.modality ?? raw?.modality
  if (typeof modality === 'string')
    return modality.toLowerCase().split(/[^a-z]+/).filter(Boolean)
  return []
}

function parseReasoningLevelsFrom(raw: any): string[] | undefined {
  const candidates = [
    raw?.reasoning?.supported_efforts,
    raw?.reasoning?.efforts,
    raw?.reasoning?.effort,
    raw?.supported_efforts,
    raw?.reasoning_efforts,
    raw?.capabilities?.reasoning?.effort,
    raw?.capabilities?.reasoning?.values,
  ]
  for (const c of candidates) {
    const levels = normalizeLevels(c)
    if (levels)
      return levels
  }
  if (Array.isArray(raw?.reasoning_options)) {
    const values: string[] = []
    for (const opt of raw.reasoning_options) {
      if (opt?.type === 'effort' && Array.isArray(opt.values))
        values.push(...opt.values)
    }
    return normalizeLevels(values)
  }
  return undefined
}

function parseReasoningBudgetFrom(raw: any): { min?: number, max?: number } | undefined {
  for (const opt of Array.isArray(raw?.reasoning_options) ? raw.reasoning_options : []) {
    if (opt?.type === 'budget_tokens' || opt?.type === 'budget') {
      const b = parseBudget(opt)
      if (b)
        return b
    }
  }
  return parseBudget(raw?.reasoning?.budget) ?? parseBudget(raw?.capabilities?.reasoning?.budget)
}

/** Parse one entry from an OpenAI-compatible /models list (OpenRouter, vLLM, gateways, ...). */
export function parseGenericModelMetadata(raw: any): ModelCapabilities {
  if (!raw || typeof raw !== 'object')
    return {}
  const contextLimit = positiveNumber(
    raw.context_length,
    raw.context_window,
    raw.max_context_length,
    raw.max_model_len,
    raw.max_input_tokens,
    raw.limit?.context,
    raw.limit?.input,
    raw.top_provider?.context_length,
  )
  const maxOutputTokens = positiveNumber(
    raw.max_output_tokens,
    raw.max_completion_tokens,
    raw.top_provider?.max_completion_tokens,
    raw.top_provider?.max_output_tokens,
    raw.limit?.output,
    raw.output_token_limit,
  )
  const inputModalities = parseInputModalities(raw)
  const capsArray = Array.isArray(raw.capabilities)
    ? raw.capabilities.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.toLowerCase())
    : []
  const params: string[] = Array.isArray(raw.supported_parameters)
    ? raw.supported_parameters.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.toLowerCase())
    : []

  let supportsImages: boolean | undefined
  if (inputModalities.length > 0)
    supportsImages = inputModalities.some(x => x === 'image' || x === 'vision' || x.startsWith('image/'))
  else if (raw.attachment === true || raw.capabilities?.vision === true || capsArray.includes('vision') || raw.vision === true)
    supportsImages = true
  else if (raw.capabilities?.vision === false)
    supportsImages = false

  let supportsAgent: boolean | undefined
  if (raw.capabilities?.tools === true || raw.tools === true || raw.tool_call === true
    || raw.supports_function_calling === true || capsArray.includes('tools') || capsArray.includes('function_calling')
    || params.some(p => ['tools', 'function_calling', 'functions', 'tool_choice'].includes(p))) {
    supportsAgent = true
  }
  else if (raw.capabilities?.tools === false || raw.tool_call === false || raw.supports_function_calling === false) {
    supportsAgent = false
  }

  const reasoningLevels = parseReasoningLevelsFrom(raw)
  const reasoningBudget = parseReasoningBudgetFrom(raw)
  const reasoningObj = raw.reasoning && typeof raw.reasoning === 'object' ? raw.reasoning : undefined
  const capReasoning = raw.capabilities?.reasoning
  const capReasoningSupported = capReasoning === true
    || (capReasoning && typeof capReasoning === 'object' && capReasoning.supported !== false
      && (capReasoning.supported === true || !!capReasoning.effort || !!capReasoning.effort_values
        || capReasoning.toggle === true || !!capReasoning.budget))
  const rawReasoningSupported = raw.reasoning === true
    || (reasoningObj && reasoningObj.supported !== false
      && (reasoningObj.supported === true || Array.isArray(reasoningObj.supported_efforts)
        || Array.isArray(reasoningObj.efforts) || reasoningObj.toggle === true || !!reasoningObj.budget))
  const reasoning = rawReasoningSupported || !!capReasoningSupported || raw.thinking === true || raw.supports_reasoning === true
    || params.includes('reasoning') || params.includes('include_reasoning')
    || capsArray.includes('reasoning') || capsArray.includes('thinking')
  const reasoningToggle = reasoningObj?.toggle === true
    || (capReasoning && typeof capReasoning === 'object' && capReasoning.toggle === true)
    || (reasoning && !reasoningLevels && !reasoningBudget)

  const displayName = typeof raw.display_name === 'string'
    ? raw.display_name
    : typeof raw.displayName === 'string'
      ? raw.displayName
      : undefined

  return compact({
    contextLimit,
    maxOutputTokens,
    ...(supportsImages !== undefined ? { supportsImages } : {}),
    ...(supportsAgent !== undefined ? { supportsAgent } : {}),
    ...(reasoning ? { thinking: true } : {}),
    ...(reasoningLevels ? { reasoningLevels } : {}),
    ...(reasoningToggle ? { reasoningToggle: true } : {}),
    ...(reasoningBudget ? { reasoningBudget } : {}),
    displayName,
    ...(typeof raw.family === 'string' ? { family: raw.family } : {}),
  })
}

/** Parse one entry from Gemini's GET /v1beta/models. */
export function parseGeminiMetadata(raw: any): ModelCapabilities {
  if (!raw || typeof raw !== 'object')
    return {}
  const name = typeof raw.name === 'string' ? raw.name : ''
  const methods = Array.isArray(raw.supportedGenerationMethods)
    ? raw.supportedGenerationMethods.map((x: unknown) => String(x))
    : []
  const isChat = methods.length === 0 || methods.includes('generateContent') || methods.includes('streamGenerateContent')
  const contextLimit = positiveNumber(raw.inputTokenLimit)
  const maxOutputTokens = positiveNumber(raw.outputTokenLimit)
  const thinking = typeof raw.thinking === 'boolean'
    ? raw.thinking
    : /gemini-(?:2\.5|3)/i.test(name)
  const supportsImages = /gemini-(?:1\.5|2|3)/i.test(name)
  return compact({
    contextLimit,
    maxOutputTokens,
    supportsAgent: isChat && !/embedding|aqa|imagen|veo|tts/i.test(name),
    supportsImages,
    ...(thinking ? { thinking: true, reasoningToggle: true } : {}),
    displayName: typeof raw.displayName === 'string' ? raw.displayName : undefined,
  })
}

/** Parse Ollama POST /api/show response. */
export function parseOllamaShow(show: any): ModelCapabilities {
  if (!show || typeof show !== 'object')
    return {}
  const caps = Array.isArray(show.capabilities)
    ? show.capabilities.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.toLowerCase())
    : []
  let contextLimit: number | undefined
  const info = show.model_info && typeof show.model_info === 'object' ? show.model_info as Record<string, unknown> : {}
  for (const [key, value] of Object.entries(info)) {
    const lower = key.toLowerCase()
    if (!/(?:^|\.)context_length$/.test(lower))
      continue
    const n = positiveNumber(value)
    if (n !== undefined && (contextLimit === undefined || n > contextLimit))
      contextLimit = n
  }
  const thinking = caps.includes('thinking') || caps.includes('reasoning')
  return compact({
    contextLimit,
    supportsAgent: caps.includes('tools') ? true : undefined,
    supportsImages: caps.includes('vision') ? true : undefined,
    ...(thinking ? { thinking: true, reasoningToggle: true } : {}),
  })
}

/** Parse one LiteLLM /model/info deployment entry. */
export function parseLiteLLMModel(info: any): ModelCapabilities {
  if (!info || typeof info !== 'object')
    return {}
  const mi = info.model_info && typeof info.model_info === 'object' ? info.model_info : info
  const contextLimit = positiveNumber(mi.max_input_tokens, mi.max_tokens, mi.max_context_tokens)
  const maxOutputTokens = positiveNumber(mi.max_output_tokens)
  const reasoningLevels = normalizeLevels(mi.reasoning_effort_levels)
    ?? normalizeLevels(mi.supported_reasoning_efforts)
  const thinking = mi.supports_reasoning === true || !!reasoningLevels
  const supportsAgent = typeof mi.supports_function_calling === 'boolean'
    ? mi.supports_function_calling
    : typeof mi.supports_tool_choice === 'boolean'
      ? mi.supports_tool_choice
      : undefined
  const supportsImages = typeof mi.supports_vision === 'boolean' ? mi.supports_vision : undefined
  return compact({
    contextLimit,
    maxOutputTokens,
    ...(supportsAgent !== undefined ? { supportsAgent } : {}),
    ...(supportsImages !== undefined ? { supportsImages } : {}),
    ...(thinking ? { thinking: true } : {}),
    ...(reasoningLevels ? { reasoningLevels } : {}),
    ...(thinking && !reasoningLevels ? { reasoningToggle: true } : {}),
  })
}

// ── Public resolver ──

export function resolveModelCapabilities(input: ResolveInput): ResolvedCapabilities {
  const hints = providerHints(input)
  const match = findCatalogEntry(input.modelId, hints)
  const catalogCaps = match ? catalogEntryToCapabilities(match.entry) : {}
  // A fuzzy catalog hit is only a capability hint; its display name belongs to another model id.
  if (match?.score !== undefined)
    delete catalogCaps.displayName
  const providerCaps = input.providerCapabilities ? compact({ ...input.providerCapabilities }) : {}
  const sources: string[] = []
  const hasProvider = Object.keys(providerCaps).length > 0
  const hasCatalog = Object.keys(catalogCaps).length > 0
  if (hasProvider)
    sources.push('provider')
  if (hasCatalog)
    sources.push('catalog')

  const merged: ModelCapabilities = { ...catalogCaps, ...providerCaps } as ModelCapabilities
  if (providerCaps.reasoningLevels?.length) {
    merged.reasoningLevels = providerCaps.reasoningLevels
    merged.thinking = true
  }
  else if (catalogCaps.reasoningLevels?.length) {
    merged.reasoningLevels = catalogCaps.reasoningLevels
  }
  if (merged.reasoningBudget && !merged.reasoningBudget.min && !merged.reasoningBudget.max)
    delete merged.reasoningBudget
  if (merged.reasoningLevels?.length === 0)
    delete merged.reasoningLevels

  return {
    ...compact(merged),
    ...(sources.length > 0 ? { source: sources.join('+') } : {}),
    sources,
    ...(match
      ? { catalogMatch: {
          providerKey: match.entry.providerKey,
          id: match.entry.id,
          name: match.entry.name,
          ...(match.score !== undefined ? { score: match.score } : {}),
        } }
      : {}),
  }
}

/** Test hook: drop the resolver's catalog index (call after resetCatalogCacheForTests / setCatalogForTests). */
export function resetCapabilityResolverCacheForTests(): void {
  indexEntriesRef = null
  indexByNormalized = new Map()
  indexFuse = null
}
