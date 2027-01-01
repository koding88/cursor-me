import type { ModelCapabilities, ResolvedCapabilities } from '../config/capabilityResolver'
import type { CloudProviderType, ProviderEntry, ProviderModel, ThinkingLevel } from '../data/defaults'
/**
 * Cloud subscription model discovery + provider entry sync.
 * Mirrors OpenCode's account/model-list handling for ChatGPT token sharing, Google AI Ultra
 * plan models and GitHub Copilot's per-account model catalog.
 */
import { version as APP_VERSION } from '../../../package.json'
import { REASONING_LEVELS, resolveModelCapabilities } from '../config/capabilityResolver'
import { getCredential } from '../config/credentialsStore'
import { loadProviders, updateProviders } from '../config/providersStore'
import { logger } from '../logger'
import { getValidCredential } from './auth'
import { CLAUDE_AGENT_ENTRY_ID, getClaudeAgentStatus, probeClaudeAgent } from './claudeAgent'
import {
  CLOUD_PROVIDER_BASE_URLS,
  CLOUD_PROVIDER_ENTRY_IDS,
  CLOUD_PROVIDER_NAMES,
  OLLAMA_CLOUD_TAGS_URL,
} from './constants'

const APP_UA = `Cursor++/${APP_VERSION}`
const VALID_LEVELS = new Set<string>(REASONING_LEVELS)

const GOOGLE_PLAN_MODELS: ReadonlyArray<{ id: string, name: string }> = [
  { id: 'gemini-helium', name: 'Gemini Helium' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
  { id: 'gemini-flash-lite-latest', name: 'Gemini Flash-Lite Latest' },
]

const CHATGPT_FALLBACK_MODELS = [
  'gpt-5.6-luna',
  'gpt-5.6-luna-fast',
  'gpt-5.6-sol',
  'gpt-5.6-sol-fast',
  'gpt-5.6-terra',
  'gpt-5.6-terra-fast',
  'gpt-6-astra',
  'gpt-6-astra-fast',
  'gpt-6-luna',
  'gpt-6-luna-fast',
  'gpt-6-sol',
  'gpt-6-sol-fast',
  'gpt-6.1-sol',
  'gpt-6.1-sol-fast',
  'gpt-6.1-terra',
  'gpt-6.1-terra-fast',
  'gpt-6.2-astra',
  'gpt-6.2-astra-fast',
  'gpt-6.2-sol',
  'gpt-6.2-sol-fast',
  'gpt-6.3-astra',
  'gpt-6.3-astra-fast',
]

function normalizeLevels(values: unknown): ThinkingLevel[] | undefined {
  if (!Array.isArray(values))
    return undefined
  const out: ThinkingLevel[] = []
  for (const raw of values) {
    const v = typeof raw === 'string' ? raw.toLowerCase() : typeof raw?.effort === 'string' ? raw.effort.toLowerCase() : ''
    if (VALID_LEVELS.has(v) && !out.includes(v as ThinkingLevel))
      out.push(v as ThinkingLevel)
  }
  return out.length > 0 ? out : undefined
}

function defaultThinkingLevel(levels: ThinkingLevel[] | undefined): ThinkingLevel {
  if (levels?.length) {
    if (levels.includes('medium'))
      return 'medium'
    if (levels.includes('high'))
      return 'high'
    return levels[Math.min(levels.length - 1, Math.floor(levels.length / 2))]
  }
  return 'medium'
}

function paramsForModel(
  style: 'openai' | 'effort',
  thinking: boolean,
  levels: ThinkingLevel[] | undefined,
): ProviderModel['parameters'] | undefined {
  if (!thinking)
    return undefined
  const eff = levels?.length ? levels : ['low', 'medium', 'high'] as ThinkingLevel[]
  if (style === 'effort')
    return { thinking: true, effort: eff }
  return { reasoning: eff }
}

function buildModel(params: {
  provider: CloudProviderType
  idPrefix: string
  apiModel: string
  displayName: string
  resolved: ResolvedCapabilities
  protocol: 'anthropic' | 'openai-chat' | 'openai-responses'
  thinking: boolean
  levels?: ThinkingLevel[]
  contextLimit: number
  maxOutputTokens: number
  supportsAgent: boolean
  supportsImages: boolean
  existing?: ProviderModel
  defaultLevel?: ThinkingLevel
}): ProviderModel {
  const levels = params.levels?.length ? params.levels : undefined
  const thinking = params.thinking
  const preferred = params.defaultLevel && levels?.includes(params.defaultLevel) ? params.defaultLevel : undefined
  const thinkingLevel = thinking ? (preferred ?? (levels?.includes('medium') ? 'medium' : defaultThinkingLevel(levels))) : undefined
  return {
    id: `${params.idPrefix}${params.apiModel}`,
    apiModel: params.apiModel,
    displayName: params.displayName,
    thinking,
    ...(thinkingLevel ? { thinkingLevel } : {}),
    ...(levels ? { reasoningLevels: levels } : {}),
    supportsAgent: params.supportsAgent,
    supportsImages: params.supportsImages,
    supportsCmdK: true,
    contextTokenLimit: params.contextLimit,
    maxOutputTokens: params.maxOutputTokens,
    defaultOn: params.existing?.defaultOn ?? true,
    capabilitySource: params.resolved.source || 'provider',
    ...(params.provider === 'github-copilot' ? { apiProtocol: params.protocol } : {}),
    ...(thinking
      ? {
          parameters: params.existing?.parameters
            ?? paramsForModel(params.provider === 'google-ai-plan' || params.protocol === 'anthropic' ? 'effort' : 'openai', thinking, levels),
        }
      : {}),
  }
}

function findExistingModel(providerId: string, apiModel: string): ProviderModel | undefined {
  const entry = loadProviders().providers.find(p => p.id === providerId)
  return entry?.models.find(m => m.apiModel === apiModel)
}

function filterChatGPTModels(raw: any[]): any[] {
  const rich = raw.some(m => typeof m?.visibility === 'string' || typeof m?.supported_in_api === 'boolean')
  if (rich)
    return raw.filter(m => m && (m.visibility === undefined || m.visibility === 'list') && m.supported_in_api !== false)
  if (raw.length === 0)
    return []
  return raw.filter((m) => {
    const id = String(m?.id || m?.slug || '').toLowerCase()
    if (!id)
      return false
    if (/embedding|tts|whisper|audio|dall-e|image|moderation|transcribe|realtime|sora|search|instruct/.test(id))
      return false
    return /^(?:gpt-|o[1-9]|chatgpt|codex)/.test(id)
  })
}

async function fetchChatGPTModels(): Promise<ProviderModel[]> {
  const cred = await getValidCredential('chatgpt')
  const response = await fetch(`${CLOUD_PROVIDER_BASE_URLS.chatgpt}/models`, {
    headers: { 'Authorization': `Bearer ${cred.accessToken}`, 'User-Agent': APP_UA },
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  let json: any
  try {
    json = JSON.parse(text)
  }
  catch {
    json = undefined
  }
  if (!response.ok)
    throw new Error(`ChatGPT models request failed: HTTP ${response.status} ${String(json?.error?.message || text).slice(0, 160)}`)
  let raw: any[] = Array.isArray(json?.data) ? json.data : []
  raw = filterChatGPTModels(raw)
  let usedFallback = false
  if (raw.length === 0) {
    usedFallback = true
    raw = CHATGPT_FALLBACK_MODELS.map(id => ({ id, slug: id }))
  }
  const models: ProviderModel[] = []
  for (const item of raw) {
    const apiModel = String(item?.slug || item?.id || '').trim()
    if (!apiModel)
      continue
    const providerCaps: ModelCapabilities = {
      supportsAgent: true,
      ...(typeof item?.context_window === 'number' ? { contextLimit: item.context_window } : {}),
      ...(Array.isArray(item?.input_modalities)
        ? { supportsImages: item.input_modalities.includes('image') }
        : {}),
      ...(Array.isArray(item?.supported_reasoning_levels)
        ? {
            thinking: item.supported_reasoning_levels.length > 0,
            reasoningLevels: normalizeLevels(item.supported_reasoning_levels),
          }
        : {}),
      ...(typeof item?.display_name === 'string' ? { displayName: item.display_name } : {}),
    }
    const resolved = resolveModelCapabilities({
      providerType: 'openai-responses',
      providerName: 'OpenAI',
      baseUrl: CLOUD_PROVIDER_BASE_URLS.chatgpt,
      modelId: apiModel,
      providerCapabilities: providerCaps,
    })
    const levels = normalizeLevels(resolved.reasoningLevels)
    const thinking = resolved.thinking === true || !!levels
    const displayName = String(item?.display_name || item?.name || resolved.displayName || apiModel)
    models.push(buildModel({
      provider: 'chatgpt',
      idPrefix: 'chatgpt-',
      apiModel,
      displayName,
      resolved,
      protocol: 'openai-responses',
      thinking,
      levels,
      contextLimit: resolved.contextLimit ?? (usedFallback ? 400_000 : 128_000),
      maxOutputTokens: resolved.maxOutputTokens ?? 128_000,
      supportsAgent: resolved.supportsAgent ?? true,
      supportsImages: resolved.supportsImages ?? false,
      existing: findExistingModel(CLOUD_PROVIDER_ENTRY_IDS.chatgpt, apiModel),
    }))
  }
  return models
}

function buildGooglePlanModels(): ProviderModel[] {
  return GOOGLE_PLAN_MODELS.map(({ id: apiModel, name }) => {
    const resolved = resolveModelCapabilities({
      providerType: 'gemini',
      providerName: 'Google',
      baseUrl: CLOUD_PROVIDER_BASE_URLS['google-ai-plan'],
      modelId: apiModel,
      providerCapabilities: { supportsAgent: true, supportsImages: true, thinking: true },
    })
    const levels = normalizeLevels(resolved.reasoningLevels) ?? ['low', 'medium', 'high'] as ThinkingLevel[]
    return buildModel({
      provider: 'google-ai-plan',
      idPrefix: 'google-ai-',
      apiModel,
      displayName: name,
      resolved,
      protocol: 'openai-chat', // placeholder for parameter shape; interactions consumes effort directly
      thinking: true,
      levels,
      contextLimit: resolved.contextLimit ?? 1_000_000,
      maxOutputTokens: resolved.maxOutputTokens ?? 65_536,
      supportsAgent: resolved.supportsAgent ?? true,
      supportsImages: resolved.supportsImages ?? true,
      existing: findExistingModel(CLOUD_PROVIDER_ENTRY_IDS['google-ai-plan'], apiModel),
    })
  })
}

function copilotRoute(remote: any): 'anthropic' | 'openai-chat' | 'openai-responses' {
  const endpoints: string[] = Array.isArray(remote?.supported_endpoints) ? remote.supported_endpoints : []
  if (endpoints.includes('/v1/messages'))
    return 'anthropic'
  if (endpoints.includes('/responses'))
    return 'openai-responses'
  if (endpoints.includes('/chat/completions'))
    return 'openai-chat'
  const id = String(remote?.id || '')
  const gpt = /^gpt-(\d+)/.exec(id)
  if (gpt && Number(gpt[1]) >= 5 && !id.startsWith('gpt-5-mini'))
    return 'openai-responses'
  if (id.startsWith('grok-') || id.startsWith('mai-code-'))
    return 'openai-responses'
  return 'openai-chat'
}

async function fetchGitHubCopilotModels(): Promise<ProviderModel[]> {
  const cred = await getValidCredential('github-copilot')
  const base = typeof cred.metadata?.apiEndpoint === 'string' && cred.metadata.apiEndpoint
    ? cred.metadata.apiEndpoint
    : CLOUD_PROVIDER_BASE_URLS['github-copilot']
  const response = await fetch(`${base}/models`, {
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${cred.accessToken}`,
      'User-Agent': APP_UA,
      'X-GitHub-Api-Version': '2026-08-01',
    },
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  let json: any
  try {
    json = JSON.parse(text)
  }
  catch {
    json = undefined
  }
  if (!response.ok)
    throw new Error(`GitHub Copilot models request failed: HTTP ${response.status} ${String(json?.message || text).slice(0, 160)}`)
  const raw: any[] = Array.isArray(json?.data) ? json.data : []
  const models: ProviderModel[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object')
      continue
    if (item.policy?.state === 'disabled')
      continue
    if (item.capabilities?.type === 'image')
      continue
    const limits = item.capabilities?.limits ?? {}
    const supports = item.capabilities?.supports ?? {}
    const apiModel = String(item.id || '').trim()
    if (!apiModel)
      continue
    const protocol = copilotRoute(item)
    const levels = normalizeLevels(supports.reasoning_effort)
    const thinking = supports.adaptive_thinking === true || (supports.max_thinking_budget ?? 0) > 0 || !!levels
    const providerCaps: ModelCapabilities = {
      supportsAgent: supports.tool_calls !== false,
      supportsImages: supports.vision === true || Array.isArray(limits.vision?.supported_media_types),
      ...(levels ? { thinking: true, reasoningLevels: levels } : {}),
      ...(typeof limits.max_context_window_tokens === 'number' ? { contextLimit: limits.max_context_window_tokens } : {}),
      ...(typeof limits.max_output_tokens === 'number' ? { maxOutputTokens: limits.max_output_tokens } : {}),
      ...(typeof item.name === 'string' ? { displayName: item.name } : {}),
    }
    const resolved = resolveModelCapabilities({
      providerType: protocol,
      providerName: 'GitHub Copilot',
      baseUrl: base,
      modelId: apiModel,
      providerCapabilities: providerCaps,
    })
    const mergedLevels = normalizeLevels(resolved.reasoningLevels) ?? (thinking ? ['low', 'medium', 'high'] as ThinkingLevel[] : undefined)
    models.push(buildModel({
      provider: 'github-copilot',
      idPrefix: 'copilot-',
      apiModel,
      displayName: String(item.name || resolved.displayName || apiModel),
      resolved,
      protocol,
      thinking,
      levels: mergedLevels,
      contextLimit: resolved.contextLimit ?? limits.max_context_window_tokens ?? limits.max_prompt_tokens ?? 128_000,
      maxOutputTokens: resolved.maxOutputTokens ?? limits.max_output_tokens ?? 16_384,
      supportsAgent: resolved.supportsAgent ?? supports.tool_calls !== false,
      supportsImages: resolved.supportsImages ?? supports.vision === true,
      existing: findExistingModel(CLOUD_PROVIDER_ENTRY_IDS['github-copilot'], apiModel),
    }))
  }
  return models
}

async function buildClaudeAgentModels(): Promise<ProviderModel[]> {
  const status = getClaudeAgentStatus(true)
  if (!status.connected)
    throw new Error(status.error || 'Claude Code is not logged in. Run `claude auth login` in a terminal.')
  const probe = await probeClaudeAgent()
  const models: ProviderModel[] = []
  for (const raw of probe.models) {
    if (!raw.value || raw.value === 'default')
      continue
    const resolvedModel = raw.resolvedModel || raw.value
    const levels = normalizeLevels(raw.supportedEffortLevels)
    const thinking = !!levels?.length
    const resolved = resolveModelCapabilities({
      providerType: 'anthropic',
      providerName: 'Anthropic',
      baseUrl: '',
      modelId: resolvedModel,
      providerCapabilities: {
        supportsAgent: true,
        supportsImages: true,
        ...(levels ? { thinking: true, reasoningLevels: levels } : {}),
        ...(raw.displayName ? { displayName: raw.displayName } : {}),
      },
    })
    models.push(buildModel({
      provider: 'claude-agent',
      idPrefix: 'claude-agent-',
      apiModel: raw.value,
      displayName: raw.displayName || resolvedModel,
      resolved,
      protocol: 'anthropic',
      thinking,
      levels,
      contextLimit: resolved.contextLimit ?? 1_000_000,
      maxOutputTokens: resolved.maxOutputTokens ?? 128_000,
      supportsAgent: true,
      supportsImages: true,
      existing: findExistingModel(CLAUDE_AGENT_ENTRY_ID, raw.value),
      defaultLevel: 'high',
    }))
  }
  return models
}

/**
 * Vision support per Ollama Cloud model. /v1/models only lists ids; the native /api/tags list carries
 * `capabilities: ['completion', 'tools', 'thinking', 'vision']` for the same ids.
 * Returns an empty map when unavailable — the model list itself must still sync.
 */
async function fetchOllamaCloudVision(accessToken: string): Promise<Map<string, boolean>> {
  const vision = new Map<string, boolean>()
  try {
    const response = await fetch(OLLAMA_CLOUD_TAGS_URL, {
      headers: { 'Authorization': `Bearer ${accessToken}`, 'User-Agent': APP_UA },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok)
      throw new Error(`HTTP ${response.status}`)
    const json: any = await response.json()
    for (const item of Array.isArray(json?.models) ? json.models : []) {
      const id = item?.name || item?.model
      if (typeof id === 'string' && Array.isArray(item.capabilities) && item.capabilities.length > 0)
        vision.set(id, item.capabilities.includes('vision'))
    }
  }
  catch (error) {
    logger.warn({ error: (error as Error).message }, '[CLOUD] Ollama Cloud capabilities unavailable; keeping known image support')
  }
  return vision
}

async function fetchOllamaCloudModels(): Promise<ProviderModel[]> {
  const cred = await getValidCredential('ollama-cloud')
  const base = CLOUD_PROVIDER_BASE_URLS['ollama-cloud']
  const [response, vision] = await Promise.all([
    fetch(`${base}/models`, {
      headers: { 'Authorization': `Bearer ${cred.accessToken}`, 'User-Agent': APP_UA },
      signal: AbortSignal.timeout(15_000),
    }),
    fetchOllamaCloudVision(cred.accessToken),
  ])
  const text = await response.text()
  let json: any
  try {
    json = JSON.parse(text)
  }
  catch {
    json = undefined
  }
  if (!response.ok)
    throw new Error(`Ollama Cloud models request failed: HTTP ${response.status} ${String(json?.error?.message || json?.error || text).slice(0, 160)}`)
  const raw: any[] = Array.isArray(json?.data) ? json.data : []
  const models: ProviderModel[] = []
  for (const item of raw) {
    const apiModel = String(typeof item === 'string' ? item : item?.id || item?.name || '').trim()
    if (!apiModel)
      continue
    const supportsImages = vision.get(apiModel)
    const existing = findExistingModel(CLOUD_PROVIDER_ENTRY_IDS['ollama-cloud'], apiModel)
    const resolved = resolveModelCapabilities({
      providerType: 'openai-chat',
      providerName: 'Ollama Cloud',
      baseUrl: base,
      modelId: apiModel,
      providerCapabilities: { supportsAgent: true, ...(supportsImages !== undefined ? { supportsImages } : {}) },
    })
    const levels = normalizeLevels(resolved.reasoningLevels)
    const thinking = resolved.thinking === true || !!levels?.length
    models.push(buildModel({
      provider: 'ollama-cloud',
      idPrefix: 'ollama-cloud-',
      apiModel,
      // Keep the exact Ollama id (including :tag variants like :1017 / :1214) so versions stay
      // distinguishable and searchable; catalog names belong to whichever entry fuzzy-matched.
      displayName: apiModel,
      resolved,
      protocol: 'openai-chat',
      thinking,
      levels,
      contextLimit: resolved.contextLimit ?? 131_072,
      maxOutputTokens: resolved.maxOutputTokens ?? 32_768,
      supportsAgent: resolved.supportsAgent ?? true,
      // Without a live answer keep what an earlier sync learned; the catalog match may be another version.
      supportsImages: supportsImages ?? existing?.supportsImages ?? resolved.supportsImages ?? false,
      existing,
    }))
  }
  return models
}

export async function fetchCloudModels(provider: CloudProviderType): Promise<ProviderModel[]> {
  switch (provider) {
    case 'claude-agent': return buildClaudeAgentModels()
    case 'chatgpt': return fetchChatGPTModels()
    case 'google-ai-plan': return buildGooglePlanModels()
    case 'github-copilot': return fetchGitHubCopilotModels()
    case 'ollama-cloud': return fetchOllamaCloudModels()
  }
}

export function buildCloudProviderEntry(provider: CloudProviderType, models: ProviderModel[]): ProviderEntry {
  return {
    id: CLOUD_PROVIDER_ENTRY_IDS[provider],
    name: CLOUD_PROVIDER_NAMES[provider],
    type: provider,
    baseUrl: CLOUD_PROVIDER_BASE_URLS[provider],
    auth: { kind: 'apiKey', value: '' },
    models,
  }
}

/** Refresh the account's models and persist the cloud provider entry in providers.json. */
export async function syncCloudProvider(provider: CloudProviderType): Promise<ProviderEntry> {
  if (provider === 'claude-agent') {
    const status = getClaudeAgentStatus(true)
    if (!status.connected)
      throw new Error(status.error || 'Claude Code is not logged in. Run `claude auth login` in a terminal.')
  }
  else if (!getCredential(provider)) {
    throw new Error(`${CLOUD_PROVIDER_NAMES[provider]} is not connected`)
  }
  const models = await fetchCloudModels(provider)
  const entry = buildCloudProviderEntry(provider, models)
  await updateProviders((draft) => {
    const idx = draft.providers.findIndex(p => p.id === entry.id || p.type === provider)
    if (idx >= 0)
      draft.providers = draft.providers.map((p, i) => i === idx ? entry : p)
    else
      draft.providers = [...draft.providers, entry]
  })
  return entry
}

/** Remove a cloud provider entry from providers.json (on disconnect). */
export async function removeCloudProviderEntry(provider: CloudProviderType): Promise<void> {
  const entryId = CLOUD_PROVIDER_ENTRY_IDS[provider]
  const exists = loadProviders().providers.some(p => p.id === entryId || p.type === provider)
  if (!exists)
    return
  await updateProviders((draft) => {
    draft.providers = draft.providers.filter(p => p.id !== entryId && p.type !== provider)
  })
}
