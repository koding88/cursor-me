import type { MessageInitShape } from '@bufbuild/protobuf'
import type { RunInferenceInvokeModel, RunInferenceInvokeModelSchema } from '../gen/aiserver_v1_pb'
import type { LLMMessage } from '../handlers/llm/types'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { create, toBinary } from '@bufbuild/protobuf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncCloudProvider } from '../cloud/models'
import { resetCapabilityResolverCacheForTests } from '../config/capabilityResolver'
import { resetCatalogCacheForTests, setCatalogForTests } from '../config/catalogStore'
import { resetCredentialsCacheForTests, saveCredential } from '../config/credentialsStore'
import { resetProvidersCacheForTests, setProvidersForTests } from '../config/providersStore'
import {
  InferenceMessageRole,
  InferenceStreamRequestSchema,
  RunInferenceClientMessageSchema,
} from '../gen/aiserver_v1_pb'
import { closeInferenceStream, openInferenceStream } from '../handlers/agent/inferenceSession'
import { appendMessage } from '../handlers/agent/session'
import {
  anthropicConversationCodec,
  encodeAnthropicRequestMessages,
  encodeGeminiRequestMessages,
  encodeOpenAIRequestMessages,
  encodeResponsesInput,
  openAIChatConversationCodec,
  openAIResponsesConversationCodec,
} from '../handlers/llm/conversationCodec'
import { resetProviderInstanceCache } from '../handlers/llm/providerRuntime'
import { transformMessages } from '../handlers/llm/transformMessages'
import { runInferenceSSE } from '../services/harness/inferenceRun'
import { toLLMMessages } from '../services/harness/inferenceTranslate'
import { streamModelForInvocation } from '../services/harness/providerStream'

// The OpenAI SDK gets its own fetch from createProxiedFetch, so stubbing the global one would not stop real requests.
const providerFetch = vi.hoisted(() => vi.fn())
vi.mock('../handlers/llm/proxyFetch', () => ({ createProxiedFetch: () => providerFetch }))

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const PNG_URL = `data:image/png;base64,${PNG}`
const VISION_MODEL = 'deepseek-v4.1-flash:1214'

type StreamRequestInit = MessageInitShape<typeof InferenceStreamRequestSchema>
type MessageInit = NonNullable<StreamRequestInit['messages']>[number]
type PartInit = { case: 'text', value: { text: string } }
  | { case: 'image', value: { data: string, mimeType?: string } }
  | { case: 'file', value: { data: string, mediaType: string, filename?: string } }

const text = (value: string): PartInit => ({ case: 'text', value: { text: value } })
const image = (data: string, mimeType?: string): PartInit => ({ case: 'image', value: { data, ...(mimeType ? { mimeType } : {}) } })

function user(...parts: PartInit[]): MessageInit {
  return { role: InferenceMessageRole.USER, content: { case: 'parts', value: { parts: parts.map(part => ({ part })) } } }
}

function call(...ids: string[]): MessageInit {
  return {
    role: InferenceMessageRole.ASSISTANT,
    content: { case: 'text', value: '' },
    toolCalls: ids.map(id => ({ toolCallId: id, toolName: 'Read', rawToolCallArgs: '{"path":"/tmp/a.png"}' })),
  }
}

/** The shape Cursor's agent host sends for a Read on an image: text in `result`, image in experimental_content. */
function toolResult(id: string, result: string | undefined, ...parts: PartInit[]): MessageInit {
  return {
    role: InferenceMessageRole.TOOL,
    content: {
      case: 'toolContent',
      value: {
        parts: [{
          toolCallId: id,
          toolName: 'Read',
          ...(result === undefined ? {} : { result: { kind: { case: 'stringValue' as const, value: result } } }),
          experimentalContent: parts.map(part => ({ part })),
        }],
      },
    },
  }
}

const translate = (...messages: MessageInit[]): LLMMessage[] => toLLMMessages(create(InferenceStreamRequestSchema, { messages }))

describe('route B: InferenceStreamRequest images', () => {
  it('turns a data URL image part into a bare-base64 image block next to the text', () => {
    expect(translate(user(text('look at this'), image(PNG_URL, 'image/png')))).toEqual([{
      role: 'user',
      content: [{ type: 'text', text: 'look at this' }, { type: 'image', mimeType: 'image/png', data: PNG }],
    }])
  })

  it.each([
    ['bare base64 with a declared type', PNG, 'image/webp', 'image/webp'],
    ['bare base64 without a type (sniffed)', `/9j/${PNG.slice(4)}`, undefined, 'image/jpeg'],
    ['data URL type wins over the declared one', `data:image/gif;base64,${PNG}`, 'image/png', 'image/gif'],
    ['image/jpg alias', PNG, 'image/jpg', 'image/jpeg'],
  ])('normalizes %s', (_name, data, mimeType, expected) => {
    const content = translate(user(image(data, mimeType)))[0]!.content
    expect(content).toEqual([{ type: 'image', mimeType: expected, data: data.replace(/^data:.*,/, '') }])
  })

  it('accepts line-wrapped and URL-safe base64', () => {
    const wrapped = PNG.replace(/(.{20})/g, '$1\n').replace(/\+/g, '-').replace(/\//g, '_')
    expect(translate(user(image(wrapped, 'image/png')))[0]!.content).toEqual([{ type: 'image', mimeType: 'image/png', data: PNG }])
  })

  it('leaves a note instead of an invalid block when the data is unusable', () => {
    expect(translate(user(text('a '), image('')))[0]!.content).toBe('a [unsupported image]')
    expect(translate(user(image('not base64!', 'image/png')))[0]!.content).toBe('[unsupported image]')
    expect(translate(user(image('https://x.test/a.png')))[0]!.content).toBe('[image: https://x.test/a.png]')
  })

  it('maps file parts: images become image blocks, the rest a file note', () => {
    expect(translate(user(
      { case: 'file', value: { data: PNG, mediaType: 'image/png' } },
      { case: 'file', value: { data: 'AAAA', mediaType: 'application/pdf', filename: 'a.pdf' } },
    ))[0]!.content).toEqual([{ type: 'image', mimeType: 'image/png', data: PNG }, { type: 'text', text: '[File: a.pdf]' }])
  })

  it('keeps text-only parts messages as a plain string', () => {
    expect(translate(user(text('a'), text('b')))).toEqual([{ role: 'user', content: 'ab' }])
  })

  it('re-attaches tool result images after the whole run of tool results', () => {
    const messages = translate(
      user(text('read both')),
      call('t1', 't2'),
      toolResult('t1', 'Read image file: /tmp/a.png', text('Read image file: /tmp/a.png'), image(PNG, 'image/png')),
      toolResult('t2', undefined, image(PNG, 'image/jpeg')),
      user(text('and?')),
    )
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'tool', 'user', 'user'])
    expect(messages[2]!.content).toBe('Read image file: /tmp/a.png')
    expect(messages[3]!.content).toBe('[image attached in the next message]')
    expect(messages[4]!.content).toEqual([
      { type: 'image', mimeType: 'image/png', data: PNG },
      { type: 'image', mimeType: 'image/jpeg', data: PNG },
    ])
  })

  it('re-attaches tool images when the tool result is the last message', () => {
    expect(translate(call('t1'), toolResult('t1', 'ok', image(PNG))).at(-1)).toEqual({
      role: 'user',
      content: [{ type: 'image', mimeType: 'image/png', data: PNG }],
    })
  })
})

describe('provider wire formats carry user and tool images', () => {
  const messages = (): LLMMessage[] => translate(
    user(text('look'), image(PNG_URL, 'image/png')),
    call('t1'),
    toolResult('t1', 'Read image file', image(PNG, 'image/png')),
  )
  const count = (wire: unknown, marker: string): number => JSON.stringify(wire).split(marker).length - 1

  it('openai-chat: image_url data URLs', () => {
    const wire = encodeOpenAIRequestMessages(transformMessages(openAIChatConversationCodec.normalizeMessages(messages()), 'openai-chat'))
    expect(wire[0]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: PNG_URL, detail: 'high' } }],
    })
    expect(wire.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(count(wire, PNG_URL)).toBe(2)
  })

  it('anthropic: base64 image sources', () => {
    const wire = encodeAnthropicRequestMessages(transformMessages(anthropicConversationCodec.normalizeMessages(messages()), 'anthropic'))
    expect(count(wire, `{"type":"image","source":{"type":"base64","media_type":"image/png","data":"${PNG}"}}`)).toBe(2)
  })

  it('openai-responses: input_image parts', () => {
    const wire = encodeResponsesInput(transformMessages(openAIResponsesConversationCodec.normalizeMessages(messages()), 'openai-responses'))
    expect(count(wire, `{"type":"input_image","image_url":"${PNG_URL}","detail":"high"}`)).toBe(2)
  })

  it('gemini: inlineData parts', () => {
    const wire = encodeGeminiRequestMessages(transformMessages(messages(), 'gemini'))
    expect(count(wire, `{"inlineData":{"mimeType":"image/png","data":"${PNG}"}}`)).toBe(2)
  })
})

describe('ollama cloud', () => {
  let home: string
  const savedHome = process.env.CCURSOR_HOME

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ccursor-vision-'))
    process.env.CCURSOR_HOME = home
    resetCredentialsCacheForTests()
    resetProvidersCacheForTests()
    resetProviderInstanceCache()
    resetCatalogCacheForTests()
    resetCapabilityResolverCacheForTests()
    setCatalogForTests([])
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-token', expiresAt: 0, updatedAt: Date.now() })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetCredentialsCacheForTests()
    resetProvidersCacheForTests()
    resetProviderInstanceCache()
    if (savedHome === undefined)
      delete process.env.CCURSOR_HOME
    else
      process.env.CCURSOR_HOME = savedHome
    rmSync(home, { recursive: true, force: true })
  })

  /** Response shapes captured from ollama.com: /v1/models has no capability fields, /api/tags does. */
  function stubModels(tags: () => Response | Promise<Response>): void {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url === 'https://ollama.com/api/tags')
        return tags()
      if (url === 'https://ollama.com/v1/models') {
        return Response.json({
          object: 'list',
          data: [VISION_MODEL, 'ergo', 'unlisted'].map(id => ({ id, object: 'model', created: 1797260400, owned_by: 'ollama' })),
        })
      }
      throw new Error(`unexpected request: ${url}`)
    }))
  }

  const tags = (): Response => Response.json({
    models: [
      { name: VISION_MODEL, model: VISION_MODEL, capabilities: ['completion', 'thinking', 'tools', 'vision'] },
      { name: 'ergo', model: 'ergo', capabilities: ['completion', 'thinking', 'tools'] },
    ],
  })

  async function syncedVision(): Promise<Record<string, boolean | undefined>> {
    const entry = await syncCloudProvider('ollama-cloud')
    return Object.fromEntries(entry.models.map(model => [model.apiModel, model.supportsImages]))
  }

  it('takes vision support from /api/tags over a contradicting catalog match', async () => {
    const entry = (id: string, hasImages: boolean) => ({ providerKey: 'ollama-cloud', providerName: 'Ollama Cloud', id, name: id, hasImages })
    setCatalogForTests([entry('deepseek-v4.1-flash', false), entry('ergo', true), entry('unlisted', true)] as Parameters<typeof setCatalogForTests>[0])
    stubModels(tags)
    expect(await syncedVision()).toEqual({ [VISION_MODEL]: true, ergo: false, unlisted: true })
  })

  it('still syncs, and keeps known image support, when /api/tags is unavailable', async () => {
    stubModels(tags)
    await syncCloudProvider('ollama-cloud')
    stubModels(() => new Response('nope', { status: 503 }))
    expect(await syncedVision()).toEqual({ [VISION_MODEL]: true, ergo: false, unlisted: false })
    stubModels(() => Promise.reject(new Error('offline')))
    expect(await syncedVision()).toEqual({ [VISION_MODEL]: true, ergo: false, unlisted: false })
  })

  it('sends Route B images to Ollama Cloud for the model named in runRequest', async () => {
    setProvidersForTests({
      $schemaVersion: 1,
      providers: [
        { id: 'other', name: 'Other', type: 'openai-chat', baseUrl: 'https://other.test/v1', auth: { kind: 'apiKey', value: 'k' }, models: [{ id: 'default-model', apiModel: 'default-model', displayName: 'Default', thinking: false }] },
        { id: 'cloud-ollama-cloud', name: 'Ollama Cloud', type: 'ollama-cloud', baseUrl: 'https://ollama.com/v1', auth: { kind: 'apiKey', value: '' }, models: [{ id: `ollama-cloud-${VISION_MODEL}`, apiModel: VISION_MODEL, displayName: VISION_MODEL, thinking: false }] },
      ],
    })
    const requests: Array<{ url: string, body: any }> = []
    providerFetch.mockImplementation(async (input: any, init?: any) => {
      requests.push({ url: typeof input === 'string' ? input : input.url ?? String(input), body: JSON.parse(String(init.body)) })
      const chunk = { id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'A cat.' }, finish_reason: 'stop' }] }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    })

    const requestId = 'vision-run'
    openInferenceStream(requestId)
    try {
      const frame = (message: MessageInitShape<typeof RunInferenceClientMessageSchema>['message']): Uint8Array =>
        toBinary(RunInferenceClientMessageSchema, create(RunInferenceClientMessageSchema, { message }))
      const run = runInferenceSSE(requestId, { streamModel: streamModelForInvocation })
      appendMessage(requestId, frame({ case: 'runRequest', value: { requestedModel: { modelId: `ollama-cloud-${VISION_MODEL}` } } }), 0)
      // The host blanks requestedModel / modelId on every invokeModel request.
      appendMessage(requestId, frame({ case: 'invokeModel', value: { invocationId: 'i1', request: { messages: [user(text('what is it?'), image(PNG_URL, 'image/png'))] } } }), 1)
      appendMessage(requestId, frame({ case: 'finishRun', value: { aborted: false } }), 2)
      const cases: Array<string | undefined> = []
      for await (const message of run) {
        cases.push(message.message.case)
        if (message.message.case === 'invocationEnd')
          expect(message.message.value.error).toBeUndefined()
      }
      expect(cases.at(-1)).toBe('invocationEnd')
    }
    finally {
      closeInferenceStream(requestId)
    }

    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe('https://ollama.com/v1/chat/completions')
    expect(requests[0]!.body.model).toBe(VISION_MODEL)
    expect(requests[0]!.body.messages).toEqual([{
      role: 'user',
      content: [{ type: 'text', text: 'what is it?' }, { type: 'image_url', image_url: { url: PNG_URL, detail: 'high' } }],
    }])
  })
})

it('runInferenceSSE keeps a model the invocation names itself', async () => {
  const seen: Array<string | undefined> = []
  const requestId = 'vision-model-precedence'
  openInferenceStream(requestId)
  try {
    const frame = (message: MessageInitShape<typeof RunInferenceClientMessageSchema>['message']): Uint8Array =>
      toBinary(RunInferenceClientMessageSchema, create(RunInferenceClientMessageSchema, { message }))
    const invoke = (init: MessageInitShape<typeof RunInferenceInvokeModelSchema>) => frame({ case: 'invokeModel', value: init })
    const run = runInferenceSSE(requestId, {

      async* streamModel(request: RunInferenceInvokeModel) {
        seen.push(request.request?.requestedModel?.modelId)
      },
    })
    appendMessage(requestId, frame({ case: 'runRequest', value: { requestedModel: { modelId: 'run-model' } } }), 0)
    appendMessage(requestId, invoke({ invocationId: 'a', request: { requestedModel: { modelId: 'own-model' } } }), 1)
    appendMessage(requestId, invoke({ invocationId: 'b', request: {} }), 2)
    appendMessage(requestId, frame({ case: 'finishRun', value: { aborted: false } }), 3)
    for await (const _ of run) { /* drain */ }
  }
  finally {
    closeInferenceStream(requestId)
  }
  expect(seen).toEqual(['own-model', 'run-model'])
})
