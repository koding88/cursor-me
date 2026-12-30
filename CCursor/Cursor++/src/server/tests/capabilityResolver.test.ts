import type { CatalogEntry } from '../config/catalogStore'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeModelId,
  parseGeminiMetadata,
  parseGenericModelMetadata,
  parseLiteLLMModel,
  parseOllamaShow,
  resetCapabilityResolverCacheForTests,
  resolveModelCapabilities,
} from '../config/capabilityResolver'
import { resetCatalogCacheForTests, setCatalogForTests } from '../config/catalogStore'
import { fetchRemoteModels } from '../handlers/models/remoteModels'

function entry(partial: Partial<CatalogEntry> & Pick<CatalogEntry, 'providerKey' | 'id' | 'name' | 'contextLimit'>): CatalogEntry {
  return {
    providerName: partial.providerKey,
    reasoning: false,
    toolCall: true,
    hasImages: false,
    ...partial,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetCatalogCacheForTests()
  resetCapabilityResolverCacheForTests()
})

describe('capability resolver', () => {
  it('normalizes provider prefixes, tags, dates and brackets without touching the input id', () => {
    expect(normalizeModelId('deepseek/deepseek-v4.1-flash:1214')).toBe('deepseek-v4-1-flash')
    expect(normalizeModelId('~anthropic/claude-opus-4-5[1m]')).toBe('claude-opus-4-5')
    expect(normalizeModelId('models/gemini-2.5-pro')).toBe('gemini-2-5-pro')
    expect(normalizeModelId('claude-opus-4-5-20251101')).toBe('claude-opus-4-5')
  })

  it('resolves exact catalog metadata and preserves provider-prefixed custom ids', () => {
    setCatalogForTests([
      entry({
        providerKey: 'deepseek',
        id: 'deepseek-v4-flash',
        name: 'DeepSeek V4 Flash',
        contextLimit: 1_000_000,
        outputLimit: 384_000,
        reasoning: true,
        reasoningLevels: ['low', 'high', 'max'],
        reasoningToggle: true,
        hasImages: false,
      }),
    ])
    const res = resolveModelCapabilities({
      providerType: 'openai-responses',
      providerName: 'Ollama Cloud',
      baseUrl: 'https://ollama.com/v1',
      modelId: 'deepseek/deepseek-v4.1-flash:1214',
    })
    expect(res.contextLimit).toBe(1_000_000)
    expect(res.maxOutputTokens).toBe(384_000)
    expect(res.thinking).toBe(true)
    expect(res.reasoningLevels).toEqual(['low', 'high', 'max'])
    expect(res.source).toBe('catalog')
    expect(res.catalogMatch?.id).toBe('deepseek-v4-flash')
  })

  it('merges provider metadata over catalog and reports provider+catalog', () => {
    setCatalogForTests([
      entry({
        providerKey: 'openrouter',
        id: 'deepseek/deepseek-v4-flash',
        name: 'DeepSeek V4 Flash',
        contextLimit: 128_000,
        outputLimit: 8_192,
        reasoningLevels: ['low', 'high', 'max'],
        hasImages: false,
      }),
    ])
    const res = resolveModelCapabilities({
      providerType: 'openai-chat',
      providerName: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      modelId: 'deepseek/deepseek-v4-flash',
      providerCapabilities: { contextLimit: 1_000_000, maxOutputTokens: 384_000, supportsImages: true },
    })
    expect(res.contextLimit).toBe(1_000_000)
    expect(res.maxOutputTokens).toBe(384_000)
    expect(res.supportsImages).toBe(true)
    expect(res.reasoningLevels).toEqual(['low', 'high', 'max'])
    expect(res.source).toBe('provider+catalog')
  })
})

describe('provider metadata parsers', () => {
  it('parses OpenRouter-style model entries', () => {
    const caps = parseGenericModelMetadata({
      id: 'openai/gpt-5.6-sol',
      context_length: 1_050_000,
      top_provider: { max_completion_tokens: 128_000 },
      architecture: { input_modalities: ['text', 'image', 'pdf'] },
      supported_parameters: ['tools', 'reasoning'],
      reasoning: { supported_efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
    })
    expect(caps.contextLimit).toBe(1_050_000)
    expect(caps.maxOutputTokens).toBe(128_000)
    expect(caps.supportsImages).toBe(true)
    expect(caps.supportsAgent).toBe(true)
    expect(caps.thinking).toBe(true)
    expect(caps.reasoningLevels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('parses Gemini models.list entries', () => {
    const caps = parseGeminiMetadata({
      name: 'models/gemini-2.5-pro',
      displayName: 'Gemini 2.5 Pro',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedGenerationMethods: ['generateContent', 'countTokens'],
      thinking: true,
    })
    expect(caps.contextLimit).toBe(1_048_576)
    expect(caps.maxOutputTokens).toBe(65_536)
    expect(caps.displayName).toBe('Gemini 2.5 Pro')
    expect(caps.thinking).toBe(true)
    expect(caps.supportsImages).toBe(true)
  })

  it('parses Ollama /api/show capabilities and context length', () => {
    const caps = parseOllamaShow({
      capabilities: ['completion', 'tools', 'thinking', 'vision'],
      model_info: { 'qwen3.context_length': 262_144, 'qwen3.attention.head_count': 40 },
    })
    expect(caps.contextLimit).toBe(262_144)
    expect(caps.supportsAgent).toBe(true)
    expect(caps.supportsImages).toBe(true)
    expect(caps.thinking).toBe(true)
  })

  it('parses LiteLLM /model/info entries', () => {
    const caps = parseLiteLLMModel({
      model_name: 'gpt-5.4',
      model_info: {
        max_input_tokens: 400_000,
        max_output_tokens: 128_000,
        supports_function_calling: true,
        supports_vision: true,
        supports_reasoning: true,
        reasoning_effort_levels: ['low', 'medium', 'high'],
      },
    })
    expect(caps.contextLimit).toBe(400_000)
    expect(caps.maxOutputTokens).toBe(128_000)
    expect(caps.supportsAgent).toBe(true)
    expect(caps.supportsImages).toBe(true)
    expect(caps.reasoningLevels).toEqual(['low', 'medium', 'high'])
  })
})

describe('remote model list keeps provider model ids intact', () => {
  it('returns OpenRouter model ids with tags and their live metadata', async () => {
    setCatalogForTests([])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [{
        id: 'deepseek/deepseek-v4.1-flash:1214',
        created: 100,
        context_length: 1_000_000,
        top_provider: { max_completion_tokens: 128_000 },
        architecture: { input_modalities: ['text'] },
        supported_parameters: ['tools', 'reasoning'],
        reasoning: { supported_efforts: ['low', 'high', 'max'] },
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const models = await fetchRemoteModels({
      id: 'p1',
      name: 'OpenRouter',
      type: 'openai-responses',
      baseUrl: 'https://openrouter.ai/api/v1',
      auth: { kind: 'apiKey', value: 'test-key' },
    })
    expect(models).toHaveLength(1)
    expect(models[0].id).toBe('deepseek/deepseek-v4.1-flash:1214')
    expect(models[0].contextLimit).toBe(1_000_000)
    expect(models[0].reasoningLevels).toEqual(['low', 'high', 'max'])
    expect(models[0].source).toBe('provider')
  })

  it('enriches Ollama models through /api/show without rewriting the tag', async () => {
    setCatalogForTests([])
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'glm-5.4:cloud' }] }), { status: 200 })
      }
      if (url.endsWith('/api/show')) {
        expect(JSON.parse(String(init?.body))).toEqual({ model: 'glm-5.4:cloud' })
        return new Response(JSON.stringify({
          capabilities: ['completion', 'tools', 'thinking'],
          model_info: { 'glm.context_length': 202_752 },
        }), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const models = await fetchRemoteModels({
      id: 'p2',
      name: 'Ollama',
      type: 'openai-responses',
      baseUrl: 'http://127.0.0.1:11434/v1',
      auth: { kind: 'apiKey', value: 'x' },
    })
    expect(models).toHaveLength(1)
    expect(models[0].id).toBe('glm-5.4:cloud')
    expect(models[0].contextLimit).toBe(202_752)
    expect(models[0].supportsAgent).toBe(true)
    expect(models[0].supportsImages).toBeUndefined()
    expect(models[0].thinking).toBe(true)
    expect(models[0].source).toBe('provider')
  })
})
