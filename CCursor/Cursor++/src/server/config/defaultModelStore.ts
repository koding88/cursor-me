/**
 * Default agent model chosen from the BYOK provider catalog.
 *
 * `~/.ccursor/default-model.json` → `{ "modelId": "<id>" }`.
 * When empty or pointing at a model removed from providers.json, the
 * automatic choice applies: first enabled model (defaultOn === true), then
 * the first configured model.
 *
 * Shared by GetDefaultModel (pushing the default to the client) and the
 * "default" / "auto" placeholder mapping in requestedModelId.ts.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isModelDefaultOn } from '../data/defaults'
import { logger } from '../logger'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { getCcursorDir } from './paths'
import { flattenModels, lookupModel } from './providersStore'

export const DEFAULT_MODEL_FILE_NAME = 'default-model.json'

export function getDefaultModelFilePath(): string {
  return join(getCcursorDir(), DEFAULT_MODEL_FILE_NAME)
}

interface DefaultModelFile {
  $schemaVersion?: number
  modelId?: string
}

function readDefaultModelFile(): DefaultModelFile {
  const loaded = readJsonOrNull<DefaultModelFile>(getDefaultModelFilePath())
  return loaded && typeof loaded === 'object' ? loaded : {}
}

export function getConfiguredDefaultModelId(): string | undefined {
  const loaded = readDefaultModelFile()
  const modelId = typeof loaded.modelId === 'string' ? loaded.modelId.trim() : ''
  return modelId || undefined
}

export interface DefaultModelCandidate {
  modelId: string
  displayName: string
  providerId: string
  providerName: string
  providerType: string
  enabled: boolean
}

export interface DefaultModelResolution {
  modelId: string | null
  source: 'configured' | 'default-first-enabled' | 'default-first-configured' | 'none'
  configuredModelId?: string
  requestedModelId?: string
  fallbackReason?: string
  displayName?: string
  providerId?: string
  providerName?: string
  providerType?: string
  candidates: DefaultModelCandidate[]
}

/** Automatic default id (no explicit override). */
export function automaticDefaultModelId(): string | null {
  const all = flattenModels()
  const enabled = all.filter(x => isModelDefaultOn(x.model))
  return (enabled[0] ?? all[0])?.model.id ?? null
}

/** Effective default model id: explicit override when valid, otherwise automatic. */
export function resolveDefaultModelId(): string | null {
  const configured = getConfiguredDefaultModelId()
  if (configured && lookupModel(configured))
    return configured
  return automaticDefaultModelId()
}

export function resolveDefaultModel(): DefaultModelResolution {
  const candidates: DefaultModelCandidate[] = flattenModels().map(({ provider, model }) => ({
    modelId: model.id,
    displayName: model.displayName,
    providerId: provider.id,
    providerName: provider.name,
    providerType: provider.type,
    enabled: isModelDefaultOn(model),
  }))
  const configured = getConfiguredDefaultModelId()
  const entry = configured ? lookupModel(configured) : null
  if (entry) {
    return {
      modelId: configured!,
      source: 'configured',
      configuredModelId: configured,
      requestedModelId: configured,
      displayName: entry.model.displayName,
      providerId: entry.provider.id,
      providerName: entry.provider.name,
      providerType: entry.provider.type,
      candidates,
    }
  }
  const auto = automaticDefaultModelId()
  const autoEntry = auto ? lookupModel(auto) : null
  if (!autoEntry) {
    return {
      modelId: null,
      source: 'none',
      ...(configured ? { configuredModelId: configured, requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
      candidates,
    }
  }
  const source: DefaultModelResolution['source'] = isModelDefaultOn(autoEntry.model)
    ? 'default-first-enabled'
    : 'default-first-configured'
  return {
    modelId: autoEntry.model.id,
    source,
    ...(configured ? { configuredModelId: configured, requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
    displayName: autoEntry.model.displayName,
    providerId: autoEntry.provider.id,
    providerName: autoEntry.provider.name,
    providerType: autoEntry.provider.type,
    candidates,
  }
}

export async function setDefaultModel(modelId: string): Promise<void> {
  const trimmed = modelId.trim()
  const path = getDefaultModelFilePath()
  if (!trimmed) {
    writeJsonAtomic(path, { $schemaVersion: 1 })
    logger.info('[CFG] default model override cleared (using automatic selection)')
    return
  }
  if (!lookupModel(trimmed))
    throw new Error(`Model "${trimmed}" not found in ~/.ccursor/providers.json`)
  writeJsonAtomic(path, { $schemaVersion: 1, modelId: trimmed })
  logger.info({ modelId: trimmed }, '[CFG] default model override saved')
}

export function defaultModelFileExists(): boolean {
  return existsSync(getDefaultModelFilePath())
}
