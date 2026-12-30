/**
 * models-catalog.json —— 只读的上游模型清单快照 (安装器从 models.dev 抓取)
 *
 * 用途: 面板"添加模型"时给出模糊搜索补全 + 默认值预填,
 *       特别是 contextTokenLimit 这种查官方文档才知道的数字。
 *
 * 格式 (部分字段):
 *   {
 *     [providerKey]: {
 *       id, name, npm, doc, env,
 *       models: {
 *         [modelId]: {
 *           id, name, reasoning, reasoning_options, tool_call, modalities,
 *           limit: { context, output }, ...
 *         }
 *       }
 *     }
 *   }
 *
 * 设计:
 *   - 懒加载 + 进程内缓存,面板不在用时零开销
 *   - 扁平化 + 按 id 去重 (first-wins, 跨 provider 同模型参数一致)
 *   - 模糊搜索走 fuse.js,只索引 id + name —— 符合用户"按模型名找"的直觉
 *   - 文件 1.7MB / 4000+ 模型, 全量推给 webview 太重 → 只推搜索结果
 */
import { readFileSync } from 'node:fs'
import Fuse from 'fuse.js'
import { logger } from '../logger'
import { getModelsCatalogFilePath } from './paths'

export interface CatalogReasoningBudget {
  min?: number
  max?: number
}

export interface CatalogEntry {
  /** 上游 provider key, e.g. "anthropic", "openai", "moark" */
  providerKey: string
  /** 上游 provider 展示名, e.g. "Anthropic" */
  providerName: string
  /** 模型 id, e.g. "claude-opus-4-5" */
  id: string
  /** 展示名, e.g. "Claude Opus 4.5 (latest)" */
  name: string
  /** 上下文 token 限制 (catalog.limit.context) */
  contextLimit: number
  /** 输出 token 限制 (catalog.limit.output) */
  outputLimit?: number
  /** 原生 reasoning / thinking 支持 */
  reasoning: boolean
  /** 原生 tool_call 支持 */
  toolCall: boolean
  /** 输入模态含 image → 可映射到 supportsImages */
  hasImages: boolean
  /** 发布日期 (YYYY-MM-DD) — 用于搜索结果降序排列 */
  releaseDate?: string
  /** 推理档位 (reasoning_options[type=effort].values, 去掉 none) */
  reasoningLevels?: string[]
  /** reasoning_options 里有 toggle → 模型支持开/关思考 */
  reasoningToggle?: boolean
  /** reasoning_options 里有 budget_tokens → 支持精确预算 */
  reasoningBudget?: CatalogReasoningBudget
  /** 模型 family, e.g. "claude-opus" */
  family?: string
}

interface CatalogRawModel {
  id?: string
  name?: string
  family?: string
  reasoning?: boolean
  reasoning_options?: Array<{
    type?: string
    values?: Array<string | null>
    min?: number
    max?: number
  }>
  /** models.dev v2 shape: capabilities.reasoning */
  capabilities?: {
    tools?: { supported?: boolean }
    reasoning?:
      | boolean
      | {
        supported?: boolean
        effort?: string[]
        effort_values?: string[]
        toggle?: boolean
        budget?: { min?: number, max?: number }
      }
  }
  tool_call?: boolean
  release_date?: string
  modalities?: { input?: string[], output?: string[] }
  limit?: { context?: number, input?: number, output?: number }
  attachment?: boolean
}

interface CatalogRaw {
  [providerKey: string]: {
    id?: string
    name?: string
    models?: {
      [modelId: string]: CatalogRawModel
    }
  }
}

const LEVEL_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function normalizeReasoningOptions(m: CatalogRawModel): {
  reasoning: boolean
  levels?: string[]
  toggle?: boolean
  budget?: CatalogReasoningBudget
} {
  const levels: string[] = []
  let toggle = false
  let budget: CatalogReasoningBudget | undefined

  for (const opt of Array.isArray(m.reasoning_options) ? m.reasoning_options : []) {
    if (!opt || typeof opt !== 'object')
      continue
    if (opt.type === 'effort' && Array.isArray(opt.values)) {
      for (const v of opt.values) {
        if (typeof v === 'string' && LEVEL_ORDER.includes(v) && !levels.includes(v))
          levels.push(v)
      }
    }
    else if (opt.type === 'toggle') {
      toggle = true
    }
    else if (opt.type === 'budget_tokens' || opt.type === 'budget') {
      budget = {
        ...(typeof opt.min === 'number' ? { min: opt.min } : {}),
        ...(typeof opt.max === 'number' ? { max: opt.max } : {}),
      }
    }
  }

  const capReasoning = typeof m.capabilities?.reasoning === 'object' && m.capabilities.reasoning !== null
    ? m.capabilities.reasoning
    : undefined
  if (capReasoning && typeof capReasoning === 'object') {
    const eff = capReasoning.effort ?? capReasoning.effort_values
    if (Array.isArray(eff)) {
      for (const v of eff) {
        if (typeof v === 'string' && LEVEL_ORDER.includes(v) && !levels.includes(v))
          levels.push(v)
      }
    }
    if (capReasoning.toggle === true)
      toggle = true
    if (capReasoning.budget && typeof capReasoning.budget === 'object' && !budget) {
      budget = {
        ...(typeof capReasoning.budget.min === 'number' ? { min: capReasoning.budget.min } : {}),
        ...(typeof capReasoning.budget.max === 'number' ? { max: capReasoning.budget.max } : {}),
      }
    }
  }

  levels.sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b))
  const capReasoningBool = m.capabilities?.reasoning === true
    || (capReasoning && typeof capReasoning === 'object' && capReasoning.supported === true)
  const reasoning = m.reasoning === true || capReasoningBool || levels.length > 0 || toggle || !!budget

  return {
    reasoning,
    ...(levels.length > 0 ? { levels: levels as string[] } : {}),
    ...(toggle ? { toggle: true } : {}),
    ...(budget ? { budget } : {}),
  }
}

let cache: CatalogEntry[] | null = null
let fuse: Fuse<CatalogEntry> | null = null
let loadAttempted = false

function buildFuse(entries: CatalogEntry[]): Fuse<CatalogEntry> {
  return new Fuse(entries, {
    keys: [
      { name: 'id', weight: 2 },
      { name: 'name', weight: 1 },
    ],
    threshold: 0.4, // 0 = exact, 1 = match anything
    ignoreLocation: true, // 命中位置无所谓 (不偏好开头)
    minMatchCharLength: 2,
    includeScore: false,
  })
}

function flatten(raw: CatalogRaw): CatalogEntry[] {
  // 不做 id 去重 —— 不同聚合商对同一模型的 contextLimit 可能不一致 (catalog 未清理),
  // 全部保留让用户自己挑正确的来源。
  const out: CatalogEntry[] = []
  for (const [providerKey, prov] of Object.entries(raw)) {
    if (!prov || typeof prov !== 'object')
      continue
    const providerName = prov.name || providerKey
    const models = prov.models
    if (!models)
      continue
    for (const [modelId, m] of Object.entries(models)) {
      if (!m || typeof m !== 'object')
        continue
      const ctx = m.limit?.context
      if (typeof ctx !== 'number' || ctx <= 0)
        continue // 只保留有 context 的条目,否则预填意义不大
      const r = normalizeReasoningOptions(m)
      const inputModalities = m.modalities?.input
      const hasImages = Array.isArray(inputModalities)
        && inputModalities.some(x => typeof x === 'string' && (x === 'image' || x.startsWith('image/')))
      const toolCall = m.tool_call === true || m.capabilities?.tools?.supported === true
      out.push({
        providerKey: prov.id || providerKey,
        providerName,
        id: m.id || modelId,
        name: m.name || m.id || modelId,
        contextLimit: ctx,
        outputLimit: typeof m.limit?.output === 'number' && m.limit.output > 0 ? m.limit.output : undefined,
        reasoning: r.reasoning,
        toolCall,
        hasImages,
        releaseDate: typeof m.release_date === 'string' ? m.release_date : undefined,
        ...(r.levels ? { reasoningLevels: r.levels } : {}),
        ...(r.toggle ? { reasoningToggle: true } : {}),
        ...(r.budget ? { reasoningBudget: r.budget } : {}),
        ...(typeof m.family === 'string' ? { family: m.family } : {}),
      })
    }
  }
  return out
}

function loadCatalog(): CatalogEntry[] {
  if (cache)
    return cache
  if (loadAttempted)
    return []
  loadAttempted = true
  try {
    const path = getModelsCatalogFilePath()
    const raw = readFileSync(path, 'utf-8')
    const parsed = JSON.parse(raw) as CatalogRaw
    cache = flatten(parsed)
    fuse = buildFuse(cache)
    logger.info({ count: cache.length }, '[CFG] models catalog loaded')
    return cache
  }
  catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.warn({ err: msg }, '[CFG] models catalog unavailable (autocomplete disabled)')
    cache = []
    fuse = buildFuse(cache)
    return cache
  }
}

/** 全部目录条目 (只读缓存) — capability resolver 使用 */
export function getAllCatalogEntries(): CatalogEntry[] {
  return loadCatalog()
}

/**
 * Fuse.js 模糊搜索 id + name,返回前 N 条。
 * query 为空时返回按 releaseDate 降序的最新条目 (browse 模式)。
 */
export function searchCatalog(query: string, limit = 20): CatalogEntry[] {
  const entries = loadCatalog()
  if (!query.trim()) {
    return [...entries]
      .sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
      .slice(0, limit)
  }
  if (!fuse)
    return []
  return fuse.search(query, { limit })
    .map(r => r.item)
    .sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
}

/** 测试用 */
export function resetCatalogCacheForTests(): void {
  cache = null
  fuse = null
  loadAttempted = false
}

export function setCatalogForTests(entries: CatalogEntry[]): void {
  cache = entries
  fuse = buildFuse(entries)
  loadAttempted = true
}
