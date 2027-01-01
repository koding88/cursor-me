/**
 * Response-side helpers shared by the three wire encoders.
 *
 * toPartEvents turns the loose LLMStreamEvent stream into strictly sequential parts
 * (start → delta* → end, one part open at a time). Providers differ: OpenAI Chat reports every
 * tool_use_done at the very end, some send arguments only in tool_use_done, text/thinking have no
 * explicit end. The oldest unfinished part streams live; later parts are buffered behind it.
 */
import type { LLMStreamEvent, LLMUsage } from '../../../handlers/llm/types'
import { randomUUID } from 'node:crypto'

export type WirePart
  = | { kind: 'text', index: number, text: string }
    | { kind: 'thinking', index: number, text: string, signature?: string }
    | { kind: 'tool', index: number, id: string, name: string, args: string }

export type ToolPart = Extract<WirePart, { kind: 'tool' }>

export type WirePartEvent
  = | { type: 'start', part: WirePart }
    | { type: 'delta', part: WirePart, delta: string }
    /** `part` holds its complete content. */
    | { type: 'end', part: WirePart }
    | { type: 'finish', usage: LLMUsage, stopReason: string }

interface QueuedPart {
  part: WirePart
  pending: string
  started: boolean
  done: boolean
}

/** Gemini-style ids restart on every response; clients need ids that are unique across the session. */
const PER_RESPONSE_TOOL_ID = /^(?:gemini-|call_)\d+$/

export async function* toPartEvents(events: AsyncIterable<LLMStreamEvent>): AsyncGenerator<WirePartEvent> {
  const queue: QueuedPart[] = []
  const tools = new Map<string, QueuedPart & { part: ToolPart }>()
  let latest: QueuedPart | undefined
  let count = 0
  let sawTool = false
  let unsignedThinkingClosed = false
  let finished = false

  const push = <P extends WirePart>(part: P): QueuedPart & { part: P } => {
    // Text and thinking end implicitly when the next part begins.
    if (latest && !latest.done && latest.part.kind !== 'tool') {
      latest.done = true
      if (latest.part.kind === 'thinking')
        unsignedThinkingClosed = true
    }
    const entry = { part, pending: '', started: false, done: false }
    queue.push(entry)
    latest = entry
    return entry
  }
  const append = (entry: QueuedPart, delta: string): void => {
    if (entry.part.kind === 'tool')
      entry.part.args += delta
    else
      entry.part.text += delta
    entry.pending += delta
  }
  const appendProse = (kind: 'text' | 'thinking', delta: string): void => {
    if (!delta)
      return
    const open = latest && !latest.done && latest.part.kind === kind ? latest : push({ kind, index: count++, text: '' })
    append(open, delta)
  }
  const closeTool = (entry: QueuedPart & { part: ToolPart }, finalArguments?: string): void => {
    if (entry.done)
      return
    if (finalArguments?.startsWith(entry.part.args))
      append(entry, finalArguments.slice(entry.part.args.length))
    if (!entry.part.args.trim())
      append(entry, '{}')
    entry.done = true
  }
  function* drain(): Generator<WirePartEvent> {
    while (queue.length > 0) {
      const head = queue[0]
      if (!head.started) {
        head.started = true
        yield { type: 'start', part: head.part }
      }
      if (head.pending) {
        const delta = head.pending
        head.pending = ''
        yield { type: 'delta', part: head.part, delta }
      }
      if (!head.done)
        return
      queue.shift()
      yield { type: 'end', part: head.part }
    }
  }

  for await (const ev of events) {
    // Keep pulling after `done`: some providers run cleanup after yielding it.
    if (finished)
      continue
    switch (ev.type) {
      case 'text_delta':
        appendProse('text', ev.text)
        break
      case 'thinking_delta':
        appendProse('thinking', ev.text)
        break
      case 'thinking_done':
        if (latest && !latest.done && latest.part.kind === 'thinking') {
          if (ev.signature)
            latest.part.signature = ev.signature
          latest.done = true
        }
        else if (ev.signature && !unsignedThinkingClosed) {
          // Thinking without visible text: the signature alone must survive for the next round.
          push({ kind: 'thinking', index: count++, text: '', signature: ev.signature }).done = true
        }
        unsignedThinkingClosed = false
        break
      case 'tool_use_start': {
        if (tools.has(ev.id))
          break
        const id = PER_RESPONSE_TOOL_ID.test(ev.id) ? `${ev.id}_${randomUUID().slice(0, 8)}` : ev.id
        tools.set(ev.id, push({ kind: 'tool', index: count++, id, name: ev.name, args: '' }))
        sawTool = true
        break
      }
      case 'tool_use_delta': {
        const entry = tools.get(ev.id)
        if (entry && !entry.done)
          append(entry, ev.input)
        break
      }
      case 'tool_use_done': {
        const entry = tools.get(ev.id)
        if (entry)
          closeTool(entry, ev.arguments)
        break
      }
      case 'done': {
        finished = true
        for (const entry of tools.values())
          closeTool(entry)
        if (latest)
          latest.done = true
        yield* drain()
        const stopReason = ev.stopReason === 'max_tokens' || ev.stopReason === 'refusal'
          ? ev.stopReason
          : sawTool ? 'tool_use' : 'end_turn'
        yield { type: 'finish', usage: ev.usage, stopReason }
        continue
      }
    }
    yield* drain()
  }

  if (!finished)
    throw new Error('Provider stream ended before completion')
}

export interface CollectedResponse {
  parts: WirePart[]
  usage: LLMUsage
  stopReason: string
}

/** Drain the whole stream for a non-streaming response. */
export async function collectResponse(events: AsyncIterable<LLMStreamEvent>): Promise<CollectedResponse> {
  const parts: WirePart[] = []
  let usage: LLMUsage = { inputTokens: 0, outputTokens: 0 }
  let stopReason = 'end_turn'
  for await (const ev of toPartEvents(events)) {
    if (ev.type === 'end')
      parts.push(ev.part)
    else if (ev.type === 'finish')
      ({ usage, stopReason } = ev)
  }
  return { parts, usage, stopReason }
}

export function sseEvent(type: string, data: Record<string, unknown>): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
}

export function sseData(data: Record<string, unknown>): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

export const SSE_DONE = 'data: [DONE]\n\n'

export function wireId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`
}

export function unixSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error)
}

/** Shared by both OpenAI protocols. */
export function encodeOpenAiError(status: number, message: string): Record<string, unknown> {
  return {
    error: {
      message,
      type: status === 429 ? 'rate_limit_error' : status < 500 ? 'invalid_request_error' : 'server_error',
      param: null,
      code: null,
    },
  }
}
