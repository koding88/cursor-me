/** OpenAI Chat Completions (POST /v1/chat/completions) ↔ LLM types. */
import type { LLMContentBlock, LLMStreamEvent, LLMTool, LLMUsage } from '../../../handlers/llm/types'
import type { ImageBlock } from './decodeShared'
import type { ToolPart } from './encodeShared'
import type { DecodedGatewayRequest, GatewayEncodeContext, GatewayWire } from './types'
import { asString, imageFromUrl, isObject, MessageBuilder, parseToolArguments, requireArray, requireBody, toTool } from './decodeShared'
import { collectResponse, encodeOpenAiError, errorMessage, SSE_DONE, sseData, toPartEvents, unixSeconds, wireId } from './encodeShared'

type UserBlock = ImageBlock | { type: 'text', text: string }

function contentBlocks(content: unknown): UserBlock[] {
  if (!Array.isArray(content))
    return [{ type: 'text', text: asString(content) }]
  const blocks: UserBlock[] = []
  for (const part of content) {
    if (!isObject(part))
      continue
    if (part.type === 'text')
      blocks.push({ type: 'text', text: asString(part.text) })
    else if (part.type === 'image_url')
      blocks.push(imageFromUrl(isObject(part.image_url) ? part.image_url.url : part.image_url))
  }
  return blocks
}

function contentText(content: unknown): string {
  return contentBlocks(content).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

function toolUses(toolCalls: unknown): LLMContentBlock[] {
  if (!Array.isArray(toolCalls))
    return []
  return toolCalls.flatMap((call): LLMContentBlock[] => {
    if (!isObject(call) || !isObject(call.function))
      return []
    return [{
      type: 'tool_use',
      id: asString(call.id),
      name: asString(call.function.name),
      input: parseToolArguments(call.function.arguments),
    }]
  })
}

export function decodeOpenAiChatRequest(rawBody: unknown): DecodedGatewayRequest {
  const body = requireBody(rawBody)
  const builder = new MessageBuilder()
  for (const message of requireArray(body.messages, 'messages')) {
    if (!isObject(message))
      continue
    switch (message.role) {
      case 'system':
      case 'developer':
        builder.addSystem(contentText(message.content))
        break
      case 'assistant':
        // reasoning_content is not replayed: this protocol cannot carry the signature providers need.
        builder.addAssistant([{ type: 'text', text: contentText(message.content) }, ...toolUses(message.tool_calls)])
        break
      case 'tool':
        builder.addToolResult(asString(message.tool_call_id), contentBlocks(message.content))
        break
      default:
        builder.addUser(typeof message.content === 'string' ? message.content : contentBlocks(message.content))
    }
  }
  const tools = (Array.isArray(body.tools) ? body.tools : [])
    .map(tool => isObject(tool) && isObject(tool.function)
      ? toTool(tool.function.name, tool.function.description, tool.function.parameters)
      : null)
    .filter((tool): tool is LLMTool => tool !== null)
  return { messages: builder.build(), tools }
}

function encodeUsage(usage: LLMUsage): Record<string, unknown> {
  const promptTokens = usage.promptTokens ?? usage.inputTokens
  return {
    prompt_tokens: promptTokens,
    completion_tokens: usage.outputTokens,
    total_tokens: promptTokens + usage.outputTokens,
    prompt_tokens_details: { cached_tokens: usage.cacheReadTokens ?? 0 },
  }
}

function finishReason(stopReason: string): string {
  switch (stopReason) {
    case 'tool_use': return 'tool_calls'
    case 'max_tokens': return 'length'
    case 'refusal': return 'content_filter'
    default: return 'stop'
  }
}

export async function* encodeOpenAiChatStream(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): AsyncGenerator<string> {
  const base = { id: wireId('chatcmpl'), object: 'chat.completion.chunk', created: unixSeconds(), model: ctx.model }
  const chunk = (delta: Record<string, unknown>, finish: string | null = null): string =>
    sseData({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] })
  // tool_calls are numbered on their own, not by position among text/thinking parts.
  const toolIndexes = new Map<number, number>()

  yield chunk({ role: 'assistant', content: '' })
  try {
    for await (const ev of toPartEvents(events)) {
      if (ev.type === 'finish') {
        yield chunk({}, finishReason(ev.stopReason))
        yield sseData({ ...base, choices: [], usage: encodeUsage(ev.usage) })
        yield SSE_DONE
      }
      else if (ev.type === 'start' && ev.part.kind === 'tool') {
        const index = toolIndexes.size
        toolIndexes.set(ev.part.index, index)
        yield chunk({ tool_calls: [{ index, id: ev.part.id, type: 'function', function: { name: ev.part.name, arguments: '' } }] })
      }
      else if (ev.type === 'delta') {
        if (ev.part.kind === 'text')
          yield chunk({ content: ev.delta })
        else if (ev.part.kind === 'thinking')
          yield chunk({ reasoning_content: ev.delta })
        else
          yield chunk({ tool_calls: [{ index: toolIndexes.get(ev.part.index), function: { arguments: ev.delta } }] })
      }
    }
  }
  catch (error) {
    yield sseData(encodeOpenAiError(500, errorMessage(error)))
  }
}

export async function encodeOpenAiChatJson(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): Promise<Record<string, unknown>> {
  const { parts, usage, stopReason } = await collectResponse(events)
  const text = parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('')
  const reasoning = parts.flatMap(part => part.kind === 'thinking' ? [part.text] : []).join('')
  const calls = parts.filter((part): part is ToolPart => part.kind === 'tool')
  return {
    id: wireId('chatcmpl'),
    object: 'chat.completion',
    created: unixSeconds(),
    model: ctx.model,
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: text || null,
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        ...(calls.length > 0
          ? { tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.args } })) }
          : {}),
      },
      finish_reason: finishReason(stopReason),
    }],
    usage: encodeUsage(usage),
  }
}

export const openAiChatWire: GatewayWire = {
  name: 'openai-chat',
  decode: decodeOpenAiChatRequest,
  encodeStream: encodeOpenAiChatStream,
  encodeJson: encodeOpenAiChatJson,
  encodeError: encodeOpenAiError,
}
