// language: TypeScript, file: src/server/handlers/llm/decisionModel.ts, target: Cursor++ BYOK server (Node)
/**
 * Classifier transports for BYOK Auto-review.
 *
 * - Decision models (Ollama System One API): Cloudflare Clef (`clef`, `clef-2`,
 *   `clef-flash`), Jev, Tev, Nimble, Kev, Laya. They cannot be called through
 *   chat completions (Ollama answers 400 "is a decision model and only supports
 *   /v1/systemone"); they take a `state` plus typed `questions`.
 * - Chat models: OpenAI-compatible /chat/completions (direct call when a custom
 *   endpoint is configured; otherwise the regular provider runtime is used).
 */
import type { ProviderEntry } from '../../data/defaults'
import { version as APP_VERSION } from '../../../../package.json'
import { getValidCredential } from '../../cloud/auth'
import { CLOUD_PROVIDER_BASE_URLS } from '../../cloud/constants'
import { lookupModel } from '../../config/providersStore'

const APP_UA = `Cursor++/${APP_VERSION}`
const DECISION_MODEL_BASES = ['clef', 'clef-2', 'clef-flash', 'jev', 'tev', 'nimble', 'kev', 'laya']

export type ClassifierMode = 'decision' | 'chat'

/** True when the provider's apiModel is a decision model. */
export function isDecisionModelName(apiModel: string): boolean {
  const base = (apiModel || '').split(':')[0].trim().toLowerCase()
  if (!base)
    return false
  return DECISION_MODEL_BASES.some(name => base === name || base.startsWith(`${name}-`))
}

/** Decision models and any endpoint ending in /systemone use the System One transport. */
export function classifierMode(apiModel: string, endpoint?: string): ClassifierMode {
  if (endpoint && /\/systemone(?:\/)?$/i.test(endpoint.trim()))
    return 'decision'
  return isDecisionModelName(apiModel) ? 'decision' : 'chat'
}

/** Normalize a user supplied endpoint; throws when it is not an http(s) URL. */
export function normalizeEndpoint(raw: string | undefined | null): string | undefined {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed)
    return undefined
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  }
  catch {
    throw new Error('Endpoint must be a valid http(s) URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new Error('Endpoint must start with http:// or https://')
  return trimmed.replace(/\/+$/, '')
}

export type SystemOneQuestionType = 'choice' | 'noul' | 'score'

export interface SystemOneChoiceQuestion {
  type: 'choice'
  instructions: string
  criteria: Record<string, string | null>
}

export interface SystemOneResponse {
  model?: string
  answers: Record<string, Record<string, unknown>>
  usage?: { input_tokens?: number, output_tokens?: number }
}

export interface ProviderEndpointAuth {
  baseUrl: string
  token: string
  headers: Record<string, string>
}

export async function resolveProviderEndpointAuth(provider: ProviderEntry): Promise<ProviderEndpointAuth> {
  if (provider.type === 'ollama-cloud') {
    const cred = await getValidCredential('ollama-cloud')
    return {
      baseUrl: provider.baseUrl || CLOUD_PROVIDER_BASE_URLS['ollama-cloud'],
      token: cred.accessToken,
      headers: { ...(provider.headers ?? {}) },
    }
  }
  return {
    baseUrl: provider.baseUrl || 'http://localhost:11434',
    token: provider.auth?.value || '',
    headers: { ...(provider.headers ?? {}) },
  }
}

function withSuffix(url: string, suffix: 'systemone' | 'chat/completions'): string {
  const base = url.replace(/\/+$/, '')
  if (!base)
    return `http://localhost:11434/v1/${suffix}`
  if (suffix === 'systemone' && /\/systemone$/i.test(base))
    return base
  if (suffix === 'chat/completions' && /\/chat\/completions$/i.test(base))
    return base
  return base.endsWith('/v1') ? `${base}/${suffix}` : `${base}/v1/${suffix}`
}

/** Effective System One URL for a model, honoring an explicit endpoint override. */
export function systemOneEndpoint(baseUrl: string, endpointOverride?: string): string {
  return withSuffix(endpointOverride || baseUrl, 'systemone')
}

/** Effective chat completions URL for a model, honoring an explicit endpoint override. */
export function chatCompletionsEndpoint(baseUrl: string, endpointOverride?: string): string {
  return withSuffix(endpointOverride || baseUrl, 'chat/completions')
}

export async function callSystemOne(
  modelId: string,
  state: unknown,
  questions: Record<string, SystemOneChoiceQuestion>,
  endpointOverride?: string,
): Promise<SystemOneResponse> {
  const entry = lookupModel(modelId)
  if (!entry)
    throw new Error(`Model "${modelId}" not found in ~/.cursor/providers.json`)
  const auth = await resolveProviderEndpointAuth(entry.provider)
  const url = systemOneEndpoint(auth.baseUrl, endpointOverride)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'User-Agent': APP_UA,
    ...auth.headers,
    ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
  }
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: entry.model.apiModel,
      state,
      questions,
    }),
    signal: AbortSignal.timeout(45_000),
  })
  const text = await response.text()
  if (!response.ok) {
    let detail = text.slice(0, 300)
    try {
      const parsed = JSON.parse(text) as { error?: unknown }
      if (typeof parsed.error === 'string' && parsed.error.trim())
        detail = parsed.error.trim()
    }
    catch {}
    throw new Error(`System One request failed (${response.status}): ${detail || response.statusText}`)
  }
  let parsed: SystemOneResponse
  try {
    parsed = JSON.parse(text) as SystemOneResponse
  }
  catch {
    throw new Error('System One endpoint returned invalid JSON')
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.answers || typeof parsed.answers !== 'object')
    throw new Error('System One endpoint returned no answers')
  return parsed
}

/** Direct OpenAI-compatible chat completion against an explicit endpoint override. */
export async function callChatCompletionEndpoint(
  modelId: string,
  endpointOverride: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
): Promise<string> {
  const entry = lookupModel(modelId)
  if (!entry)
    throw new Error(`Model "${modelId}" not found in ~/.cursor/providers.json`)
  const auth = await resolveProviderEndpointAuth(entry.provider)
  const url = chatCompletionsEndpoint(auth.baseUrl, endpointOverride)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'User-Agent': APP_UA,
    ...auth.headers,
    ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
  }
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: entry.model.apiModel,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: maxTokens,
      temperature: 0,
      stream: false,
    }),
    signal: AbortSignal.timeout(45_000),
  })
  const text = await response.text()
  if (!response.ok) {
    let detail = text.slice(0, 300)
    try {
      const parsed = JSON.parse(text) as { error?: unknown }
      if (parsed.error && typeof parsed.error === 'object') {
        const message = (parsed.error as { message?: unknown }).message
        if (typeof message === 'string' && message.trim())
          detail = message.trim()
      }
      else if (typeof parsed.error === 'string' && parsed.error.trim()) {
        detail = parsed.error.trim()
      }
    }
    catch {}
    throw new Error(`Chat completion failed (${response.status}): ${detail || response.statusText}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  }
  catch {
    throw new Error('Chat endpoint returned invalid JSON')
  }
  const choices = (parsed as { choices?: Array<{ message?: { content?: unknown } }> })?.choices
  const content = choices?.[0]?.message?.content
  if (typeof content === 'string' && content.trim())
    return content.trim()
  if (Array.isArray(content)) {
    const joined = content
      .map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .join('')
      .trim()
    if (joined)
      return joined
  }
  throw new Error('Chat endpoint returned an empty response')
}
