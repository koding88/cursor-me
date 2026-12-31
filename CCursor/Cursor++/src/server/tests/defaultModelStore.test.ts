import type { ProviderModel, ProvidersConfig } from '../data/defaults'
import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getConfiguredDefaultModelId,
  getDefaultModelFilePath,
  resolveDefaultModel,
  resolveDefaultModelId,
  setDefaultModel,
} from '../config/defaultModelStore'
import { resetProvidersCacheForTests, setProvidersForTests } from '../config/providersStore'
import {
  resolveDefaultModelId as resolveRequestedDefaultModelId,
  resolveRequestedModelId,
} from '../handlers/models/requestedModelId'
import { handleGetDefaultModel } from '../services/core/AiService'

function model(id: string, extra: Partial<ProviderModel> = {}): ProviderModel {
  return { id, apiModel: id, displayName: id, thinking: false, contextTokenLimit: 200000, ...extra }
}

function useProviders(models: ProviderModel[]): void {
  const config: ProvidersConfig = {
    $schemaVersion: 1,
    providers: [{
      id: 'p1',
      name: 'P1',
      type: 'anthropic',
      baseUrl: '',
      auth: { kind: 'apiKey', value: 'test-key' },
      models,
    }],
  }
  setProvidersForTests(config)
}

afterEach(() => {
  rmSync(getDefaultModelFilePath(), { force: true })
  resetProvidersCacheForTests()
})

describe('defaultModelStore', () => {
  it('uses the automatic model when no override is saved', () => {
    useProviders([model('off'), model('on', { defaultOn: true })])
    const resolved = resolveDefaultModel()
    expect(resolved.modelId).toBe('on')
    expect(resolved.source).toBe('default-first-enabled')
    expect(getConfiguredDefaultModelId()).toBeUndefined()
    expect(resolveDefaultModelId()).toBe('on')
    expect(resolveRequestedDefaultModelId()).toBe('on')
    expect(resolveRequestedModelId('default')).toBe('on')
  })

  it('saves an explicit BYOK model and makes every default consumer use it', async () => {
    useProviders([model('first', { defaultOn: true }), model('picked', { defaultOn: true, thinking: true })])
    await setDefaultModel('picked')
    expect(getConfiguredDefaultModelId()).toBe('picked')
    const resolved = resolveDefaultModel()
    expect(resolved.modelId).toBe('picked')
    expect(resolved.source).toBe('configured')
    expect(resolved.configuredModelId).toBe('picked')
    expect(resolveDefaultModelId()).toBe('picked')
    expect(resolveRequestedModelId('auto')).toBe('picked')
    const pushed = await handleGetDefaultModel() as Record<string, unknown>
    expect(pushed.model).toBe('picked')
  })

  it('rejects models that are not in providers.json', async () => {
    useProviders([model('known', { defaultOn: true })])
    await expect(setDefaultModel('missing')).rejects.toThrow(/not found/)
    expect(getConfiguredDefaultModelId()).toBeUndefined()
  })

  it('clears the override with an empty model id', async () => {
    useProviders([model('first', { defaultOn: true }), model('second', { defaultOn: true })])
    await setDefaultModel('second')
    await setDefaultModel('')
    expect(getConfiguredDefaultModelId()).toBeUndefined()
    expect(resolveDefaultModel().modelId).toBe('first')
  })

  it('falls back to the automatic model when the saved model disappeared', async () => {
    useProviders([model('first', { defaultOn: true }), model('gone', { defaultOn: true })])
    await setDefaultModel('gone')
    useProviders([model('first', { defaultOn: true })])
    const resolved = resolveDefaultModel()
    expect(resolved.modelId).toBe('first')
    expect(resolved.source).toBe('default-first-enabled')
    expect(resolved.configuredModelId).toBe('gone')
    expect(resolved.fallbackReason).toMatch(/providers\.json/)
    expect(resolveRequestedModelId('default')).toBe('first')
  })

  it('exposes candidates without the official Cursor defaults', () => {
    useProviders([model('a', { defaultOn: true }), model('b')])
    const resolved = resolveDefaultModel()
    expect(resolved.candidates.map(c => c.modelId)).toEqual(['a', 'b'])
    expect(resolved.candidates.map(c => c.enabled)).toEqual([true, false])
  })
})
