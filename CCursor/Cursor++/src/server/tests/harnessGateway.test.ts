import type { FastifyInstance } from 'fastify'
import type { AddressInfo } from 'node:net'
import type { ProviderRuntime } from '../handlers/llm/providerRuntime'
import type { LLMStreamEvent, LLMStreamRequest, LLMUsage } from '../handlers/llm/types'
import type { GatewayWire } from '../services/harness/gateway/types'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { transformMessages } from '../handlers/llm/transformMessages'
import {
  gatewaySessionKey,
  getGatewayRun,
  getGatewayUsage,
  recordGatewayUsage,
  redactGatewayToken,
  registerGatewayRun,
  registerHarnessGatewayRoutes,
  resetGatewayForTests,
  setGatewayRuntimeResolverForTests,
  unregisterGatewayRun,
} from '../services/harness/gateway'
import { prepareReplayedThinking } from '../services/harness/gateway/routes'
import { anthropicWire } from '../services/harness/gateway/wireAnthropic'
import { openAiChatWire } from '../services/harness/gateway/wireOpenAiChat'
import { openAiResponsesWire } from '../services/harness/gateway/wireOpenAiResponses'

const TOKEN = 'run-token-123'
const USAGE: LLMUsage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 90, cacheWriteTokens: 7, promptTokens: 107 }
const CTX = { model: 'client-model' }
const PNG_URL = 'data:image/png;base64,AAAA'

const PATCH = '*** Begin Patch\n*** Add File: a.txt\n+hi "there"\n*** End Patch'
const CODEX_TOOLS = [
  { type: 'custom', name: 'apply_patch', description: 'Edit files', format: { type: 'grammar', syntax: 'lark', definition: 'start: x' } },
  { type: 'namespace', name: 'goals', tools: [{ type: 'function', name: 'get_goal', description: 'Goal', parameters: { type: 'object' } }] },
  { type: 'web_search' },
]

const SCRIPT: LLMStreamEvent[] = [
  { type: 'thinking_delta', text: 'hmm' },
  { type: 'thinking_done', signature: 'sig-1' },
  { type: 'text_delta', text: 'Hel' },
  { type: 'text_delta', text: 'lo' },
  { type: 'tool_use_start', id: 'toolu_1', name: 'read' },
  { type: 'tool_use_delta', id: 'toolu_1', input: '{"path":' },
  { type: 'tool_use_delta', id: 'toolu_1', input: '"a.ts"}' },
  { type: 'tool_use_done', id: 'toolu_1' },
  { type: 'done', usage: USAGE, stopReason: 'tool_use' },
]

async function* play(events: LLMStreamEvent[], error?: Error): AsyncGenerator<LLMStreamEvent> {
  yield* events
  if (error)
    throw error
}

interface Frame { event?: string, data: any }

function parseSse(text: string): Frame[] {
  return text.split('\n\n').filter(block => block && !block.startsWith(':')).map((block) => {
    const lines = block.split('\n')
    const data = lines.find(line => line.startsWith('data: '))!.slice(6)
    return {
      event: lines.find(line => line.startsWith('event: '))?.slice(7),
      data: data === '[DONE]' ? data : JSON.parse(data),
    }
  })
}

async function encode(wire: GatewayWire, events: LLMStreamEvent[], error?: Error): Promise<Frame[]> {
  let text = ''
  for await (const frame of wire.encodeStream(play(events, error), CTX))
    text += frame
  return parseSse(text)
}

const named = (frames: Frame[], event: string): any[] => frames.filter(f => f.event === event).map(f => f.data)

/** Two parallel calls the way OpenAI Chat reports them: every tool_use_done arrives at the end. */
const PARALLEL: LLMStreamEvent[] = [
  { type: 'tool_use_start', id: 'a', name: 'one' },
  { type: 'tool_use_delta', id: 'a', input: '{"x":' },
  { type: 'tool_use_start', id: 'b', name: 'two' },
  { type: 'tool_use_delta', id: 'b', input: '{"y":2}' },
  { type: 'tool_use_delta', id: 'a', input: '1}' },
  { type: 'tool_use_done', id: 'a', arguments: '{"x":1}' },
  { type: 'tool_use_done', id: 'b', arguments: '{"y":2}' },
  { type: 'done', usage: USAGE, stopReason: 'tool_use' },
]

afterEach(() => {
  resetGatewayForTests()
  setGatewayRuntimeResolverForTests(null)
})

describe('run registry', () => {
  it('registers, reads and unregisters runs', () => {
    registerGatewayRun(TOKEN, { modelId: 'm' })
    expect(getGatewayRun(TOKEN)).toEqual({ modelId: 'm' })
    unregisterGatewayRun(TOKEN)
    expect(getGatewayRun(TOKEN)).toBeUndefined()
  })

  it('keeps the last usage and accumulates totals', () => {
    registerGatewayRun(TOKEN, { modelId: 'm' })
    expect(getGatewayUsage(TOKEN).last).toBeNull()
    recordGatewayUsage(TOKEN, USAGE)
    const last = { inputTokens: 1, outputTokens: 2 }
    recordGatewayUsage(TOKEN, last)
    expect(getGatewayUsage(TOKEN)).toEqual({
      last,
      total: { inputTokens: 11, outputTokens: 7, cacheReadTokens: 90, cacheWriteTokens: 7, calls: 2 },
    })
  })

  it('ignores usage for unknown tokens', () => {
    recordGatewayUsage('nope', USAGE)
    expect(getGatewayUsage('nope')).toMatchObject({ last: null, total: { calls: 0 } })
  })
})

describe('anthropic wire', () => {
  it('decodes system, text, tool calls, tool results, images and tools', () => {
    const { messages, tools } = anthropicWire.decode({
      system: [
        { type: 'text', text: 'x-anthropic-billing-header: cch=abc;' },
        { type: 'text', text: 'Be nice' },
        { type: 'text', text: 'Be brief' },
      ],
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: [
          { type: 'thinking', thinking: 'plan', signature: 'sig' },
          { type: 'text', text: 'reading' },
          { type: 'tool_use', id: 't1', name: 'read', input: { path: 'a' } },
        ] },
        { role: 'user', content: [
          { type: 'tool_result', tool_use_id: 't1', is_error: true, content: [
            { type: 'text', text: 'boom' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } },
          ] },
          { type: 'text', text: 'look' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'CCCC' } },
        ] },
      ],
      tools: [
        { name: 'read', description: 'Read', input_schema: { type: 'object' } },
        { type: 'web_search_20250305', name: 'web_search' },
      ],
    })
    expect(messages).toEqual([
      { role: 'system', content: 'Be nice\n\nBe brief' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [
        { type: 'thinking', text: 'plan', signature: 'sig' },
        { type: 'text', text: 'reading' },
        { type: 'tool_use', id: 't1', name: 'read', input: { path: 'a' } },
      ] },
      { role: 'tool', toolCallId: 't1', toolName: 'read', content: 'boom', isError: true },
      { role: 'user', content: [
        { type: 'image', mimeType: 'image/png', data: 'BBBB' },
        { type: 'text', text: 'look' },
        { type: 'image', mimeType: 'image/jpeg', data: 'CCCC' },
      ] },
    ])
    expect(tools).toEqual([{ name: 'read', description: 'Read', inputSchema: { type: 'object' } }])
  })

  it('accepts a string system prompt and rejects malformed bodies', () => {
    expect(anthropicWire.decode({ system: 'sys', messages: [{ role: 'user', content: 'x' }] }).messages[0]).toEqual({ role: 'system', content: 'sys' })
    for (const body of [undefined, null, 'x', [], {}, { messages: 'x' }, { messages: [] }])
      expect(() => anthropicWire.decode(body)).toThrow()
  })

  it('streams thinking, text and tool calls', async () => {
    const frames = await encode(anthropicWire, SCRIPT)
    expect(frames.every(f => f.event === f.data.type)).toBe(true)
    expect(frames.map(f => f.event)).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    expect(frames[0].data.message).toMatchObject({ type: 'message', role: 'assistant', model: 'client-model', content: [], stop_reason: null })
    expect(frames[0].data.message.id).toMatch(/^msg_/)
    expect(named(frames, 'content_block_delta').map(d => [d.index, d.delta])).toEqual([
      [0, { type: 'thinking_delta', thinking: 'hmm' }],
      [0, { type: 'signature_delta', signature: 'sig-1' }],
      [1, { type: 'text_delta', text: 'Hel' }],
      [1, { type: 'text_delta', text: 'lo' }],
      [2, { type: 'input_json_delta', partial_json: '{"path":' }],
      [2, { type: 'input_json_delta', partial_json: '"a.ts"}' }],
    ])
    expect(named(frames, 'content_block_start')[2].content_block).toEqual({ type: 'tool_use', id: 'toolu_1', name: 'read', input: {} })
    expect(named(frames, 'message_delta')[0]).toMatchObject({
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { input_tokens: 10, cache_creation_input_tokens: 7, cache_read_input_tokens: 90, output_tokens: 5 },
    })
  })

  it('never overlaps content blocks when parallel calls interleave', async () => {
    const frames = await encode(anthropicWire, PARALLEL)
    let open: number | null = null
    const args: Record<number, string> = {}
    for (const { event, data } of frames) {
      if (event === 'content_block_start') {
        expect(open).toBeNull()
        open = data.index
        args[data.index] = ''
      }
      else if (event === 'content_block_delta') {
        expect(data.index).toBe(open)
        args[data.index] += data.delta.partial_json
      }
      else if (event === 'content_block_stop') {
        open = null
      }
    }
    expect(args).toEqual({ 0: '{"x":1}', 1: '{"y":2}' })
  })

  it('keeps signature-only thinking and signs unsigned thinking with a placeholder', async () => {
    const frames = await encode(anthropicWire, [
      { type: 'thinking_done', signature: 'only-sig' },
      { type: 'thinking_delta', text: 'unsigned' },
      { type: 'text_delta', text: 'x' },
      { type: 'done', usage: USAGE, stopReason: 'end_turn' },
    ])
    const signatures = named(frames, 'content_block_delta').filter(d => d.delta.type === 'signature_delta').map(d => d.delta.signature)
    expect(signatures).toEqual(['only-sig', 'byok'])
  })

  it('emits an error event when the provider fails or stops early', async () => {
    const failed = await encode(anthropicWire, [{ type: 'text_delta', text: 'x' }], new Error('upstream died'))
    expect(failed.at(-1)).toEqual({ event: 'error', data: { type: 'error', error: { type: 'api_error', message: 'upstream died' } } })
    const truncated = await encode(anthropicWire, [{ type: 'text_delta', text: 'x' }])
    expect(truncated.at(-1)?.event).toBe('error')
  })

  it('builds a non-stream message', async () => {
    expect(await anthropicWire.encodeJson(play(SCRIPT), CTX)).toMatchObject({
      type: 'message',
      content: [
        { type: 'thinking', thinking: 'hmm', signature: 'sig-1' },
        { type: 'text', text: 'Hello' },
        { type: 'tool_use', id: 'toolu_1', name: 'read', input: { path: 'a.ts' } },
      ],
      stop_reason: 'tool_use',
      usage: { input_tokens: 10, output_tokens: 5 },
    })
  })
})

describe('openai chat wire', () => {
  it('decodes messages, tool calls, tool results and tools', () => {
    const { messages, tools } = openAiChatWire.decode({
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'developer', content: [{ type: 'text', text: 'dev' }] },
        { role: 'user', content: [
          { type: 'text', text: 'see' },
          { type: 'image_url', image_url: { url: PNG_URL } },
          { type: 'image_url', image_url: { url: 'https://example.com/a.png' } },
        ] },
        { role: 'assistant', content: null, tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'ls', arguments: '{"dir":"."}' } },
          { id: 'c2', type: 'function', function: { name: 'pwd', arguments: 'not json' } },
        ] },
        { role: 'tool', tool_call_id: 'c1', content: 'files' },
        { role: 'tool', tool_call_id: 'c2', content: [{ type: 'text', text: '/tmp' }] },
      ],
      tools: [{ type: 'function', function: { name: 'ls', description: 'List', parameters: { type: 'object' } } }, { type: 'other' }],
    })
    expect(messages).toEqual([
      { role: 'system', content: 'sys\n\ndev' },
      { role: 'user', content: [
        { type: 'text', text: 'see' },
        { type: 'image', mimeType: 'image/png', data: 'AAAA' },
        { type: 'text', text: '[image: https://example.com/a.png]' },
      ] },
      { role: 'assistant', content: [
        { type: 'tool_use', id: 'c1', name: 'ls', input: { dir: '.' } },
        { type: 'tool_use', id: 'c2', name: 'pwd', input: {} },
      ] },
      { role: 'tool', toolCallId: 'c1', toolName: 'ls', content: 'files' },
      { role: 'tool', toolCallId: 'c2', toolName: 'pwd', content: '/tmp' },
    ])
    expect(tools).toEqual([{ name: 'ls', description: 'List', inputSchema: { type: 'object' } }])
  })

  it('streams chunks, usage and [DONE]', async () => {
    const frames = await encode(openAiChatWire, SCRIPT)
    expect(frames.at(-1)?.data).toBe('[DONE]')
    const chunks = frames.slice(0, -1).map(f => f.data)
    expect(chunks.every(c => c.object === 'chat.completion.chunk')).toBe(true)
    const deltas = chunks.flatMap(c => c.choices.map((choice: any) => choice.delta))
    expect(deltas[0]).toMatchObject({ role: 'assistant' })
    expect(deltas.map(d => d.content ?? '').join('')).toBe('Hello')
    expect(deltas.map(d => d.reasoning_content ?? '').join('')).toBe('hmm')
    const calls = deltas.flatMap(d => d.tool_calls ?? [])
    expect(calls[0]).toEqual({ index: 0, id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '' } })
    expect(calls.map(c => c.function.arguments).join('')).toBe('{"path":"a.ts"}')
    expect(chunks.at(-2).choices[0].finish_reason).toBe('tool_calls')
    expect(chunks.at(-1)).toMatchObject({
      choices: [],
      usage: { prompt_tokens: 107, completion_tokens: 5, total_tokens: 112, prompt_tokens_details: { cached_tokens: 90 } },
    })
  })

  it('numbers parallel tool calls and fills in empty arguments', async () => {
    const frames = await encode(openAiChatWire, [
      { type: 'tool_use_start', id: 'a', name: 'one' },
      { type: 'tool_use_done', id: 'a' },
      { type: 'tool_use_start', id: 'b', name: 'two' },
      { type: 'tool_use_done', id: 'b', arguments: '{"y":2}' },
      { type: 'done', usage: USAGE, stopReason: 'tool_use' },
    ])
    const args: Record<number, string> = {}
    for (const call of frames.flatMap(f => f.data.choices?.[0]?.delta.tool_calls ?? []))
      args[call.index] = (args[call.index] ?? '') + call.function.arguments
    expect(args).toEqual({ 0: '{}', 1: '{"y":2}' })
  })

  it('builds a non-stream completion and reports truncation', async () => {
    expect(await openAiChatWire.encodeJson(play(SCRIPT), CTX)).toMatchObject({
      object: 'chat.completion',
      choices: [{ message: { content: 'Hello', tool_calls: [{ id: 'toolu_1' }] }, finish_reason: 'tool_calls' }],
    })
    const truncated = await openAiChatWire.encodeJson(play([{ type: 'done', usage: USAGE, stopReason: 'max_tokens' }]), CTX)
    expect(truncated).toMatchObject({ choices: [{ finish_reason: 'length' }] })
  })
})

describe('openai responses wire', () => {
  const BODY = {
    instructions: 'sys',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'perms' }] },
      { role: 'user', content: [{ type: 'input_text', text: 'go' }, { type: 'input_image', image_url: PNG_URL }] },
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'plan' }], encrypted_content: 'sig' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] },
      { type: 'function_call', call_id: 'c1', name: 'sh', arguments: '{"cmd":"ls"}' },
      { type: 'function_call', call_id: 'c2', name: 'sh', arguments: '{"cmd":"pwd"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'files' },
      { type: 'function_call_output', call_id: 'c2', output: [{ type: 'input_text', text: '/tmp' }, { type: 'input_image', image_url: PNG_URL }] },
      { type: 'message', role: 'developer', content: 'mode changed' },
    ],
    tools: [{ type: 'function', name: 'sh', description: 'Shell', parameters: { type: 'object' } }, { type: 'web_search' }],
  }

  it('decodes instructions and merges one round into one assistant message', () => {
    const { messages, tools } = openAiResponsesWire.decode(BODY)
    expect(messages).toEqual([
      { role: 'system', content: 'sys\n\nperms' },
      { role: 'user', content: [{ type: 'text', text: 'go' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }] },
      { role: 'assistant', content: [
        { type: 'thinking', text: 'plan', signature: 'sig' },
        { type: 'text', text: 'ok' },
        { type: 'tool_use', id: 'c1', name: 'sh', input: { cmd: 'ls' } },
        { type: 'tool_use', id: 'c2', name: 'sh', input: { cmd: 'pwd' } },
      ] },
      { role: 'tool', toolCallId: 'c1', toolName: 'sh', content: 'files' },
      { role: 'tool', toolCallId: 'c2', toolName: 'sh', content: '/tmp' },
      { role: 'user', content: [
        { type: 'image', mimeType: 'image/png', data: 'AAAA' },
        { type: 'text', text: '<system-message>\nmode changed\n</system-message>' },
      ] },
    ])
    expect(tools).toEqual([{ name: 'sh', description: 'Shell', inputSchema: { type: 'object' } }])
  })

  it('produces history that needs no repair by the provider codecs', () => {
    const { messages } = openAiResponsesWire.decode(BODY)
    expect(JSON.stringify(transformMessages(messages, 'openai-responses'))).not.toContain('interrupted')
  })

  it('accepts string input and rejects unusable bodies', () => {
    expect(openAiResponsesWire.decode({ input: 'hey' }).messages).toEqual([{ role: 'user', content: 'hey' }])
    expect(() => openAiResponsesWire.decode({})).toThrow()
    expect(() => openAiResponsesWire.decode({ input: 'hey', previous_response_id: 'resp_1' })).toThrow(/previous_response_id/)
  })

  it('streams items, usage and [DONE]', async () => {
    const frames = await encode(openAiResponsesWire, SCRIPT)
    expect(frames[0]).toMatchObject({ event: 'response.created', data: { response: { object: 'response', status: 'in_progress', output: [] } } })
    expect(named(frames, 'response.output_item.added').map(d => [d.output_index, d.item.type])).toEqual([[0, 'reasoning'], [1, 'message'], [2, 'function_call']])
    expect(named(frames, 'response.reasoning_summary_part.added')).toHaveLength(1)
    expect(named(frames, 'response.reasoning_summary_text.delta')[0]).toMatchObject({ delta: 'hmm', summary_index: 0 })
    expect(named(frames, 'response.output_text.delta').map(d => d.delta)).toEqual(['Hel', 'lo'])
    expect(named(frames, 'response.function_call_arguments.delta').map(d => d.delta).join('')).toBe('{"path":"a.ts"}')
    const items = named(frames, 'response.output_item.done').map(d => d.item)
    expect(items).toMatchObject([
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'hmm' }], encrypted_content: 'sig-1' },
      { type: 'message', status: 'completed', content: [{ type: 'output_text', text: 'Hello' }] },
      { type: 'function_call', call_id: 'toolu_1', name: 'read', arguments: '{"path":"a.ts"}' },
    ])
    expect(named(frames, 'response.function_call_arguments.delta')[0].item_id).toBe(items[2].id)
    const { response } = named(frames, 'response.completed')[0]
    expect(response).toMatchObject({
      status: 'completed',
      usage: { input_tokens: 107, input_tokens_details: { cached_tokens: 90 }, output_tokens: 5, total_tokens: 112 },
    })
    expect(response.output).toEqual(items)
    expect(response.id).toBe(frames[0].data.response.id)
    expect(frames.at(-1)?.data).toBe('[DONE]')
  })

  it('reports provider failures and builds non-stream responses', async () => {
    const failed = await encode(openAiResponsesWire, [{ type: 'text_delta', text: 'x' }], new Error('nope'))
    expect(failed.at(-1)).toMatchObject({
      event: 'response.failed',
      data: { response: { status: 'failed', error: { code: 'server_error', message: 'nope' } } },
    })
    expect(await openAiResponsesWire.encodeJson(play(SCRIPT), CTX)).toMatchObject({
      object: 'response',
      status: 'completed',
      output: [{ type: 'reasoning' }, { type: 'message' }, { type: 'function_call' }],
    })
  })
})

describe('openai responses custom and namespaced tools', () => {
  it('offers them to the provider as functions and maps earlier calls to the same names', () => {
    const { messages, tools } = openAiResponsesWire.decode({
      tools: CODEX_TOOLS,
      input: [
        { role: 'user', content: 'go' },
        { type: 'custom_tool_call', call_id: 'p1', name: 'apply_patch', input: PATCH },
        { type: 'function_call', call_id: 'g1', name: 'get_goal', namespace: 'goals', arguments: '{}' },
        { type: 'custom_tool_call_output', call_id: 'p1', output: 'Success' },
        { type: 'function_call_output', call_id: 'g1', output: 'none' },
      ],
    })
    expect(tools[0]).toMatchObject({ name: 'apply_patch', inputSchema: { properties: { input: { type: 'string' } }, required: ['input'] } })
    expect(tools[0].description).toContain('start: x')
    expect(tools[1]).toEqual({ name: 'goals__get_goal', description: 'Goal', inputSchema: { type: 'object' } })
    expect(messages.slice(1)).toEqual([
      { role: 'assistant', content: [
        { type: 'tool_use', id: 'p1', name: 'apply_patch', input: { input: PATCH } },
        { type: 'tool_use', id: 'g1', name: 'goals__get_goal', input: {} },
      ] },
      { role: 'tool', toolCallId: 'p1', toolName: 'apply_patch', content: 'Success' },
      { role: 'tool', toolCallId: 'g1', toolName: 'goals__get_goal', content: 'none' },
    ])
  })

  it('keeps long and clashing namespaced names unique and within the limit', () => {
    const fn = (name: string): unknown => ({ type: 'function', name })
    const long = 'x'.repeat(70)
    const { tools, toolCalls } = openAiResponsesWire.decode({ input: 'hi', tools: [
      fn('a__b'),
      { type: 'namespace', name: 'a', tools: [fn('b')] },
      { type: 'namespace', name: 'n', tools: [fn(`${long}1`), fn(`${long}2`)] },
    ] })
    const names = tools.map(t => t.name)
    expect(new Set(names).size).toBe(4)
    expect(Math.max(...names.map(n => n.length))).toBeLessThanOrEqual(64)
    expect(toolCalls?.get(names[1])).toEqual({ name: 'b', namespace: 'a' })
    expect(toolCalls?.get(names[3])).toEqual({ name: `${long}2`, namespace: 'n' })
  })

  it('streams custom input as one delta and passes unexpected arguments through', async () => {
    const ctx = { ...CTX, toolCalls: openAiResponsesWire.decode({ input: 'hi', tools: CODEX_TOOLS }).toolCalls }
    const call = (args: string): LLMStreamEvent[] => [
      { type: 'tool_use_start', id: 'p1', name: 'apply_patch' },
      { type: 'tool_use_delta', id: 'p1', input: args.slice(0, 9) },
      { type: 'tool_use_delta', id: 'p1', input: args.slice(9) },
      { type: 'tool_use_done', id: 'p1' },
      { type: 'done', usage: USAGE, stopReason: 'tool_use' },
    ]
    let text = ''
    for await (const frame of openAiResponsesWire.encodeStream(play(call(JSON.stringify({ input: PATCH }))), ctx))
      text += frame
    const frames = parseSse(text)
    expect(named(frames, 'response.output_item.added')[0].item).toMatchObject({ type: 'custom_tool_call', input: '' })
    expect(named(frames, 'response.custom_tool_call_input.delta').map(d => d.delta)).toEqual([PATCH])
    expect(named(frames, 'response.custom_tool_call_input.done')[0].input).toBe(PATCH)
    expect(text).not.toContain('function_call_arguments')
    expect(await openAiResponsesWire.encodeJson(play(call('{"patch":"x"}')), ctx)).toMatchObject({
      output: [{ type: 'custom_tool_call', input: '{"patch":"x"}' }],
    })
  })
})

describe('replayed thinking', () => {
  const replay = (signature: string, providerType: string): unknown =>
    prepareReplayedThinking(
      [{ role: 'assistant', content: [{ type: 'thinking', text: 't', signature }] }],
      { providerType, model: 'm' } as Pick<ProviderRuntime, 'providerType' | 'model'>,
    )[0]?.content

  it('keeps only signatures the target provider can verify', () => {
    expect(replay('sig', 'anthropic')).toEqual([{ type: 'thinking', text: 't', signature: 'sig', sourceModel: 'anthropic:m' }])
    expect(replay('byok', 'anthropic')).toEqual([{ type: 'thinking', text: 't' }])
    expect(replay('{"type":"reasoning"}', 'anthropic')).toEqual([{ type: 'thinking', text: 't' }])
    expect(replay('{"type":"reasoning"}', 'openai-responses')).toMatchObject([{ signature: '{"type":"reasoning"}' }])
    expect(replay('sig', 'openai-chat')).toBeUndefined()
  })
})

describe('gateway routes', () => {
  let server: FastifyInstance | undefined
  const requests: LLMStreamRequest[] = []

  function setup(stream: (request: LLMStreamRequest) => AsyncIterable<LLMStreamEvent>, overrides: Partial<ProviderRuntime> = {}, name = 'fake'): FastifyInstance {
    setGatewayRuntimeResolverForTests(() => ({
      provider: {
        name,
        stream: (request: LLMStreamRequest) => {
          requests.push(request)
          return stream(request)
        },
      },
      providerType: 'anthropic',
      model: 'api-model',
      thinking: false,
      maxOutputTokens: 4096,
      ...overrides,
    } as unknown as ProviderRuntime))
    server = Fastify()
    registerHarnessGatewayRoutes(server)
    return server
  }

  afterEach(async () => {
    requests.length = 0
    await server?.close()
    server = undefined
  })

  const MESSAGES = { model: 'm', stream: true, messages: [{ role: 'user', content: 'hi' }] }
  const ENDPOINTS: Array<[string, Record<string, unknown>, string[]]> = [
    ['anthropic/v1/messages', MESSAGES, ['event: message_start', 'event: message_stop']],
    ['anthropic/messages', MESSAGES, ['event: message_start']],
    ['openai/v1/chat/completions', MESSAGES, ['chat.completion.chunk', 'data: [DONE]']],
    ['openai/chat/completions', MESSAGES, ['chat.completion.chunk']],
    ['openai/v1/responses', { model: 'm', stream: true, input: 'hi' }, ['event: response.created', 'event: response.completed']],
    ['openai/responses', { model: 'm', stream: true, input: 'hi' }, ['event: response.created']],
  ]

  it.each(ENDPOINTS)('streams %s and records usage', async (path, payload, expected) => {
    const app = setup(() => play(SCRIPT))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const res = await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/${path}`, payload })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    for (const text of expected)
      expect(res.body).toContain(text)
    expect(getGatewayUsage(TOKEN).last).toEqual(USAGE)
    expect(getGatewayUsage(TOKEN).total.calls).toBe(1)
    expect(requests[0]).toEqual({ origin: 'gateway', model: 'api-model', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4096, thinking: false })
  })

  it('returns JSON when streaming is not requested', async () => {
    const app = setup(() => play(SCRIPT))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const res = await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/anthropic/v1/messages`, payload: { ...MESSAGES, stream: false } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ type: 'message', model: 'm', stop_reason: 'tool_use' })
    expect(getGatewayUsage(TOKEN).last).toEqual(USAGE)
  })

  it('applies run overrides and default thinking levels', async () => {
    const app = setup(() => play(SCRIPT))
    const url = `/harness-gateway/${TOKEN}/anthropic/v1/messages`
    registerGatewayRun(TOKEN, { modelId: 'fake', thinking: true, maxTokens: 99, conversationId: 'conv' })
    await app.inject({ method: 'POST', url, payload: MESSAGES })
    expect(requests[0]).toMatchObject({ thinking: true, thinkingLevel: 'high', maxTokens: 99, conversationId: 'conv' })
    registerGatewayRun(TOKEN, { modelId: 'fake', thinking: true, thinkingLevel: 'low', thinkingBudgetTokens: 2048 })
    await app.inject({ method: 'POST', url, payload: MESSAGES })
    expect(requests[1].thinkingLevel).toBe('low')
    expect(requests[1]).not.toHaveProperty('thinkingBudgetTokens')
  })

  it('gives claude-agent one session per run and never sends the token to other providers', async () => {
    const app = setup(() => play(SCRIPT), {}, 'claude-agent')
    const send = (token: string) => app.inject({ method: 'POST', url: `/harness-gateway/${token}/anthropic/v1/messages`, payload: MESSAGES })
    registerGatewayRun(TOKEN, { modelId: 'fake', conversationId: 'conv' })
    registerGatewayRun('other', { modelId: 'fake', conversationId: 'conv' })
    await send(TOKEN)
    await send(TOKEN)
    await send('other')
    expect(requests.map(r => r.conversationId)).toEqual([gatewaySessionKey(TOKEN), gatewaySessionKey(TOKEN), 'harness-gateway:other'])
    expect(getGatewayUsage(TOKEN).total).toMatchObject({ calls: 2, inputTokens: 20, outputTokens: 10 })
  })

  it('returns calls to Codex custom and namespaced tools in the shape Codex declared', async () => {
    const app = setup(() => play([
      { type: 'tool_use_start', id: 'p1', name: 'apply_patch' },
      { type: 'tool_use_done', id: 'p1', arguments: JSON.stringify({ input: PATCH }) },
      { type: 'tool_use_start', id: 'g1', name: 'goals__get_goal' },
      { type: 'tool_use_done', id: 'g1', arguments: '{}' },
      { type: 'done', usage: USAGE, stopReason: 'tool_use' },
    ]))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const res = await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/openai/responses`, payload: { input: 'hi', stream: true, tools: CODEX_TOOLS } })
    expect(requests[0].tools?.map(t => t.name)).toEqual(['apply_patch', 'goals__get_goal'])
    expect(named(parseSse(res.body), 'response.output_item.done').map(d => d.item)).toMatchObject([
      { type: 'custom_tool_call', call_id: 'p1', name: 'apply_patch', input: PATCH },
      { type: 'function_call', call_id: 'g1', name: 'get_goal', namespace: 'goals', arguments: '{}' },
    ])
  })

  it('rejects unknown tokens, endpoints and malformed bodies', async () => {
    const app = setup(() => play(SCRIPT))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const unknown = await app.inject({ method: 'POST', url: '/harness-gateway/nope/anthropic/v1/messages', payload: MESSAGES })
    expect([unknown.statusCode, unknown.json()]).toEqual([404, { error: 'Unknown harness gateway token' }])
    const endpoint = await app.inject({ method: 'GET', url: `/harness-gateway/${TOKEN}/openai/v1/models` })
    expect(endpoint.statusCode).toBe(404)

    const url = `/harness-gateway/${TOKEN}/anthropic/v1/messages`
    const noBody = await app.inject({ method: 'POST', url })
    expect([noBody.statusCode, noBody.json().error.type]).toEqual([400, 'invalid_request_error'])
    const badJson = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: '{oops' })
    expect([badJson.statusCode, badJson.json().type]).toEqual([400, 'error'])
    expect(requests).toHaveLength(0)
  })

  it('keeps the HTTP status of failures before the first event', async () => {
    const app = setup(() => play([], Object.assign(new Error('slow down'), { status: 429 })))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const res = await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/anthropic/v1/messages`, payload: MESSAGES })
    expect([res.statusCode, res.json()]).toEqual([429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }])
  })

  it('reports later failures in-stream', async () => {
    const app = setup(() => play([{ type: 'text_delta', text: 'x' }], new Error('died')))
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    const res = await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/openai/v1/responses`, payload: { input: 'hi', stream: true } })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('event: response.failed')
    expect(getGatewayUsage(TOKEN).last).toBeNull()
  })

  it('drains the provider after done', async () => {
    let cleanedUp = false
    const app = setup(async function* () {
      yield* SCRIPT
      cleanedUp = true
    })
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    await app.inject({ method: 'POST', url: `/harness-gateway/${TOKEN}/anthropic/v1/messages`, payload: MESSAGES })
    expect(cleanedUp).toBe(true)
  })

  it('streams incrementally over a socket and stops the provider on disconnect', async () => {
    let release = (): void => {}
    let stopped = false
    const app = setup(async function* () {
      try {
        yield { type: 'text_delta', text: 'first' }
        await new Promise<void>(resolve => release = resolve)
        yield { type: 'text_delta', text: 'second' }
        yield { type: 'done', usage: USAGE, stopReason: 'end_turn' }
      }
      finally {
        stopped = true
      }
    })
    registerGatewayRun(TOKEN, { modelId: 'fake' })
    await app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = app.server.address() as AddressInfo
    const abort = new AbortController()
    const res = await fetch(`http://127.0.0.1:${port}/harness-gateway/${TOKEN}/openai/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(MESSAGES),
      signal: abort.signal,
    })
    const reader = res.body!.getReader()
    let seen = ''
    while (!seen.includes('first'))
      seen += new TextDecoder().decode((await reader.read()).value)
    expect(seen).not.toContain('second')

    abort.abort()
    await vi.waitFor(async () => {
      const open = await new Promise<number>(resolve => app.server.getConnections((_err, count) => resolve(count)))
      expect(open).toBe(0)
    })
    release()
    await vi.waitFor(() => expect(stopped).toBe(true))
    expect(getGatewayUsage(TOKEN).last).toBeNull()
  })

  it('redacts the token from logged URLs', () => {
    expect(redactGatewayToken(`/harness-gateway/${TOKEN}/anthropic/v1/messages?beta=true`)).toBe('/harness-gateway/***/anthropic/v1/messages?beta=true')
    expect(redactGatewayToken('/ccursor/harness')).toBe('/ccursor/harness')
  })
})
