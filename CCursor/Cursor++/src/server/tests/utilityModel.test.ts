import type { ProvidersConfig } from '../data/defaults'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProvidersForTests } from '../config/providersStore'
import {
  getConfiguredUtilityModelId,
  getUtilityModelFilePath,
  resolveUtilityModel,
  setUtilityModel,
} from '../config/utilityModelStore'

function providers(overrides: Partial<ProvidersConfig> = {}): ProvidersConfig {
  return {
    $schemaVersion: 1,
    providers: [
      {
        id: 'claude',
        name: 'Claude Agent',
        type: 'claude-agent',
        baseUrl: '',
        auth: { kind: 'apiKey', value: 'x' },
        models: [
          { id: 'claude-opus', apiModel: 'opus', displayName: 'Opus', thinking: false, defaultOn: true },
        ],
      },
      {
        id: 'ollama',
        name: 'Ollama Cloud',
        type: 'ollama-cloud',
        baseUrl: 'https://ollama.com/v1',
        auth: { kind: 'apiKey', value: 'x' },
        models: [
          { id: 'ollama-mini', apiModel: 'minimax', displayName: 'MiniMax', thinking: false, defaultOn: true },
          { id: 'ollama-off', apiModel: 'off', displayName: 'Off', thinking: false, defaultOn: false },
        ],
      },
      ...overrides.providers ?? [],
    ],
  }
}

afterEach(() => {
  try {
    rmSync(dirname(getUtilityModelFilePath()), { recursive: true, force: true })
  }
  catch {}
})

describe('utility model selection', () => {
  it('prefers an enabled non-claude-agent model over Claude Agent', () => {
    setProvidersForTests(providers())
    const res = resolveUtilityModel()
    expect(res.modelId).toBe('ollama-mini')
    expect(res.source).toBe('default-non-claude-agent')
    expect(res.providerName).toBe('Ollama Cloud')
    expect(res.candidates.length).toBeGreaterThan(0)
  })

  it('falls back to first enabled model, then first configured model', () => {
    setProvidersForTests({
      $schemaVersion: 1,
      providers: [
        {
          id: 'claude',
          name: 'Claude Agent',
          type: 'claude-agent',
          baseUrl: '',
          auth: { kind: 'apiKey', value: 'x' },
          models: [{ id: 'only-claude', apiModel: 'opus', displayName: 'Opus', thinking: false, defaultOn: true }],
        },
      ],
    })
    expect(resolveUtilityModel().modelId).toBe('only-claude')
    expect(resolveUtilityModel().source).toBe('default-first-enabled')

    setProvidersForTests({
      $schemaVersion: 1,
      providers: [
        {
          id: 'custom',
          name: 'Custom',
          type: 'openai-chat',
          baseUrl: '',
          auth: { kind: 'apiKey', value: 'x' },
          models: [{ id: 'plain', apiModel: 'plain', displayName: 'Plain', thinking: false }],
        },
      ],
    })
    expect(resolveUtilityModel().modelId).toBe('plain')
    expect(resolveUtilityModel().source).toBe('default-first-configured')
  })

  it('keeps the automatic pick stable when the provider model order changes', () => {
    setProvidersForTests(providers())
    expect(resolveUtilityModel().modelId).toBe('ollama-mini')
    const reordered = providers()
    const ollama = reordered.providers.find(p => p.id === 'ollama')!
    ollama.models = [...ollama.models].reverse()
    setProvidersForTests(reordered)
    const res = resolveUtilityModel()
    expect(res.modelId).toBe('ollama-mini')
    expect(res.source).toBe('default-non-claude-agent')
  })

  it('uses and clears an explicit override in ~/.ccursor/utility-model.json', async () => {
    setProvidersForTests(providers())
    expect(getConfiguredUtilityModelId()).toBeUndefined()
    await setUtilityModel('ollama-off')
    expect(getConfiguredUtilityModelId()).toBe('ollama-off')
    const resolved = resolveUtilityModel()
    expect(resolved.modelId).toBe('ollama-off')
    expect(resolved.source).toBe('configured')
    expect(resolved.providerId).toBe('ollama')

    await setUtilityModel('')
    expect(getConfiguredUtilityModelId()).toBeUndefined()
    expect(resolveUtilityModel().modelId).toBe('ollama-mini')
  })

  it('rejects unknown model ids and falls back when the saved override is unknown', async () => {
    setProvidersForTests(providers())
    await expect(setUtilityModel('does-not-exist')).rejects.toThrow(/not found/i)

    const path = getUtilityModelFilePath()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ $schemaVersion: 1, modelId: 'stale-model' }))
    const res = resolveUtilityModel()
    expect(res.modelId).toBe('ollama-mini')
    expect(res.requestedModelId).toBe('stale-model')
    expect(res.fallbackReason).toContain('not found')
  })
})
