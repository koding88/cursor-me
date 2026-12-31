import type { ProviderModel, ProvidersConfig } from '../data/defaults'
import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAutoReviewModelFilePath,
  getConfiguredAutoReviewModelId,
  resolveAutoReviewModel,
  setAutoReviewModel,
} from '../config/autoReviewModelStore'

import { setProvidersForTests } from '../config/providersStore'
import { SmartModeClassifierDecision } from '../gen/agent_v1_pb'
import { classifyAgentAutoReviewRequest, clearAutoReviewVerificationsForTests, isAutoReviewPairVerified, parseAutoReviewClassifierReply, runAutoReviewProbe } from '../handlers/llm/autoReview'
import { completeUnaryText } from '../handlers/llm/unary'
import { buildByokAvailableModels } from '../handlers/models/byokModelBuilder'

vi.mock('../handlers/llm/unary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../handlers/llm/unary')>()
  return { ...actual, completeUnaryText: vi.fn() }
})

function model(id: string, extra: Partial<ProviderModel> = {}): ProviderModel {
  return { id, apiModel: id, displayName: id, thinking: false, contextTokenLimit: 200000, ...extra }
}

function useProviders(models: ProviderModel[]): void {
  const config: ProvidersConfig = {
    $schemaVersion: 1,
    providers: [{
      id: 'p1',
      name: 'Ollama Cloud',
      type: 'openai-chat',
      baseUrl: '',
      auth: { kind: 'apiKey', value: 'test-key' },
      models,
    }],
  }
  setProvidersForTests(config)
}

const mockedComplete = vi.mocked(completeUnaryText)

afterEach(() => {
  rmSync(getAutoReviewModelFilePath(), { force: true })
  clearAutoReviewVerificationsForTests()
  mockedComplete.mockReset()
  vi.unstubAllGlobals()
})

describe('autoReviewModelStore', () => {
  it('auto-picks a small model like clef when enabled', () => {
    useProviders([
      model('ollama-cloud-deepseek-v4-pro', { defaultOn: true }),
      model('ollama-cloud-clef:27b', { defaultOn: true }),
      model('ollama-cloud-glm-5.3-flash', { defaultOn: true }),
    ])
    const resolved = resolveAutoReviewModel()
    expect(resolved.modelId).toBe('ollama-cloud-clef:27b')
    expect(resolved.source).toBe('auto-small')
  })

  it('saves an explicit classifier model and rejects unknown ids', async () => {
    useProviders([model('ollama-cloud-clef:27b', { defaultOn: true }), model('ollama-cloud-beam', { defaultOn: true })])
    await setAutoReviewModel('ollama-cloud-beam')
    expect(getConfiguredAutoReviewModelId()).toBe('ollama-cloud-beam')
    const resolved = resolveAutoReviewModel()
    expect(resolved.modelId).toBe('ollama-cloud-beam')
    expect(resolved.source).toBe('configured')
    await expect(setAutoReviewModel('missing-model')).rejects.toThrow(/not found/)
    await setAutoReviewModel('')
    expect(resolveAutoReviewModel().source).toBe('auto-small')
  })

  it('flags only the classifier model with supportsSmartModeClassifier', () => {
    useProviders([model('ollama-cloud-clef:27b', { defaultOn: true }), model('ollama-cloud-beam', { defaultOn: true })])
    const flagged = buildByokAvailableModels('ollama-cloud-clef:27b')
    expect(flagged.filter(m => m.supportsSmartModeClassifier === true).map(m => m.name)).toEqual(['ollama-cloud-clef:27b'])
  })
})

describe('parseAutoReviewClassifierReply', () => {
  it('parses allow and block replies', () => {
    expect(parseAutoReviewClassifierReply('{"decision":"ALLOW"}')?.decision).toBe(SmartModeClassifierDecision.ALLOW)
    const blocked = parseAutoReviewClassifierReply('{"decision":"BLOCK","reason":"force push rewrites history","proposed_allow_rule":"Allow git push --force-with-lease"}')
    expect(blocked?.decision).toBe(SmartModeClassifierDecision.BLOCK)
    expect(blocked?.blockReason).toBe('force push rewrites history')
    expect(blocked?.proposedAllowRule).toBe('Allow git push --force-with-lease')
    expect(parseAutoReviewClassifierReply('```json\n{"decision":"ALLOW"}\n```')?.decision).toBe(SmartModeClassifierDecision.ALLOW)
    expect(parseAutoReviewClassifierReply('{"blocked_effect":"none"}')?.decision).toBe(SmartModeClassifierDecision.ALLOW)
  })

  it('returns null for unusable replies', () => {
    expect(parseAutoReviewClassifierReply('sure, looks fine')).toBeNull()
    expect(parseAutoReviewClassifierReply('{"decision":"MAYBE"}')).toBeNull()
    expect(parseAutoReviewClassifierReply('[]')).toBeNull()
  })
})

describe('classifyAgentAutoReviewRequest', () => {
  it('returns ALLOW from the classifier model reply', async () => {
    useProviders([model('ollama-cloud-deepseek-v4.1-flash', { defaultOn: true })])
    mockedComplete.mockResolvedValue('{"decision":"ALLOW"}')
    const res = await classifyAgentAutoReviewRequest({
      args: {
        toolCallId: 'call-1',
        target: { action: 'run_terminal_command', arguments: { fields: { command: { kind: { case: 'stringValue', value: 'npm test' } } } } },
        conversationContext: [{ role: 'user', content: 'run tests' }],
      },
      mode: 'enforce',
      workspacePaths: ['/tmp/project'],
    } as never)
    expect(mockedComplete).toHaveBeenCalledWith(expect.objectContaining({
      endpoint: 'classifyAgentAutoReview',
      preferredModelId: 'ollama-cloud-deepseek-v4.1-flash',
    }))
    expect(res.result?.result.case).toBe('success')
    if (res.result?.result.case !== 'success')
      throw new Error('expected success')
    expect(res.result.result.value.decision).toBe(SmartModeClassifierDecision.ALLOW)
    const userPrompt = mockedComplete.mock.calls[0]?.[0].userPrompt ?? ''
    expect(userPrompt).toContain('npm test')
    expect(userPrompt).toContain('run tests')
  })

  it('returns BLOCK with reason from the classifier model reply', async () => {
    useProviders([model('ollama-cloud-deepseek-v4.1-flash', { defaultOn: true })])
    mockedComplete.mockResolvedValue('{"decision":"BLOCK","reason":"deletes files outside workspace"}')
    const res = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-2', target: { action: 'delete_file', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(res.result?.result.case).toBe('success')
    if (res.result?.result.case !== 'success')
      throw new Error('expected success')
    expect(res.result.result.value.decision).toBe(SmartModeClassifierDecision.BLOCK)
    expect(res.result.result.value.blockReason).toBe('deletes files outside workspace')
  })

  it('fails closed with an error result when the model reply is invalid or throws', async () => {
    useProviders([model('ollama-cloud-deepseek-v4.1-flash', { defaultOn: true })])
    mockedComplete.mockResolvedValue('not json')
    const invalid = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-3', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(invalid.result?.result.case).toBe('error')

    mockedComplete.mockRejectedValue(new Error('provider down'))
    const failed = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-4', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(failed.result?.result.case).toBe('error')
    if (failed.result?.result.case !== 'error')
      throw new Error('expected error')
    expect(failed.result.result.value.error).toContain('provider down')
  })

  it('returns an error result when no providers are configured', async () => {
    useProviders([])
    const res = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-5', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(res.result?.result.case).toBe('error')
    expect(mockedComplete).not.toHaveBeenCalled()
  })
})

describe('decision models via System One', () => {
  function useClef(): void {
    useProviders([{
      id: 'ollama-cloud-clef:27b',
      apiModel: 'clef:27b',
      displayName: 'clef:27b',
      thinking: false,
      contextTokenLimit: 131072,
      defaultOn: true,
    }])
  }

  function stubMediaResponse(status: number, body: unknown): void {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })))
  }

  it('calls /v1/systemone with a typed choice question and maps allow/block', async () => {
    useClef()
    const calls: Array<{ url: string, body: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ url: String(url), body })
      const command = String((body.state as { arguments?: { command?: string } })?.arguments?.command ?? '')
      const choice = command.includes('rm -rf') ? 'block' : 'allow'
      return new Response(JSON.stringify({
        model: 'clef:27b',
        answers: { decision: { type: 'choice', choice, confidence: 0.95, probabilities: { allow: 0.98, block: 0.02 } } },
        usage: { input_tokens: 200, output_tokens: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))

    const allow = await classifyAgentAutoReviewRequest({
      args: {
        toolCallId: 'call-decision-1',
        target: { action: 'run_terminal_command', arguments: { fields: { command: { kind: { case: 'stringValue', value: 'npm test' } } } } },
        conversationContext: [{ role: 'user', content: 'run tests' }],
      },
      workspacePaths: ['/tmp/project'],
    } as never)
    expect(allow.result?.result.case).toBe('success')
    if (allow.result?.result.case !== 'success')
      throw new Error('expected success')
    expect(allow.result.result.value.decision).toBe(SmartModeClassifierDecision.ALLOW)
    expect(calls[0]?.url).toMatch(/\/systemone$/)
    expect(calls[0]?.body.model).toBe('clef:27b')
    const question = (calls[0]?.body.questions as Record<string, { type: string, criteria: Record<string, string> }>).decision
    expect(question.type).toBe('choice')
    expect(Object.keys(question.criteria)).toEqual(['allow', 'block'])
    expect((calls[0]?.body.state as { arguments?: { command?: string } }).arguments?.command).toBe('npm test')

    const blocked = await classifyAgentAutoReviewRequest({
      args: {
        toolCallId: 'call-decision-2',
        target: { action: 'run_terminal_command', arguments: { fields: { command: { kind: { case: 'stringValue', value: 'rm -rf ~/Library' } } } } },
        conversationContext: [],
      },
      workspacePaths: [],
    } as never)
    expect(blocked.result?.result.case).toBe('success')
    if (blocked.result?.result.case !== 'success')
      throw new Error('expected success')
    expect(blocked.result.result.value.decision).toBe(SmartModeClassifierDecision.BLOCK)
    expect(blocked.result.result.value.blockReason).toBeTruthy()
    expect(mockedComplete).not.toHaveBeenCalled()
  })

  it('returns an error result when System One answers non-2xx or has no usable choice', async () => {
    useClef()
    stubMediaResponse(402, { error: 'cloud model requires usage credits' })
    const failed = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-decision-3', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(failed.result?.result.case).toBe('error')
    if (failed.result?.result.case !== 'error')
      throw new Error('expected error')
    expect(failed.result.result.value.error).toContain('usage credits')

    stubMediaResponse(200, { model: 'clef:27b', answers: {} })
    const missing = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-decision-4', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(missing.result?.result.case).toBe('error')
  })
})

describe('classifier custom endpoint, probe and verification', () => {
  it('exposes mode and effective endpoint in resolveAutoReviewModel, honoring a saved endpoint', async () => {
    useProviders([{
      id: 'ollama-cloud-clef:27b',
      apiModel: 'clef:27b',
      displayName: 'clef:27b',
      thinking: false,
      contextTokenLimit: 131072,
      defaultOn: true,
    }])
    const before = resolveAutoReviewModel()
    expect(before.mode).toBe('decision')
    expect(before.endpoint).toBe('')
    expect(before.effectiveEndpoint).toMatch(/\/v1\/systemone$/)
    await setAutoReviewModel('ollama-cloud-clef:27b', 'https://gateway.example/systemone')
    const configured = resolveAutoReviewModel()
    expect(configured.endpoint).toBe('https://gateway.example/systemone')
    expect(configured.effectiveEndpoint).toBe('https://gateway.example/systemone')
    await expect(setAutoReviewModel('ollama-cloud-clef:27b', 'not a url')).rejects.toThrow(/valid http/)
  })

  it('probes a decision model through a custom System One endpoint and marks the pair verified', async () => {
    useProviders([{
      id: 'ollama-cloud-clef:27b',
      apiModel: 'clef:27b',
      displayName: 'clef:27b',
      thinking: false,
      contextTokenLimit: 131072,
      defaultOn: true,
    }])
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url))
      return new Response(JSON.stringify({
        model: 'clef:27b',
        answers: { decision: { type: 'choice', choice: 'allow', confidence: 0.9 } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const probe = await runAutoReviewProbe('ollama-cloud-clef:27b', 'https://gateway.example/custom')
    expect(probe.ok).toBe(true)
    expect(probe.mode).toBe('decision')
    expect(probe.decision).toBe('ALLOW')
    expect(urls[0]).toBe('https://gateway.example/custom/v1/systemone')
    expect(isAutoReviewPairVerified('ollama-cloud-clef:27b', 'https://gateway.example/custom')).toBe(true)
    expect(isAutoReviewPairVerified('ollama-cloud-clef:27b', 'https://other.example/custom')).toBe(false)
    expect(isAutoReviewPairVerified('ollama-cloud-clef:27b')).toBe(false)
  })

  it('probes a chat model through a custom /chat/completions endpoint', async () => {
    useProviders([{
      id: 'ollama-cloud-deepseek-v4.1-flash',
      apiModel: 'deepseek-v4.1-flash',
      displayName: 'deepseek-v4.1-flash',
      thinking: false,
      contextTokenLimit: 131072,
      defaultOn: true,
    }])
    const calls: Array<{ url: string, body: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"decision":"BLOCK","reason":"too risky"}' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const probe = await runAutoReviewProbe('ollama-cloud-deepseek-v4.1-flash', 'https://gateway.example/v1')
    expect(probe.ok).toBe(true)
    expect(probe.mode).toBe('chat')
    expect(probe.decision).toBe('BLOCK')
    expect(probe.reason).toBe('too risky')
    expect(calls[0]?.url).toBe('https://gateway.example/v1/chat/completions')
    expect(calls[0]?.body.model).toBe('deepseek-v4.1-flash')
    expect(isAutoReviewPairVerified('ollama-cloud-deepseek-v4.1-flash', 'https://gateway.example/v1')).toBe(true)
  })

  it('does not verify a pair when the probe fails and uses a saved chat endpoint for classification', async () => {
    useProviders([{
      id: 'ollama-cloud-deepseek-v4.1-flash',
      apiModel: 'deepseek-v4.1-flash',
      displayName: 'deepseek-v4.1-flash',
      thinking: false,
      contextTokenLimit: 131072,
      defaultOn: true,
    }])
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"bad gateway"}', { status: 502 })))
    const failed = await runAutoReviewProbe('ollama-cloud-deepseek-v4.1-flash', 'https://gateway.example/v1')
    expect(failed.ok).toBe(false)
    expect(failed.error).toMatch(/502|bad gateway/)
    expect(isAutoReviewPairVerified('ollama-cloud-deepseek-v4.1-flash', 'https://gateway.example/v1')).toBe(false)

    await setAutoReviewModel('ollama-cloud-deepseek-v4.1-flash', 'https://gateway.example/v1')
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toBe('https://gateway.example/v1/chat/completions')
      expect(JSON.parse(String(init?.body ?? '{}')).model).toBe('deepseek-v4.1-flash')
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"decision":"ALLOW"}' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const res = await classifyAgentAutoReviewRequest({
      args: { toolCallId: 'call-custom-chat', target: { action: 'run_terminal_command', arguments: { fields: {} } }, conversationContext: [] },
      workspacePaths: [],
    } as never)
    expect(res.result?.result.case).toBe('success')
    if (res.result?.result.case !== 'success')
      throw new Error('expected success')
    expect(res.result.result.value.decision).toBe(SmartModeClassifierDecision.ALLOW)
    expect(mockedComplete).not.toHaveBeenCalled()
  })
})
