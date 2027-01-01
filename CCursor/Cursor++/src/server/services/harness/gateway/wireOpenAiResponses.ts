/** OpenAI Responses (POST /v1/responses) ↔ LLM types. */
import type { LLMStreamEvent, LLMTool, LLMUsage } from '../../../handlers/llm/types'
import type { ImageBlock, JsonObject } from './decodeShared'
import type { WirePart } from './encodeShared'
import type { ClientTool, DecodedGatewayRequest, GatewayEncodeContext, GatewayWire } from './types'
import { asString, imageFromUrl, isObject, MessageBuilder, parseToolArguments, requireArray, requireBody, toTool } from './decodeShared'
import { collectResponse, encodeOpenAiError, errorMessage, SSE_DONE, sseEvent, toPartEvents, unixSeconds, wireId } from './encodeShared'
import { GatewayRequestError } from './types'

type UserBlock = ImageBlock | { type: 'text', text: string }

/** Message content or function_call_output.output: a string or a list of content parts. */
function contentBlocks(content: unknown): UserBlock[] {
  if (!Array.isArray(content))
    return [{ type: 'text', text: asString(content) }]
  const blocks: UserBlock[] = []
  for (const part of content) {
    if (!isObject(part))
      continue
    if (part.type === 'input_image')
      blocks.push(imageFromUrl(part.image_url))
    else if (typeof part.text === 'string')
      blocks.push({ type: 'text', text: part.text })
  }
  return blocks
}

function contentText(content: unknown): string {
  return contentBlocks(content).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** Argument that carries the raw text of a freeform tool call. */
const CUSTOM_INPUT = 'input'
/** Longest tool name every provider accepts. */
const MAX_TOOL_NAME = 64

function customTool(tool: JsonObject): LLMTool | null {
  const format = isObject(tool.format) ? tool.format : {}
  const grammar = asString(format.definition)
  const description = [
    asString(tool.description),
    `Put the raw text in the "${CUSTOM_INPUT}" string argument.`,
    grammar && `It must match this ${asString(format.syntax)} grammar:\n${grammar}`,
  ].filter(Boolean).join('\n\n')
  return toTool(tool.name, description, {
    type: 'object',
    properties: { [CUSTOM_INPUT]: { type: 'string' } },
    required: [CUSTOM_INPUT],
    additionalProperties: false,
  })
}

/**
 * Codex declares function tools, freeform ("custom") tools and namespaces of both; providers only know
 * functions with unique names. Hosted tools (web_search, tool_search, …) are left out: nothing here runs them.
 */
class ToolRegistry {
  readonly tools: LLMTool[] = []
  readonly calls = new Map<string, ClientTool>()
  private readonly names = new Map<string, string>()

  constructor(declared: unknown) {
    this.add(declared)
  }

  /** Provider name of a tool the client calls `name`, also for tools that are no longer declared. */
  providerName(name: string, namespace: string): string {
    return this.names.get(JSON.stringify([namespace, name])) ?? (namespace ? `${namespace}__${name}` : name)
  }

  private add(declared: unknown, namespace = ''): void {
    for (const entry of Array.isArray(declared) ? declared : []) {
      if (!isObject(entry))
        continue
      if (entry.type === 'namespace' && !namespace) {
        this.add(entry.tools, asString(entry.name))
        continue
      }
      const custom = entry.type === 'custom'
      const tool = custom
        ? customTool(entry)
        : entry.type === 'function' ? toTool(entry.name, entry.description, entry.parameters) : null
      if (!tool)
        continue
      const { name } = tool
      tool.name = namespace ? this.uniqueName(`${namespace}__${name}`) : name
      this.tools.push(tool)
      this.names.set(JSON.stringify([namespace, name]), tool.name)
      if (custom || namespace)
        this.calls.set(tool.name, { name, ...(namespace ? { namespace } : {}), ...(custom ? { custom } : {}) })
    }
  }

  private uniqueName(wanted: string): string {
    let name = wanted.slice(0, MAX_TOOL_NAME)
    for (let n = 2; this.tools.some(tool => tool.name === name); n++)
      name = `${wanted.slice(0, MAX_TOOL_NAME - 4)}_${n}`
    return name
  }
}

function addInputItem(builder: MessageBuilder, item: JsonObject, registry: ToolRegistry): void {
  switch (item.type) {
    case 'function_call':
    case 'custom_tool_call':
      builder.addAssistant([{
        type: 'tool_use',
        id: asString(item.call_id),
        name: registry.providerName(asString(item.name), asString(item.namespace)),
        input: item.type === 'custom_tool_call' ? { [CUSTOM_INPUT]: asString(item.input) } : parseToolArguments(item.arguments),
      }])
      return
    case 'function_call_output':
    case 'custom_tool_call_output':
      builder.addToolResult(asString(item.call_id), contentBlocks(item.output))
      return
    case 'reasoning': {
      // encrypted_content is the provider signature we emitted (see outputItem).
      const signature = asString(item.encrypted_content)
      const text = contentText(item.summary)
      if (text || signature)
        builder.addAssistant([{ type: 'thinking', text, ...(signature ? { signature } : {}) }])
      return
    }
    case undefined:
    case 'message':
      if (item.role === 'assistant')
        builder.addAssistant(contentBlocks(item.content))
      else if (item.role === 'system' || item.role === 'developer')
        builder.addSystem(contentText(item.content))
      else
        builder.addUser(typeof item.content === 'string' ? item.content : contentBlocks(item.content))
  }
}

export function decodeOpenAiResponsesRequest(rawBody: unknown): DecodedGatewayRequest {
  const body = requireBody(rawBody)
  if (body.previous_response_id)
    throw new GatewayRequestError('"previous_response_id" is not supported: responses are not stored, send the full input')
  const builder = new MessageBuilder()
  const registry = new ToolRegistry(body.tools)
  builder.addSystem(asString(body.instructions))
  if (typeof body.input === 'string' && body.input) {
    builder.addUser(body.input)
  }
  else {
    for (const item of requireArray(body.input, 'input')) {
      if (isObject(item))
        addInputItem(builder, item, registry)
    }
  }
  return {
    messages: builder.build(),
    tools: registry.tools,
    ...(registry.calls.size > 0 ? { toolCalls: registry.calls } : {}),
  }
}

function encodeUsage(usage: LLMUsage): Record<string, unknown> {
  const inputTokens = usage.promptTokens ?? usage.inputTokens
  return {
    input_tokens: inputTokens,
    input_tokens_details: { cached_tokens: usage.cacheReadTokens ?? 0 },
    output_tokens: usage.outputTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: inputTokens + usage.outputTokens,
  }
}

/** Raw text of a freeform call. Arguments in any other shape are passed on for the client to reject. */
function customInput(args: string): string {
  const input = parseToolArguments(args)[CUSTOM_INPUT]
  return typeof input === 'string' ? input : args
}

function clientTool(part: WirePart, ctx: GatewayEncodeContext): ClientTool | undefined {
  return part.kind === 'tool' ? ctx.toolCalls?.get(part.name) : undefined
}

function itemId(part: WirePart, ctx: GatewayEncodeContext): string {
  if (part.kind === 'tool')
    return wireId(clientTool(part, ctx)?.custom ? 'ctc' : 'fc')
  return wireId(part.kind === 'text' ? 'msg' : 'rs')
}

function outputItem(id: string, part: WirePart, status: 'in_progress' | 'completed', ctx: GatewayEncodeContext): Record<string, unknown> {
  const done = status === 'completed'
  switch (part.kind) {
    case 'text':
      return { id, type: 'message', status, role: 'assistant', content: done ? [textPart(part.text)] : [] }
    case 'thinking':
      return {
        id,
        type: 'reasoning',
        summary: done && part.text ? [{ type: 'summary_text', text: part.text }] : [],
        encrypted_content: (done && part.signature) || null,
      }
    case 'tool': {
      const client = clientTool(part, ctx)
      const call = { call_id: part.id, name: client?.name ?? part.name, ...(client?.namespace ? { namespace: client.namespace } : {}), status }
      return client?.custom
        ? { id, type: 'custom_tool_call', ...call, input: done ? customInput(part.args) : '' }
        : { id, type: 'function_call', ...call, arguments: done ? part.args : '' }
    }
  }
}

function textPart(text: string): Record<string, unknown> {
  return { type: 'output_text', text, annotations: [] }
}

interface ResponseShell {
  id: string
  object: 'response'
  created_at: number
  model: string
}

function responseShell(ctx: GatewayEncodeContext): ResponseShell {
  return { id: wireId('resp'), object: 'response', created_at: unixSeconds(), model: ctx.model }
}

function finalResponse(shell: ResponseShell, output: unknown[], usage: LLMUsage, stopReason: string): Record<string, unknown> {
  const truncated = stopReason === 'max_tokens'
  return {
    ...shell,
    status: truncated ? 'incomplete' : 'completed',
    incomplete_details: truncated ? { reason: 'max_output_tokens' } : null,
    error: null,
    output,
    usage: encodeUsage(usage),
  }
}

export async function* encodeOpenAiResponsesStream(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): AsyncGenerator<string> {
  const shell = responseShell(ctx)
  const output: unknown[] = []
  let sequence = 0
  let id = ''
  const frame = (type: string, data: Record<string, unknown>): string => sseEvent(type, { sequence_number: sequence++, ...data })

  yield frame('response.created', { response: { ...shell, status: 'in_progress', output: [] } })
  try {
    for await (const ev of toPartEvents(events)) {
      if (ev.type === 'finish') {
        // Truncation is reported through status/incomplete_details; Codex retries on response.incomplete.
        yield frame('response.completed', { response: finalResponse(shell, output, ev.usage, ev.stopReason) })
        yield SSE_DONE
        continue
      }

      const { part } = ev
      if (ev.type === 'start')
        id = itemId(part, ctx)
      const at = { item_id: id, output_index: part.index }
      const textAt = { ...at, content_index: 0 }
      const summaryAt = { ...at, summary_index: 0 }

      if (ev.type === 'start') {
        yield frame('response.output_item.added', { output_index: part.index, item: outputItem(id, part, 'in_progress', ctx) })
        if (part.kind === 'text')
          yield frame('response.content_part.added', { ...textAt, part: textPart('') })
        else if (part.kind === 'thinking' && part.text)
          yield frame('response.reasoning_summary_part.added', { ...summaryAt, part: { type: 'summary_text', text: '' } })
      }
      else if (ev.type === 'delta') {
        if (part.kind === 'text')
          yield frame('response.output_text.delta', { ...textAt, delta: ev.delta })
        else if (part.kind === 'thinking')
          yield frame('response.reasoning_summary_text.delta', { ...summaryAt, delta: ev.delta })
        else if (!clientTool(part, ctx)?.custom)
          yield frame('response.function_call_arguments.delta', { ...at, delta: ev.delta })
      }
      else {
        if (part.kind === 'text') {
          yield frame('response.output_text.done', { ...textAt, text: part.text })
          yield frame('response.content_part.done', { ...textAt, part: textPart(part.text) })
        }
        else if (part.kind === 'tool') {
          const client = clientTool(part, ctx)
          if (client?.custom) {
            // The text is only known once its JSON wrapper is complete, so it is sent in one piece.
            const input = customInput(part.args)
            yield frame('response.custom_tool_call_input.delta', { ...at, delta: input })
            yield frame('response.custom_tool_call_input.done', { ...at, input })
          }
          else {
            yield frame('response.function_call_arguments.done', { ...at, name: client?.name ?? part.name, arguments: part.args })
          }
        }
        else if (part.text) {
          yield frame('response.reasoning_summary_text.done', { ...summaryAt, text: part.text })
          yield frame('response.reasoning_summary_part.done', { ...summaryAt, part: { type: 'summary_text', text: part.text } })
        }
        const item = outputItem(id, part, 'completed', ctx)
        output.push(item)
        yield frame('response.output_item.done', { output_index: part.index, item })
      }
    }
  }
  catch (error) {
    yield frame('response.failed', {
      response: { ...shell, status: 'failed', output, error: { code: 'server_error', message: errorMessage(error) } },
    })
  }
}

export async function encodeOpenAiResponsesJson(events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext): Promise<Record<string, unknown>> {
  const { parts, usage, stopReason } = await collectResponse(events)
  return finalResponse(responseShell(ctx), parts.map(part => outputItem(itemId(part, ctx), part, 'completed', ctx)), usage, stopReason)
}

export const openAiResponsesWire: GatewayWire = {
  name: 'openai-responses',
  decode: decodeOpenAiResponsesRequest,
  encodeStream: encodeOpenAiResponsesStream,
  encodeJson: encodeOpenAiResponsesJson,
  encodeError: encodeOpenAiError,
}
