import type { LLMStreamEvent } from '../handlers/llm/types'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  InferenceContentPartsSchema,
  InferenceCoreMessageSchema,
  InferenceMessageRole,
  InferenceStreamRequestSchema,
  InferenceToolResultContentSchema,
} from '../gen/aiserver_v1_pb'
import {
  buildInvocationFrames,
  buildPromptModelMetadata,
  toLLMMessages,
  toLLMTools,
} from '../services/harness/inferenceTranslate'

/**
 * InferenceService translator — pure request/response mapping and the five documented traps.
 */

function collect(events: LLMStreamEvent[]) {
  return [...buildInvocationFrames('inv-1', events, { model: 'claude-sonnet-4', maxTokens: 200000 })]
}

describe('buildPromptModelMetadata', () => {
  it('maps the resolved protocol to a valid vendor + promptVersion', () => {
    const meta = buildPromptModelMetadata('claude-sonnet-4')
    expect(['anthropic', 'openai', 'google', 'xai', 'zai', 'cursor', 'unknown']).toContain(meta.vendor)
    expect(['dsv3-1018', 'dsv3-1205', 'cursor-0226', 'latest', 'gpt5-codex', 'codex-cloud', 'haiku']).toContain(meta.promptVersion)
    expect(meta.agentTokenLimit).toBeGreaterThan(0)
  })

  it('maps anthropic models to vendor anthropic', () => {
    expect(buildPromptModelMetadata('claude-sonnet-4').vendor).toBe('anthropic')
  })

  it('maps gemini models to vendor google', () => {
    expect(buildPromptModelMetadata('gemini-3.1-pro-preview').vendor).toBe('google')
  })

  it('ships per-mode tool decisions so Plan/Ask/Debug turns can run on the local loop', () => {
    const meta = buildPromptModelMetadata('claude-sonnet-4')
    expect(meta.agentModeConfigs.map(row => row.modeId)).toEqual(
      ['agent', 'chat', 'plan', 'debug', 'triage', 'multitask'],
    )
    expect(meta.agentModeConfigs.every(row => row.enableAskQuestionTool)).toBe(true)
    expect(meta.useNewPlanModePrompts).toBe(false)
    expect(meta.askQuestionConfig).toEqual({ toolName: 'AskQuestion', autoRejectFirst: false })
  })
})

describe('toLLMMessages', () => {
  it('maps system/user/assistant/tool roles and tool results', () => {
    const req = create(InferenceStreamRequestSchema, {
      messages: [
        create(InferenceCoreMessageSchema, { role: InferenceMessageRole.SYSTEM, content: { case: 'text', value: 'You are helpful' } }),
        create(InferenceCoreMessageSchema, { role: InferenceMessageRole.USER, content: { case: 'text', value: 'hi' } }),
        create(InferenceCoreMessageSchema, {
          role: InferenceMessageRole.ASSISTANT,
          content: { case: 'text', value: 'calling tool' },
          toolCalls: [{ toolCallId: 't1', toolName: 'Read', rawToolCallArgs: '{"path":"a.txt"}' }],
        }),
        create(InferenceCoreMessageSchema, {
          role: InferenceMessageRole.TOOL,
          content: {
            case: 'toolContent',
            value: create(InferenceToolResultContentSchema, {
              parts: [{ toolCallId: 't1', toolName: 'Read', isError: false }],
            }),
          },
        }),
      ],
    })
    const msgs = toLLMMessages(req)
    expect(msgs[0]).toMatchObject({ role: 'system' })
    expect(msgs[1]).toMatchObject({ role: 'user' })
    const assistant = msgs[2]!
    expect(assistant.role).toBe('assistant')
    expect(Array.isArray(assistant.content)).toBe(true)
    const toolUse = (assistant.content as any[]).find(b => b.type === 'tool_use')
    expect(toolUse).toMatchObject({ id: 't1', name: 'Read', input: { path: 'a.txt' } })
    expect(msgs[3]).toMatchObject({ role: 'tool', toolCallId: 't1' })
  })

  it('maps a parts message with text to user content', () => {
    const req = create(InferenceStreamRequestSchema, {
      messages: [
        create(InferenceCoreMessageSchema, {
          role: InferenceMessageRole.USER,
          content: {
            case: 'parts',
            value: create(InferenceContentPartsSchema, {
              parts: [{ part: { case: 'text', value: { text: 'part text' } } }],
            }),
          },
        }),
      ],
    })
    const msgs = toLLMMessages(req)
    expect(msgs[0]!.role).toBe('user')
    expect(JSON.stringify(msgs[0]!.content)).toContain('part text')
  })
})

describe('toLLMTools', () => {
  it('maps InferenceAgentTool to LLMTool with inputSchema from parameters', () => {
    const req = create(InferenceStreamRequestSchema, {
      tools: [{ name: 'Read', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } }],
    })
    const tools = toLLMTools(req)
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ name: 'Read', description: 'Read a file' })
    expect(tools[0]!.inputSchema).toMatchObject({ type: 'object' })
  })
})

describe('buildInvocationFrames (frame order + traps)', () => {
  const events: LLMStreamEvent[] = [
    { type: 'thinking_delta', text: 'hmm' },
    { type: 'thinking_done', signature: 'sig-xyz' },
    { type: 'text_delta', text: 'Hello ' },
    { type: 'text_delta', text: 'world' },
    { type: 'tool_use_start', id: 'tc1', name: 'Read' },
    { type: 'tool_use_delta', id: 'tc1', input: '{"path":' },
    { type: 'tool_use_done', id: 'tc1', arguments: '{"path":"a.txt"}' },
    { type: 'done', usage: { inputTokens: 10, outputTokens: 5 }, stopReason: 'tool_use' },
  ]

  it('emits invocationId first (trap 3)', () => {
    const frames = collect(events)
    expect(frames[0]!.response.case).toBe('invocationId')
    expect((frames[0]!.response.value as any).invocationId).toBe('inv-1')
  })

  it('never puts text in an isFinal frame, and always ends text with an empty isFinal frame (trap 1)', () => {
    const frames = collect(events)
    for (const f of frames) {
      if (f.response.case === 'textPart' && (f.response.value as any).isFinal)
        expect((f.response.value as any).text).toBe('')
    }
    const finalText = frames.filter(f => f.response.case === 'textPart' && (f.response.value as any).isFinal)
    expect(finalText).toHaveLength(1)
  })

  it('includes extendedUsage with outputTokens (trap 2)', () => {
    const frames = collect(events)
    const ext = frames.find(f => f.response.case === 'extendedUsage')
    expect(ext).toBeDefined()
    expect((ext!.response.value as any).outputTokens).toBe(5)
  })

  it('reports the full prompt context (including cache tokens), not only uncached input tokens', () => {
    const frames = collect([
      { type: 'text_delta', text: 'ok' },
      {
        type: 'done',
        usage: { inputTokens: 12, outputTokens: 30, promptTokens: 9_000, cacheReadTokens: 8_000, cacheWriteTokens: 988 },
        stopReason: 'end_turn',
      },
    ])
    const usage = frames.find(f => f.response.case === 'usage')!.response.value as any
    const ext = frames.find(f => f.response.case === 'extendedUsage')!.response.value as any
    expect(usage.promptTokens).toBe(9_000)
    expect(usage.totalTokens).toBe(9_030)
    // Matches the official server's extendedUsage: inputTokens is the full prompt size (cache included).
    expect(ext.inputTokens).toBe(9_000)
    expect(ext.cacheReadTokens).toBe(8_000)
    expect(ext.cacheWriteTokens).toBe(988)
    expect(ext.contextInputTokens).toBe(9_000)
  })

  it('streams one toolCallPart per start/delta/done with the same toolCallId, done isComplete (trap 4)', () => {
    const frames = collect(events)
    const toolFrames = frames.filter(f => f.response.case === 'toolCallPart')
    expect(toolFrames.length).toBeGreaterThanOrEqual(3)
    for (const f of toolFrames)
      expect((f.response.value as any).toolCallId).toBe('tc1')
    const done = toolFrames.find(f => (f.response.value as any).isComplete)
    expect(done).toBeDefined()
    expect((done!.response.value as any).args).toBe('{"path":"a.txt"}')
  })

  it('emits thinking_done with the preserved signature and isFinal', () => {
    const frames = collect(events)
    const t = frames.find(f => f.response.case === 'thinkingPart' && (f.response.value as any).isFinal)
    expect((t!.response.value as any).signature).toBe('sig-xyz')
  })

  it('emits responseInfo and ends after the final usage frames', () => {
    const frames = collect(events)
    const kinds = frames.map(f => f.response.case)
    expect(kinds).toContain('responseInfo')
    expect(kinds).toContain('usage')
    // responseInfo comes after extendedUsage
    expect(kinds.indexOf('responseInfo')).toBeGreaterThan(kinds.indexOf('extendedUsage'))
  })
})
