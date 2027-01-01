/**
 * Request-side helpers shared by the three wire decoders.
 *
 * MessageBuilder enforces what the provider codecs expect of LLMMessage[]:
 *   - one leading string system message (the Anthropic/Gemini codecs only read the first one, and the
 *     OpenAI Chat codec only accepts string content);
 *   - one assistant message per round (Responses splits text / reasoning / each parallel call into
 *     separate items — left split, history repair would inject synthetic "interrupted" results);
 *   - tool results directly after their assistant message. Tool content is text-only, so images
 *     returned by tools are re-attached as a user message after the round's results.
 */
import type { LLMContentBlock, LLMMessage, LLMTool } from '../../../handlers/llm/types'
import { GatewayRequestError } from './types'

export type JsonObject = Record<string, unknown>
export type ImageBlock = Extract<LLMContentBlock, { type: 'image' }>
type UserBlock = Extract<LLMContentBlock, { type: 'text' | 'image' }>

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function requireBody(body: unknown): JsonObject {
  if (!isObject(body))
    throw new GatewayRequestError('Request body must be a JSON object')
  return body
}

export function requireArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new GatewayRequestError(`"${field}" must be a non-empty array`)
  return value
}

/** Tool call arguments → input object; anything that is not a JSON object becomes {}. */
export function parseToolArguments(raw: unknown): JsonObject {
  if (isObject(raw))
    return raw
  try {
    const parsed: unknown = JSON.parse(asString(raw))
    return isObject(parsed) ? parsed : {}
  }
  catch {
    return {}
  }
}

/** Base64 data URL → image block; remote URLs cannot be forwarded, so leave the model a note. */
export function imageFromUrl(url: unknown): UserBlock {
  const value = asString(url)
  const comma = value.indexOf(',')
  if (value.startsWith('data:') && comma > 0) {
    const [mimeType, ...params] = value.slice('data:'.length, comma).split(';')
    if (params.includes('base64'))
      return { type: 'image', mimeType: mimeType || 'image/png', data: value.slice(comma + 1) }
  }
  return { type: 'text', text: value.startsWith('data:') || !value ? '[unsupported image]' : `[image: ${value}]` }
}

export function toTool(name: unknown, description: unknown, schema: unknown): LLMTool | null {
  if (typeof name !== 'string' || !name)
    return null
  return {
    name,
    description: asString(description),
    inputSchema: isObject(schema) ? schema : { type: 'object', properties: {} },
  }
}

export class MessageBuilder {
  private readonly system: string[] = []
  private readonly messages: LLMMessage[] = []
  private readonly toolNames = new Map<string, string>()
  private toolImages: ImageBlock[] = []

  /** Instructions arriving mid-conversation stay in place (as a tagged user message) to keep the prompt prefix cacheable. */
  addSystem(text: string): void {
    if (!text)
      return
    if (this.messages.length === 0)
      this.system.push(text)
    else
      this.addUser(`<system-message>\n${text}\n</system-message>`)
  }

  addUser(content: string | UserBlock[]): void {
    const images = this.takeToolImages()
    if (typeof content === 'string' && images.length === 0) {
      if (content)
        this.messages.push({ role: 'user', content })
      return
    }
    const blocks: UserBlock[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content
    const kept = [...images, ...blocks].filter(block => block.type !== 'text' || block.text)
    if (kept.length > 0)
      this.messages.push({ role: 'user', content: kept })
  }

  addAssistant(blocks: LLMContentBlock[]): void {
    const kept = blocks.filter(block => block.type !== 'text' || block.text)
    if (kept.length === 0)
      return
    if (this.toolImages.length > 0)
      this.addUser([])
    for (const block of kept) {
      if (block.type === 'tool_use')
        this.toolNames.set(block.id, block.name)
    }
    const previous = this.messages[this.messages.length - 1]
    if (previous?.role === 'assistant' && Array.isArray(previous.content))
      previous.content.push(...kept)
    else
      this.messages.push({ role: 'assistant', content: kept })
  }

  addToolResult(toolCallId: string, content: UserBlock[], isError?: boolean): void {
    const images = content.filter((block): block is ImageBlock => block.type === 'image')
    const text = content.flatMap(block => block.type === 'text' && block.text ? [block.text] : []).join('\n')
    this.toolImages.push(...images)
    const toolName = this.toolNames.get(toolCallId)
    this.messages.push({
      role: 'tool',
      toolCallId,
      ...(toolName ? { toolName } : {}),
      content: text || (images.length > 0 ? '[image attached in the next message]' : ''),
      ...(isError === undefined ? {} : { isError }),
    })
  }

  build(): LLMMessage[] {
    if (this.toolImages.length > 0)
      this.addUser([])
    const system = this.system.join('\n\n')
    return system ? [{ role: 'system', content: system }, ...this.messages] : this.messages
  }

  private takeToolImages(): ImageBlock[] {
    const images = this.toolImages
    this.toolImages = []
    return images
  }
}
