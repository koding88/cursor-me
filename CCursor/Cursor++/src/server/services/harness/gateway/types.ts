/**
 * Harness model gateway — shared types.
 *
 * External harness CLIs (Claude Code, opencode, Codex, …) talk to Cursor++ over their own model wire
 * protocol. Each protocol is a GatewayWire: decode the request into LLM types, encode the provider's
 * LLMStreamEvent stream back out. Everything provider-related lives in routes.ts.
 */
import type { LLMMessage, LLMStreamEvent, LLMStreamRequest, LLMTool, LLMUsage } from '../../../handlers/llm/types'

export interface GatewayRunConfig {
  modelId: string
  conversationId?: string
  thinking?: boolean
  thinkingLevel?: NonNullable<LLMStreamRequest['thinkingLevel']>
  thinkingBudgetTokens?: number
  maxTokens?: number
}

export interface GatewayUsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  calls: number
}

export interface GatewayUsageSnapshot {
  /** Usage of the most recent provider call. */
  last: LLMUsage | null
  total: GatewayUsageTotals
}

/** How the client declared a tool that the provider sees as a plain function. */
export interface ClientTool {
  name: string
  /** Responses groups tools into namespaces; calls must name theirs. */
  namespace?: string
  /** Freeform tool: the call carries raw text instead of JSON arguments. */
  custom?: boolean
}

export interface DecodedGatewayRequest {
  messages: LLMMessage[]
  tools: LLMTool[]
  /** Tools whose calls need a different shape on the wire, by provider tool name. */
  toolCalls?: ReadonlyMap<string, ClientTool>
}

export interface GatewayEncodeContext {
  /** Model name echoed back to the client. */
  model: string
  toolCalls?: DecodedGatewayRequest['toolCalls']
}

export interface GatewayWire {
  readonly name: 'anthropic' | 'openai-chat' | 'openai-responses'
  /** Throws GatewayRequestError when the body is unusable. */
  decode: (body: unknown) => DecodedGatewayRequest
  /**
   * SSE text frames. A source failure is turned into the protocol's own error frame,
   * so this iterable never throws because of the provider.
   */
  encodeStream: (events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext) => AsyncIterable<string>
  /** Non-streaming response body. Rejects when the source fails. */
  encodeJson: (events: AsyncIterable<LLMStreamEvent>, ctx: GatewayEncodeContext) => Promise<Record<string, unknown>>
  /** Error body for responses that fail before streaming starts. */
  encodeError: (status: number, message: string) => Record<string, unknown>
}

/** The client sent a request the gateway cannot serve (HTTP 400). */
export class GatewayRequestError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = 'GatewayRequestError'
  }
}
