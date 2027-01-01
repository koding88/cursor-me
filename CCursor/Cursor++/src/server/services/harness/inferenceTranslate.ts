/**
 * Route B translator — between Cursor's InferenceService wire types and Cursor++ LLM types.
 *
 * Two directions:
 *   - toLLMMessages / toLLMTools: InferenceStreamRequest (what the harness sends) → the LLMMessage /
 *     LLMTool shapes the existing providerRuntime consumes.
 *   - buildInvocationFrames: a provider's LLMStreamEvent stream → the ordered InferenceStreamResponse
 *     frames the harness expects, with the five documented traps handled (docs §3.3).
 *
 * promptModelMetadata is mandatory in runReady: vendor ∈ anthropic|openai|google|xai|zai|cursor|unknown,
 * promptVersion ∈ dsv3-1018|dsv3-1205|cursor-0226|latest|gpt5-codex|codex-cloud|haiku. We derive a safe
 * (vendor, 'latest') pair from the resolved model protocol.
 */
import type {
  InferenceAgentTool,
  InferenceCoreMessage,
  InferenceFilePart,
  InferenceStreamRequest,
  InferenceStreamResponse,
  InferenceToolResultPart,
} from '../../gen/aiserver_v1_pb'
import type { ImageBlock } from '../../handlers/llm/imageData'
import type { LLMContentBlock, LLMMessage, LLMStreamEvent, LLMTool } from '../../handlers/llm/types'
import { create } from '@bufbuild/protobuf'
import {
  InferenceExtendedUsageInfoSchema,
  InferenceInvocationIdInfoSchema,
  InferenceMessageRole,
  InferenceResponseInfoSchema,
  InferenceStreamResponseSchema,
  InferenceTextStreamPartSchema,
  InferenceThinkingStreamPartSchema,
  InferenceToolCallStreamPartSchema,
  InferenceUsageInfoSchema,
} from '../../gen/aiserver_v1_pb'
import { toImageBlock } from '../../handlers/llm/imageData'
import { logger } from '../../logger'
import { resolveModel } from '../../handlers/models/mapper'

type TextBlock = Extract<LLMContentBlock, { type: 'text' }>

export type PromptVendor = 'anthropic' | 'openai' | 'google' | 'xai' | 'zai' | 'cursor' | 'unknown'

export interface PromptAgentModeConfig {
  modeId: string
  enableAskQuestionTool: boolean
}

export interface PromptModelMetadata {
  vendor: PromptVendor
  promptVersion: string
  agentTokenLimit: number
  agentModeConfigs: PromptAgentModeConfig[]
  useNewPlanModePrompts: boolean
  askQuestionConfig: { toolName: string, autoRejectFirst: boolean }
}

const DEFAULT_AGENT_TOKEN_LIMIT = 200_000

/**
 * Per-mode tool decisions for runReady.promptModelMetadata. The local harness requires a row for
 * non-Agent turns (Plan/Ask/Debug); without it the turn fails with `mode-config-unavailable`.
 * Agent keeps `enableAskQuestionTool: true` — the same row the harness uses when the server sends
 * no mode configs at all (PRE_MODE_CONFIG_AGENT_ONLY).
 */
const PROMPT_AGENT_MODE_CONFIGS: PromptAgentModeConfig[] = [
  { modeId: 'agent', enableAskQuestionTool: true },
  { modeId: 'chat', enableAskQuestionTool: true },
  { modeId: 'plan', enableAskQuestionTool: true },
  { modeId: 'debug', enableAskQuestionTool: true },
  { modeId: 'triage', enableAskQuestionTool: true },
  { modeId: 'multitask', enableAskQuestionTool: true },
]

/** Map a resolved provider protocol to a harness-recognized prompt vendor. */
function vendorForProtocol(protocol: string): PromptVendor {
  switch (protocol) {
    case 'anthropic': return 'anthropic'
    case 'gemini': return 'google'
    case 'openai-chat':
    case 'openai-responses': return 'openai'
    default: return 'unknown'
  }
}

/**
 * Build the mandatory runReady.promptModelMetadata for a model. Uses 'latest' promptVersion
 * (always recognized) so the harness never stops with unrecognized-model-family. agentTokenLimit
 * comes from the model's context window (falls back to a safe default).
 */
export function buildPromptModelMetadata(modelId: string): PromptModelMetadata {
  try {
    const resolved = resolveModel(modelId)
    return {
      vendor: vendorForProtocol(resolved.protocol),
      promptVersion: 'latest',
      agentTokenLimit: resolved.contextTokenLimit > 0 ? resolved.contextTokenLimit : DEFAULT_AGENT_TOKEN_LIMIT,
      agentModeConfigs: PROMPT_AGENT_MODE_CONFIGS,
      useNewPlanModePrompts: false,
      askQuestionConfig: { toolName: 'AskQuestion', autoRejectFirst: false },
    }
  }
  catch {
    // Unknown model: still return valid metadata so the harness does not stop with
    // metadata-unavailable; the invocation itself will surface the model error.
    return {
      vendor: 'unknown',
      promptVersion: 'latest',
      agentTokenLimit: DEFAULT_AGENT_TOKEN_LIMIT,
      agentModeConfigs: PROMPT_AGENT_MODE_CONFIGS,
      useNewPlanModePrompts: false,
      askQuestionConfig: { toolName: 'AskQuestion', autoRejectFirst: false },
    }
  }
}

function parseArgs(raw: string | undefined, structured: Record<string, unknown> | undefined): Record<string, unknown> {
  if (structured && typeof structured === 'object')
    return structured
  if (raw) {
    try {
      return JSON.parse(raw) as Record<string, unknown>
    }
    catch {
      logger.warn({ raw }, '[INFERENCE] tool call args not valid JSON')
    }
  }
  return {}
}

/** Extract plain text from a tool-result Value / experimental content parts. */
function toolResultText(part: { result?: unknown, experimentalContent?: Array<{ part: { case?: string, value?: unknown } }> }): string {
  const r = part.result as { kind?: { case?: string, value?: unknown } } | undefined
  if (r?.kind?.case === 'stringValue' && typeof r.kind.value === 'string')
    return r.kind.value
  const texts: string[] = []
  for (const cp of part.experimentalContent ?? []) {
    if (cp.part?.case === 'text') {
      const tv = cp.part.value as { text?: string } | undefined
      if (tv?.text)
        texts.push(tv.text)
    }
  }
  if (texts.length > 0)
    return texts.join('')
  return r ? JSON.stringify(r) : ''
}

function roleToLLM(role: InferenceMessageRole): LLMMessage['role'] {
  switch (role) {
    case InferenceMessageRole.SYSTEM: return 'system'
    case InferenceMessageRole.ASSISTANT: return 'assistant'
    case InferenceMessageRole.TOOL: return 'tool'
    default: return 'user'
  }
}

function coreMessageText(msg: InferenceCoreMessage): string {
  if (msg.content.case === 'text')
    return msg.content.value
  if (msg.content.case === 'parts') {
    const texts: string[] = []
    for (const p of msg.content.value.parts) {
      if (p.part.case === 'text')
        texts.push(p.part.value.text)
    }
    return texts.join('')
  }
  return ''
}

/** Image part → image block, or a text note when its data cannot be forwarded (e.g. a remote URL). */
function imagePartToBlock(data: string, mimeType: string | undefined): ImageBlock | TextBlock {
  const block = toImageBlock(data, mimeType)
  if (block)
    return block
  const isUrl = /^https?:/i.test(data)
  logger.warn({ mimeType, length: data.length, isUrl }, '[INFERENCE] image part has no usable inline data')
  return { type: 'text', text: isUrl ? `[image: ${data}]` : '[unsupported image]' }
}

function filePartToBlock(file: InferenceFilePart): ImageBlock | TextBlock {
  if (file.mediaType.startsWith('image/'))
    return imagePartToBlock(file.data, file.mediaType)
  return { type: 'text', text: `[File: ${file.filename || 'unnamed'}]` }
}

/** User content; stays a plain string unless the message carries images. */
function userContent(msg: InferenceCoreMessage): LLMMessage['content'] {
  if (msg.content.case !== 'parts')
    return coreMessageText(msg)
  const blocks: Array<ImageBlock | TextBlock> = []
  for (const { part } of msg.content.value.parts) {
    if (part.case === 'text' && part.value.text)
      blocks.push({ type: 'text', text: part.value.text })
    else if (part.case === 'image')
      blocks.push(imagePartToBlock(part.value.data, part.value.mimeType))
    else if (part.case === 'file')
      blocks.push(filePartToBlock(part.value))
  }
  if (blocks.some(block => block.type === 'image'))
    return blocks
  return blocks.map(block => block.type === 'text' ? block.text : '').join('')
}

function mapAssistant(msg: InferenceCoreMessage): LLMMessage {
  const blocks: LLMContentBlock[] = []
  const text = coreMessageText(msg)
  if (text)
    blocks.push({ type: 'text', text })
  for (const reasoning of msg.reasoningParts ?? []) {
    const r = reasoning as { text?: string, signature?: string }
    if (r.text || r.signature)
      blocks.push({ type: 'thinking', text: r.text ?? '', ...(r.signature ? { signature: r.signature } : {}) })
  }
  for (const call of msg.toolCalls) {
    blocks.push({
      type: 'tool_use',
      id: call.toolCallId,
      name: call.toolName,
      input: parseArgs(call.rawToolCallArgs, call.args as Record<string, unknown> | undefined),
    })
  }
  return { role: 'assistant', content: blocks.length > 0 ? blocks : '' }
}

/** Images a tool returned (Read on an image file, MCP screenshots, …). */
function toolResultImages(part: InferenceToolResultPart): ImageBlock[] {
  const images: ImageBlock[] = []
  for (const { part: content } of part.experimentalContent) {
    const block = content.case === 'image'
      ? imagePartToBlock(content.value.data, content.value.mimeType)
      : content.case === 'file' ? filePartToBlock(content.value) : undefined
    if (block?.type === 'image')
      images.push(block)
  }
  return images
}

function mapTool(msg: InferenceCoreMessage): { messages: LLMMessage[], images: ImageBlock[] } {
  if (msg.content.case !== 'toolContent')
    return { messages: [{ role: 'tool', content: '' }], images: [] }
  const images: ImageBlock[] = []
  const messages = msg.content.value.parts.map((part): LLMMessage => {
    const partImages = toolResultImages(part)
    images.push(...partImages)
    return {
      role: 'tool',
      content: toolResultText(part) || (partImages.length > 0 ? '[image attached in the next message]' : ''),
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      isError: part.isError === true,
    }
  })
  return { messages, images }
}

/**
 * Tool messages are text-only in LLMMessage, so images returned by tools follow as a user message —
 * after the whole run of tool results, which providers require to stay adjacent to their calls.
 */
export function toLLMMessages(request: InferenceStreamRequest): LLMMessage[] {
  const out: LLMMessage[] = []
  let toolImages: ImageBlock[] = []
  const flushToolImages = (): void => {
    if (toolImages.length > 0)
      out.push({ role: 'user', content: toolImages })
    toolImages = []
  }
  for (const msg of request.messages) {
    const role = roleToLLM(msg.role)
    if (role === 'tool') {
      const { messages, images } = mapTool(msg)
      out.push(...messages)
      toolImages.push(...images)
      continue
    }
    flushToolImages()
    if (role === 'assistant')
      out.push(mapAssistant(msg))
    else
      out.push({ role, content: role === 'user' ? userContent(msg) : coreMessageText(msg) })
  }
  flushToolImages()
  return out
}

export function toLLMTools(request: InferenceStreamRequest): LLMTool[] {
  return request.tools.map((tool: InferenceAgentTool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: (tool.parameters as Record<string, unknown> | undefined) ?? { type: 'object', properties: {} },
  }))
}

export interface InvocationMeta {
  model: string
  maxTokens: number
}

/**
 * Translate a provider's LLMStreamEvent list into ordered InferenceStreamResponse frames.
 *
 * Traps handled:
 *   1. text in an isFinal frame is dropped → text goes in normal frames, then one empty isFinal textPart.
 *   2. extendedUsage must carry outputTokens, or the harness reports nal.empty_response.
 *   3. invocationId frame must come first, or the harness reports Invocation ID mismatch.
 *   4. a tool call streams as start/delta/done sharing one toolCallId; done carries full args + isComplete.
 *   5. begin/thinking/tool ordering is preserved (we emit in event order).
 */
export function* buildInvocationFrames(
  invocationId: string,
  events: Iterable<LLMStreamEvent>,
  meta: InvocationMeta,
): Generator<InferenceStreamResponse> {
  const frame = (response: InferenceStreamResponse['response']): InferenceStreamResponse =>
    create(InferenceStreamResponseSchema, { response })

  // Trap 3: invocationId first.
  yield frame({ case: 'invocationId', value: create(InferenceInvocationIdInfoSchema, { invocationId }) })

  let sawText = false
  let usage = { inputTokens: 0, outputTokens: 0, promptTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }

  for (const ev of events) {
    switch (ev.type) {
      case 'thinking_delta':
        yield frame({ case: 'thinkingPart', value: create(InferenceThinkingStreamPartSchema, { text: ev.text, isFinal: false }) })
        break
      case 'thinking_done':
        yield frame({ case: 'thinkingPart', value: create(InferenceThinkingStreamPartSchema, { text: '', isFinal: true, ...(ev.signature ? { signature: ev.signature } : {}) }) })
        break
      case 'text_delta':
        sawText = true
        yield frame({ case: 'textPart', value: create(InferenceTextStreamPartSchema, { text: ev.text, isFinal: false }) })
        break
      case 'tool_use_start':
        yield frame({ case: 'toolCallPart', value: create(InferenceToolCallStreamPartSchema, { toolCallId: ev.id, toolName: ev.name, args: '', isComplete: false }) })
        break
      case 'tool_use_delta':
        yield frame({ case: 'toolCallPart', value: create(InferenceToolCallStreamPartSchema, { toolCallId: ev.id, toolName: '', args: ev.input, isComplete: false }) })
        break
      case 'tool_use_done':
        yield frame({ case: 'toolCallPart', value: create(InferenceToolCallStreamPartSchema, { toolCallId: ev.id, toolName: '', args: ev.arguments ?? '', isComplete: true }) })
        break
      case 'done': {
        const promptTokens = Math.max(ev.usage.promptTokens ?? ev.usage.inputTokens, ev.usage.inputTokens)
        usage = {
          inputTokens: ev.usage.inputTokens,
          outputTokens: ev.usage.outputTokens,
          promptTokens,
          cacheReadTokens: ev.usage.cacheReadTokens ?? 0,
          cacheWriteTokens: ev.usage.cacheWriteTokens ?? 0,
        }
        break
      }
    }
  }

  // Trap 1: always close text with an empty isFinal frame (even if no text streamed, harmless).
  if (sawText)
    yield frame({ case: 'textPart', value: create(InferenceTextStreamPartSchema, { text: '', isFinal: true }) })

  // Usage + extended usage (trap 2: outputTokens required).
  // promptTokens / contextInputTokens must be the full prompt size (uncached + cache read + cache write):
  // the harness derives context-usage and auto-compaction thresholds from them. Reporting only the
  // uncached Anthropic input_tokens makes the context meter shrink/recalculate every cached turn.
  yield frame({ case: 'usage', value: create(InferenceUsageInfoSchema, { promptTokens: usage.promptTokens, completionTokens: usage.outputTokens, totalTokens: usage.promptTokens + usage.outputTokens }) })
  yield frame({ case: 'extendedUsage', value: create(InferenceExtendedUsageInfoSchema, { inputTokens: usage.promptTokens, outputTokens: usage.outputTokens, cacheReadTokens: usage.cacheReadTokens, cacheWriteTokens: usage.cacheWriteTokens, maxTokens: meta.maxTokens, contextInputTokens: usage.promptTokens }) })
  yield frame({ case: 'responseInfo', value: create(InferenceResponseInfoSchema, { id: `resp_${invocationId}`, model: meta.model, createdAt: BigInt(Date.now()), messages: [] }) })
}
