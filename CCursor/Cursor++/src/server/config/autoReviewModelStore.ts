/**
 * Model used by the BYOK Auto-review classifier (Run Mode → Auto-review).
 *
 * `~/.ccursor/auto-review-model.json` → `{ "modelId": "<id>" }`.
 * When empty or pointing at a removed model, an automatic choice is used:
 * a fast/small enabled model (name matches clef/flash/mini/haiku/small/lite/nano),
 * then the default model, then the first enabled model.
 *
 * The chosen model id is also flagged in AvailableModels with
 * supportsSmartModeClassifier so Cursor enables the Auto-review run mode.
 */
import { join } from 'node:path'
import { CLOUD_PROVIDER_BASE_URLS } from '../cloud/constants'
import { isModelDefaultOn } from '../data/defaults'
import { chatCompletionsEndpoint, classifierMode, normalizeEndpoint, systemOneEndpoint } from '../handlers/llm/decisionModel'
import { logger } from '../logger'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { resolveDefaultModelId } from './defaultModelStore'
import { getCcursorDir } from './paths'
import { flattenModels, lookupModel } from './providersStore'

export const AUTO_REVIEW_MODEL_FILE_NAME = 'auto-review-model.json'

export function getAutoReviewModelFilePath(): string {
  return join(getCcursorDir(), AUTO_REVIEW_MODEL_FILE_NAME)
}

interface AutoReviewModelFile {
  $schemaVersion?: number
  modelId?: string
  endpoint?: string
}

function readAutoReviewModelFile(): AutoReviewModelFile {
  const loaded = readJsonOrNull<AutoReviewModelFile>(getAutoReviewModelFilePath())
  return loaded && typeof loaded === 'object' ? loaded : {}
}

export function getConfiguredAutoReviewModelId(): string | undefined {
  const loaded = readAutoReviewModelFile()
  const modelId = typeof loaded.modelId === 'string' ? loaded.modelId.trim() : ''
  return modelId || undefined
}

export function getConfiguredAutoReviewEndpoint(): string | undefined {
  const loaded = readAutoReviewModelFile()
  const endpoint = typeof loaded.endpoint === 'string' ? loaded.endpoint.trim() : ''
  return endpoint || undefined
}

export interface AutoReviewModelCandidate {
  modelId: string
  displayName: string
  providerId: string
  providerName: string
  providerType: string
  enabled: boolean
}

export interface AutoReviewModelResolution {
  modelId: string | null
  source: 'configured' | 'auto-small' | 'auto-default' | 'auto-first-enabled' | 'none'
  configuredModelId?: string
  requestedModelId?: string
  fallbackReason?: string
  displayName?: string
  providerId?: string
  providerName?: string
  providerType?: string
  /** Saved custom endpoint (empty when the provider default is used). */
  endpoint: string
  /** Effective endpoint the classifier will call. */
  effectiveEndpoint: string | null
  defaultEndpoint: string | null
  mode: 'decision' | 'chat' | null
  candidates: AutoReviewModelCandidate[]
}

function baseUrlForProvider(provider: { type: string, baseUrl?: string }): string {
  if (provider.type === 'ollama-cloud')
    return provider.baseUrl || CLOUD_PROVIDER_BASE_URLS['ollama-cloud']
  return provider.baseUrl || 'http://localhost:11434'
}

function endpointInfo(apiModel: string, baseUrl: string, configuredEndpoint?: string): Pick<AutoReviewModelResolution, 'endpoint' | 'effectiveEndpoint' | 'defaultEndpoint' | 'mode'> {
  const mode = classifierMode(apiModel, configuredEndpoint)
  const defaultEndpoint = mode === 'decision' ? systemOneEndpoint(baseUrl) : chatCompletionsEndpoint(baseUrl)
  const effectiveEndpoint = configuredEndpoint
    ? (mode === 'decision' ? systemOneEndpoint(baseUrl, configuredEndpoint) : chatCompletionsEndpoint(baseUrl, configuredEndpoint))
    : defaultEndpoint
  return {
    endpoint: configuredEndpoint ?? '',
    effectiveEndpoint,
    defaultEndpoint,
    mode,
  }
}

const DECISION_MODEL_HINTS = ['clef', 'jev', 'tev', 'nimble', 'kev', 'laya']
const SMALL_MODEL_HINTS = ['flash', 'mini', 'haiku', 'small', 'lite', 'nano', 'gpt-oss:20b']

function automaticAutoReviewModelId(): { id: string, source: AutoReviewModelResolution['source'] } | null {
  const all = flattenModels()
  const enabled = all.filter(x => isModelDefaultOn(x.model))
  const candidates = enabled.filter(x => x.provider.type !== 'claude-agent')
  const nameOf = (x: typeof candidates[number]) => `${x.model.id} ${x.model.apiModel} ${x.model.displayName}`.toLowerCase()
  const decision = candidates.find(x => DECISION_MODEL_HINTS.some(hint => nameOf(x).includes(hint)))
  if (decision)
    return { id: decision.model.id, source: 'auto-small' }
  const small = candidates.find(x => SMALL_MODEL_HINTS.some(hint => nameOf(x).includes(hint)))
  if (small)
    return { id: small.model.id, source: 'auto-small' }
  const defaultId = resolveDefaultModelId()
  if (defaultId && all.some(x => x.model.id === defaultId))
    return { id: defaultId, source: 'auto-default' }
  const firstEnabled = enabled[0] ?? all[0]
  return firstEnabled ? { id: firstEnabled.model.id, source: 'auto-first-enabled' } : null
}

export function resolveAutoReviewModel(): AutoReviewModelResolution {
  const candidates: AutoReviewModelCandidate[] = flattenModels().map(({ provider, model }) => ({
    modelId: model.id,
    displayName: model.displayName,
    providerId: provider.id,
    providerName: provider.name,
    providerType: provider.type,
    enabled: isModelDefaultOn(model),
  }))
  const configured = getConfiguredAutoReviewModelId()
  const configuredEndpoint = getConfiguredAutoReviewEndpoint()
  const configuredEntry = configured ? lookupModel(configured) : null
  if (configuredEntry) {
    return {
      modelId: configured!,
      source: 'configured',
      configuredModelId: configured,
      requestedModelId: configured,
      displayName: configuredEntry.model.displayName,
      providerId: configuredEntry.provider.id,
      providerName: configuredEntry.provider.name,
      providerType: configuredEntry.provider.type,
      ...endpointInfo(configuredEntry.model.apiModel, baseUrlForProvider(configuredEntry.provider), configuredEndpoint),
      candidates,
    }
  }
  const auto = automaticAutoReviewModelId()
  const autoEntry = auto ? lookupModel(auto.id) : null
  if (!auto || !autoEntry) {
    return {
      modelId: null,
      source: 'none',
      ...(configured ? { configuredModelId: configured, requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
      endpoint: '',
      effectiveEndpoint: null,
      defaultEndpoint: null,
      mode: null,
      candidates,
    }
  }
  return {
    modelId: autoEntry.model.id,
    source: auto.source,
    ...(configured ? { configuredModelId: configured, requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
    displayName: autoEntry.model.displayName,
    providerId: autoEntry.provider.id,
    providerName: autoEntry.provider.name,
    providerType: autoEntry.provider.type,
    ...endpointInfo(autoEntry.model.apiModel, baseUrlForProvider(autoEntry.provider)),
    candidates,
  }
}

export async function setAutoReviewModel(modelId: string, endpoint?: string): Promise<void> {
  const trimmed = modelId.trim()
  const path = getAutoReviewModelFilePath()
  if (!trimmed) {
    writeJsonAtomic(path, { $schemaVersion: 1 })
    logger.info('[CFG] auto-review model override cleared (using automatic selection)')
    return
  }
  if (!lookupModel(trimmed))
    throw new Error(`Model "${trimmed}" not found in ~/.ccursor/providers.json`)
  const normalizedEndpoint = normalizeEndpoint(endpoint)
  writeJsonAtomic(path, { $schemaVersion: 1, modelId: trimmed, ...(normalizedEndpoint ? { endpoint: normalizedEndpoint } : {}) })
  logger.info({ modelId: trimmed, endpoint: normalizedEndpoint }, '[CFG] auto-review model override saved')
}
