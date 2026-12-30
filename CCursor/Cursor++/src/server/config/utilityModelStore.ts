/**
 * Utility-model selection for unary LLM endpoints (commit message, branch name,
 * tab title, prompt hook, transcript overview).
 *
 * Cursor's unary requests carry no model id, so the BYOK server picks one.
 * Priority:
 *   1. `~/.ccursor/utility-model.json` → `{ "modelId": "<id>" }` (explicit override)
 *   2. first enabled model from a provider other than `claude-agent`
 *      (Claude Code CLI is slower, uses subscription quota, and its safeguards can
 *      reject ordinary coding/security diffs)
 *   3. first enabled model, then first configured model
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isModelDefaultOn } from '../data/defaults'
import { logger } from '../logger'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { getCcursorDir } from './paths'
import { flattenModels, lookupModel } from './providersStore'

export const UTILITY_MODEL_FILE_NAME = 'utility-model.json'

export function getUtilityModelFilePath(): string {
  return join(getCcursorDir(), UTILITY_MODEL_FILE_NAME)
}

interface UtilityModelFile {
  $schemaVersion?: number
  modelId?: string
  /** Automatically picked default, kept stable across cloud model-list refreshes. */
  autoModelId?: string
}

function readUtilityModelFile(): UtilityModelFile {
  const loaded = readJsonOrNull<UtilityModelFile>(getUtilityModelFilePath())
  return loaded && typeof loaded === 'object' ? loaded : {}
}

export function getConfiguredUtilityModelId(): string | undefined {
  const loaded = readUtilityModelFile()
  const modelId = typeof loaded.modelId === 'string' ? loaded.modelId.trim() : ''
  return modelId || undefined
}

function getRememberedAutoModelId(): string | undefined {
  const loaded = readUtilityModelFile()
  const modelId = typeof loaded.autoModelId === 'string' ? loaded.autoModelId.trim() : ''
  return modelId || undefined
}

function rememberAutoModelId(modelId: string): void {
  const loaded = readUtilityModelFile()
  const model = typeof loaded.modelId === 'string' ? loaded.modelId.trim() : ''
  if (loaded.autoModelId === modelId)
    return
  try {
    writeJsonAtomic(getUtilityModelFilePath(), {
      $schemaVersion: loaded.$schemaVersion ?? 1,
      ...(model ? { modelId: model } : {}),
      autoModelId: modelId,
    })
  }
  catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[CFG] failed to persist default utility model')
  }
}

export interface UtilityModelCandidate {
  modelId: string
  displayName: string
  providerId: string
  providerName: string
  providerType: string
  enabled: boolean
}

export interface UtilityModelResolution {
  modelId: string | null
  source: 'configured' | 'default-non-claude-agent' | 'default-first-enabled' | 'default-first-configured' | 'none'
  requestedModelId?: string
  fallbackReason?: string
  displayName?: string
  providerId?: string
  providerName?: string
  providerType?: string
  candidates: UtilityModelCandidate[]
}

export function resolveUtilityModel(): UtilityModelResolution {
  const candidates: UtilityModelCandidate[] = flattenModels().map(({ provider, model }) => ({
    modelId: model.id,
    displayName: model.displayName,
    providerId: provider.id,
    providerName: provider.name,
    providerType: provider.type,
    enabled: isModelDefaultOn(model),
  }))
  const configured = getConfiguredUtilityModelId()
  if (configured) {
    const entry = lookupModel(configured)
    if (entry) {
      return {
        modelId: configured,
        source: 'configured',
        requestedModelId: configured,
        displayName: entry.model.displayName,
        providerId: entry.provider.id,
        providerName: entry.provider.name,
        providerType: entry.provider.type,
        candidates,
      }
    }
  }

  const all = flattenModels()
  const enabled = all.filter(x => isModelDefaultOn(x.model))
  const rememberedId = getRememberedAutoModelId()
  const remembered = rememberedId ? lookupModel(rememberedId) : undefined
  const rememberedOk = remembered && isModelDefaultOn(remembered.model) ? remembered : undefined
  const nonClaude = enabled.find(x => x.provider.type !== 'claude-agent')
  const entry = rememberedOk ?? nonClaude ?? enabled[0] ?? all[0]
  if (!entry) {
    return {
      modelId: null,
      source: 'none',
      ...(configured ? { requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
      candidates,
    }
  }
  if (!rememberedOk)
    rememberAutoModelId(entry.model.id)
  const source: UtilityModelResolution['source'] = rememberedOk
    ? (entry.provider.type !== 'claude-agent' ? 'default-non-claude-agent' : 'default-first-enabled')
    : nonClaude
      ? 'default-non-claude-agent'
      : enabled[0] ? 'default-first-enabled' : 'default-first-configured'
  return {
    modelId: entry.model.id,
    source,
    ...(configured ? { requestedModelId: configured, fallbackReason: 'configured model not found in providers.json' } : {}),
    displayName: entry.model.displayName,
    providerId: entry.provider.id,
    providerName: entry.provider.name,
    providerType: entry.provider.type,
    candidates,
  }
}

export async function setUtilityModel(modelId: string): Promise<void> {
  const trimmed = modelId.trim()
  const path = getUtilityModelFilePath()
  if (!trimmed) {
    writeJsonAtomic(path, { $schemaVersion: 1 })
    logger.info('[CFG] utility model override cleared (using default selection)')
    return
  }
  if (!lookupModel(trimmed))
    throw new Error(`Model "${trimmed}" not found in ~/.ccursor/providers.json`)
  writeJsonAtomic(path, { $schemaVersion: 1, modelId: trimmed })
  logger.info({ modelId: trimmed }, '[CFG] utility model override saved')
}

export function utilityModelFileExists(): boolean {
  return existsSync(getUtilityModelFilePath())
}
