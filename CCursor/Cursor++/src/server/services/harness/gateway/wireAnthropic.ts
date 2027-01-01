/** Anthropic Messages (POST /v1/messages) ↔ LLM types. */
import type { LLMContentBlock, LLMStreamEvent, LLMTool, LLMUsage } from '../../../handlers/llm/types'
import type { ImageBlock } from './decodeShared'
import type { WirePart } from './encodeShared'
import type { DecodedGatewayRequest, GatewayEncodeContext, GatewayWire } from './types'
import { asString, imageFromUrl, isObject, MessageBuilder, parseToolArguments, requireArray, requireBody, toTool } from './decodeShared'
import { collectResponse, errorMessage, sseEvent, toPartEvents, wireId } from './encodeShared'

/** Sent when the provider has no thinking signature; clients refuse unsigned thinking blocks. */
export const PLACEHOLDER_SIGNATURE = 'byok'

/** Claude Code telemetry block: changes on every request and would defeat prompt caching. */
const BILLING_HEADER = 'x-anthropic-billing-header:'

type UserBlock = ImageBlock | { type: 'text', text: string }

function systemText(system: unknown): string {
  if (!Array.isArray(system))
    return asString(system)
  return system
    .map(block => isObject(block) ? asString(block.text) : '')
    .filter(text => text && !text.startsWith(BILLING_HEADER))
    .join('\n\n')
}

/** Text / image / document blocks of a user message or a tool result. */
function toUserBlock(block: unknown): UserBlock | null {
  if (!isObject(block))
    return null
  const source = isObject(block.source) ? block.source : {}
  switch (block.type) {
    case 'text':
      return { type: 'text', text: asString(block.text) }
    case 'image':
      return source.type === 'base64'
        ? { type: 'image', mimeType: asString(source.media_type) || 'image/png', data: asString(source.data) }
        : imageFromUrl(source.url)
    case 'document':
      return { type: 'text', text: source.type === 'text' ? asString(source.data) : '[unsupported document]' }
    default:
      return { type: 'text', text: `[unsupported content: ${asString(block.type) || 'unknown'}]` }
  }
}

function toUserBlocks(content: unknown): UserBlock[] {
  if (!Array.isArray(content))
    return [{ type: 'text', text: asString(content) }]
  return content.map(toUserBlock).filter(block => block !== null)
}

function addUserMessage(builder: MessageBuilder, content: unknown): void {
  if (!Array.isArray(content)) {
    builder.addUser(asString(content))
    return
  }
  // Results first: they must directly follow the assistant message that made the calls.
  for (const block of content) {
    if (isObject(block) && block.type === 'tool_result') {
      builder.addToolResult(
        asString(block.tool_use_id),
        toUserBlocks(block.content),
        typeof block.is_error === 'boolean' ? block.is_error : undefined,
      )
    }
  }
  const rest = content.filter(block => !isObject(block) || block.type !== 'tool_result')
  if (rest.length > 0)
    builder.addUser(toUserBlocks(rest))
}

function assistantBlocks(content: unknown): LLMContentBlock[] {
  if (!Array.isArray(content))
    return [{ type: 'text', text: asString(content) }]
  const blocks: LLMContentBlock[] = []
  for (const block of content) {
    if (!isObject(block))
      continue
    if (block.type === 'text') {
      blocks.push({ type: 'text', text: asString(block.text) })
    }
    else if (block.type === 'thinking') {
      const signature = asString(block.signature)
      blocks.push({ type: 'thinking', text: asString(block.thinking), ...(signature ? { signature } : {}) })
    }
    else if (block.type === 'tool_use') {
      blocks.push({ type: 'tool_use', id: asString(block.id), name: asString(block.name), input: parseToolArguments(block.input) })
    }
  }
  return blocks
}

export function decodeAnthropicRequest(rawBody: unknown): DecodedGatewayRequest {
  const body = requireBody(rawBody)
  const builder = new MessageBuilder()
  builder.addSystem(systemText(body.system))
  for (const message of requireArray(body.messages, 'messages')) {
    if (!isObject(message))
      continue
    if (message.role === 'assistant')
      builder.addAssistant(assistantBlocks(message.content))
    else if (message.role === 'system')
      builder.addSystem(systemText(message.content))
    else
      addUserMessage(builder, message.content)
  }
  // Server tools (web_search_…, etc.) carry a versioned type and no schema; only Anthropic can run them.
  const tools = (Array.isArray(body.tools) ? body.tools : [])
    .filter(tool => isObject(tool) && (isObject(tool.input_schema) || !tool.type || tool.type === 'custom'))
    .map(tool => toTool(tool.name, tool.description, tool.input_schema))
    .filter((tool): tool is LLMTool => tool !== null)
  return { messages: builder.build(), tools }
}

function encodeUsage(usage: LLMUsage): Record<string, number> {
  return {
    input_tokens: usage.inputTokens,
    cache_creation_input_tokens: usage.cacheWriteTokens ?? 0,
    cache_read_input_tokens: usage.cacheReadTokens ?? 0,
    output_tokens: usage.outputTokens,
  }
}

function messageShell(ctx: GatewayEncodeContext): Record<string, unknown> {
  return {
    id: wireId('msg'),
    type: 'message',
    role: 'assistant',
    model: ctx.model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: encodeUsage({ inputTokens: 0, outputTokens: 0 }),
  }
}

function emptyBlock(part: WirePart): Record<string, unknown> {
  switch (part.kind) {
    case 'text': return { type: 'text', text: '' }
    case 'thinking': return { type: 'thinking', thinking: '', signature: '' }
    case 'tool': return { type: 'tool_use', id: part.id, name: part.name, input: {} }
  }
}

function fullBlock(part: WirePart): Record<string, unknown> {
  switch (part.kind) {
    case 'text': return { type: 'text', text: part.text }
    case 'thinking': return { type: 'thinking', thinking: part.text, signature: part.signature || PLACEHOLDER_SIGNATURE }
    case 'tool': return { type: 'tool_use', id: part.id, name: part.name, input: parseToolArguments(part.args) }
  }
}

function blockDelta(part: WirePart, delta: string): Record<string, unknown> {
  switch (part.kind) {
    case 'text': return { type: 'text_delta', text: delta }
    case 'thinking': return { type: 'thinking_delta', thinking: delta }
    case 'tool': return { type: 'input_json_delta', partial_json: delta }
  }
}

function errorType(status: number): string {
  switch (status) {
    case 400: return 'invalid_request_error'
    case 401: return 'authentication_error'
    case 403: return 'permission_error'
    case 404: return 'not_found_error'
    case 413: return 'request_too_large'
    case 429: return 'rate_limit_error'
    case 529: return 'overloaded_error'
    default: return status < 500 ? 'invalid_request_error' : 'api_error'
  }
}

export async function* encodeAnthropicStream(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): AsyncGenerator<string> {
  yield sseEvent('message_start', { message: messageShell(ctx) })
  try {
    for await (const ev of toPartEvents(events)) {
      if (ev.type === 'finish') {
        yield sseEvent('message_delta', {
          delta: { stop_reason: ev.stopReason, stop_sequence: null },
          usage: encodeUsage(ev.usage),
        })
        yield sseEvent('message_stop', {})
        continue
      }
      const { index } = ev.part
      if (ev.type === 'start') {
        yield sseEvent('content_block_start', { index, content_block: emptyBlock(ev.part) })
      }
      else if (ev.type === 'delta') {
        yield sseEvent('content_block_delta', { index, delta: blockDelta(ev.part, ev.delta) })
      }
      else {
        if (ev.part.kind === 'thinking')
          yield sseEvent('content_block_delta', { index, delta: { type: 'signature_delta', signature: ev.part.signature || PLACEHOLDER_SIGNATURE } })
        yield sseEvent('content_block_stop', { index })
      }
    }
  }
  catch (error) {
    yield sseEvent('error', { error: { type: 'api_error', message: errorMessage(error) } })
  }
}

export async function encodeAnthropicJson(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): Promise<Record<string, unknown>> {
  const { parts, usage, stopReason } = await collectResponse(events)
  return { ...messageShell(ctx), content: parts.map(fullBlock), stop_reason: stopReason, usage: encodeUsage(usage) }
}

export const anthropicWire: GatewayWire = {
  name: 'anthropic',
  decode: decodeAnthropicRequest,
  encodeStream: encodeAnthropicStream,
  encodeJson: encodeAnthropicJson,
  encodeError: (status, message) => ({ type: 'error', error: { type: errorType(status), message } }),
}
