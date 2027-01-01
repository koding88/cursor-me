/**
 * Harness gateway HTTP routes: /harness-gateway/:token/<protocol>/…
 *
 * The harness already built its own system prompt, tools and history, so requests go straight to
 * `runtime.provider.stream()` — not through prepareStreamRequest, which would add Cursor's tools.
 *
 * The token is a credential and bodies contain prompts: never log either.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ProviderRuntime } from '../../../handlers/llm/providerRuntime'
import type { LLMContentBlock, LLMMessage, LLMStreamEvent, LLMStreamRequest } from '../../../handlers/llm/types'
import type { ResolvedModel } from '../../../handlers/models/mapper'
import type { DecodedGatewayRequest, GatewayEncodeContext, GatewayRunConfig, GatewayWire } from './types'
import { resolveProviderRuntime } from '../../../handlers/llm/providerRuntime'
import { ModelNotFoundError, resolveModel } from '../../../handlers/models/mapper'
import { logger } from '../../../logger'
import { isObject } from './decodeShared'
import { errorMessage } from './encodeShared'
import { getGatewayRun, recordGatewayUsage } from './runRegistry'
import { GatewayRequestError } from './types'
import { anthropicWire, PLACEHOLDER_SIGNATURE } from './wireAnthropic'
import { openAiChatWire } from './wireOpenAiChat'
import { openAiResponsesWire } from './wireOpenAiResponses'

const PREFIX = '/harness-gateway'
/** Full harness histories with inline images exceed the server-wide 10 MB limit. */
const BODY_LIMIT = 64 * 1024 * 1024
/** Long silent reasoning must not trip the client's header / idle timeouts. */
const KEEP_ALIVE_MS = 15_000

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  'connection': 'keep-alive',
  'x-accel-buffering': 'no',
}

const ROUTES: Array<{ wire: GatewayWire, paths: string[] }> = [
  { wire: anthropicWire, paths: ['/anthropic/v1/messages', '/anthropic/messages'] },
  { wire: openAiChatWire, paths: ['/openai/v1/chat/completions', '/openai/chat/completions'] },
  { wire: openAiResponsesWire, paths: ['/openai/v1/responses', '/openai/responses'] },
]

type RuntimeResolver = (modelId: string) => ProviderRuntime
type ModelDefaults = Partial<Pick<ResolvedModel, 'thinkingLevel' | 'thinkingBudgetTokens' | 'anthropicBetas' | 'noMaxTokens'>>

let runtimeResolverOverride: RuntimeResolver | null = null

export function setGatewayRuntimeResolverForTests(fn: RuntimeResolver | null): void {
  runtimeResolverOverride = fn
}

function resolveTarget(modelId: string): { runtime: ProviderRuntime, defaults: ModelDefaults } {
  if (!runtimeResolverOverride)
    return { runtime: resolveProviderRuntime(modelId), defaults: resolveModel(modelId) }
  const runtime = runtimeResolverOverride(modelId)
  try {
    return { runtime, defaults: resolveModel(modelId) }
  }
  catch {
    // A fake runtime may use a model id that is not in providers.json.
    return { runtime, defaults: {} }
  }
}

/**
 * Make thinking blocks replayed by the client usable by the target provider. transformMessages only
 * keeps a signature when sourceModel matches the target, and the wire protocols cannot carry one.
 */
export function prepareReplayedThinking(messages: LLMMessage[], runtime: Pick<ProviderRuntime, 'providerType' | 'model'>): LLMMessage[] {
  const protocol: string = runtime.providerType
  const sourceModel = `${protocol}:${runtime.model}`
  return messages.flatMap((message): LLMMessage[] => {
    if (message.role !== 'assistant' || typeof message.content === 'string')
      return [message]
    const content = message.content.flatMap((block): LLMContentBlock[] => {
      if (block.type !== 'thinking')
        return [block]
      // Chat Completions has no thinking input; it would be replayed as visible assistant text.
      if (protocol === 'openai-chat')
        return []
      const { signature, ...unsigned } = block
      // Responses signatures are whole reasoning items (JSON); every other provider's are opaque strings.
      const usable = signature
        && signature !== PLACEHOLDER_SIGNATURE
        && signature.startsWith('{') === (protocol === 'openai-responses')
      return [usable ? { ...unsigned, signature, sourceModel } : unsigned]
    })
    return content.length > 0 ? [{ ...message, content }] : []
  })
}

/** Provider session of one run; the runtime stops it with stopClaudeAgentSession once the turn ends. */
export function gatewaySessionKey(token: string): string {
  return `harness-gateway:${token}`
}

function buildStreamRequest(token: string, config: GatewayRunConfig, runtime: ProviderRuntime, defaults: ModelDefaults, decoded: DecodedGatewayRequest): LLMStreamRequest {
  const thinking = config.thinking ?? runtime.thinking
  let level = config.thinkingLevel ?? defaults.thinkingLevel
  let budget = config.thinkingBudgetTokens ?? defaults.thinkingBudgetTokens
  if (level && budget)
    budget = undefined
  if (config.thinking === true && !level && !budget)
    level = runtime.providerType === 'anthropic' ? 'high' : 'medium'
  // noMaxTokens: the user configured this model to never receive an output limit.
  const maxTokens = config.maxTokens ?? (defaults.noMaxTokens ? undefined : runtime.maxOutputTokens)
  // claude-agent keeps a live local session per id: one per run, so harnesses never share it. Other providers
  // send the id upstream as a cache key, which must not contain the token.
  const conversationId = runtime.provider.name === 'claude-agent' ? gatewaySessionKey(token) : config.conversationId
  return {
    origin: 'gateway',
    model: runtime.model,
    messages: prepareReplayedThinking(decoded.messages, runtime),
    ...(decoded.tools.length > 0 ? { tools: decoded.tools } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    thinking,
    ...(level ? { thinkingLevel: level } : {}),
    ...(budget !== undefined ? { thinkingBudgetTokens: budget } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(defaults.anthropicBetas?.length ? { anthropicBetas: defaults.anthropicBetas } : {}),
  }
}

function errorStatus(error: unknown): number {
  if (error instanceof ModelNotFoundError)
    return 404
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' && status >= 400 && status <= 599 ? status : 502
}

const CLOSED = Symbol('client closed')

interface StreamOutcome {
  events: number
  finished: boolean
  error?: unknown
}

/**
 * Provider events, recording usage on `done` and stopping when the client disconnects.
 * After `done` the provider is always drained: claude-agent settles its session state there.
 */
async function* observeProvider(
  stream: AsyncIterable<LLMStreamEvent>,
  closed: Promise<typeof CLOSED>,
  token: string,
  outcome: StreamOutcome,
): AsyncGenerator<LLMStreamEvent> {
  const iterator = stream[Symbol.asyncIterator]()
  let exhausted = false
  try {
    while (true) {
      const next = await (outcome.finished ? iterator.next() : Promise.race([iterator.next(), closed]))
      if (next === CLOSED)
        return
      if (next.done) {
        exhausted = true
        return
      }
      outcome.events++
      if (next.value.type === 'done') {
        outcome.finished = true
        recordGatewayUsage(token, next.value.usage)
      }
      yield next.value
    }
  }
  catch (error) {
    exhausted = true
    outcome.error = error
    throw error
  }
  finally {
    // Not awaited: return() only settles once the provider's pending read does.
    if (!exhausted)
      void Promise.resolve(iterator.return?.()).catch(() => {})
  }
}

async function streamReply(
  wire: GatewayWire,
  reply: FastifyReply,
  events: AsyncGenerator<LLMStreamEvent>,
  ctx: GatewayEncodeContext,
  closed: Promise<typeof CLOSED>,
): Promise<void> {
  const raw = reply.raw
  const open = (): void => {
    if (reply.sent)
      return
    reply.hijack()
    raw.writeHead(200, SSE_HEADERS)
  }
  const writable = (): boolean => !raw.destroyed && !raw.writableEnded
  const keepAlive = setInterval(() => {
    if (!writable() || raw.writableNeedDrain)
      return
    open()
    raw.write(': keep-alive\n\n')
  }, KEEP_ALIVE_MS)

  try {
    // Wait for the first event so an early provider failure keeps its HTTP status.
    let first: IteratorResult<LLMStreamEvent> | undefined
    let firstError: unknown
    try {
      first = await events.next()
      if (first.done && writable())
        throw new Error('Provider returned an empty stream')
    }
    catch (error) {
      if (!reply.sent)
        throw error
      firstError = error
    }
    const source = async function* (): AsyncGenerator<LLMStreamEvent> {
      if (firstError)
        throw firstError
      if (first && !first.done)
        yield first.value
      yield* events
    }

    open()
    for await (const frame of wire.encodeStream(source(), ctx)) {
      if (writable() && !raw.write(frame))
        await Promise.race([new Promise<void>(resolve => raw.once('drain', resolve)), closed])
    }
  }
  finally {
    clearInterval(keepAlive)
    if (reply.sent && !raw.writableEnded)
      raw.end()
  }
}

async function handleRequest(wire: GatewayWire, token: string, req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const config = getGatewayRun(token)
  if (!config)
    return reply.code(404).send({ error: 'Unknown harness gateway token' })

  const outcome: StreamOutcome = { events: 0, finished: false }
  const log: Record<string, unknown> = { wire: wire.name, tokenLength: token.length, modelId: config.modelId }
  // Only the response's 'close' means a disconnect; the request's also fires once its body is read.
  let disconnected = false
  const closed = new Promise<typeof CLOSED>((resolve) => {
    reply.raw.once('close', () => {
      disconnected = !reply.raw.writableFinished
      resolve(CLOSED)
    })
  })
  reply.raw.on('error', () => {})

  try {
    const decoded = wire.decode(req.body)
    if (decoded.messages.length === 0)
      throw new GatewayRequestError('Request contains no usable messages')
    const { runtime, defaults } = resolveTarget(config.modelId)
    const request = buildStreamRequest(token, config, runtime, defaults, decoded)
    Object.assign(log, { model: runtime.model, messages: request.messages.length, tools: decoded.tools.length })

    const body = req.body as Record<string, unknown>
    const model = typeof body.model === 'string' && body.model ? body.model : runtime.model
    const ctx: GatewayEncodeContext = { model, toolCalls: decoded.toolCalls }
    const events = observeProvider(runtime.provider.stream(request), closed, token, outcome)
    if (body.stream === true)
      await streamReply(wire, reply, events, ctx, closed)
    else
      reply.send(await wire.encodeJson(events, ctx))
  }
  catch (error) {
    outcome.error ??= error
    if (!reply.sent) {
      const status = errorStatus(error)
      reply.code(status).send(wire.encodeError(status, errorMessage(error)))
    }
  }

  log.events = outcome.events
  if (outcome.finished && !outcome.error) {
    logger.info(log, '[HARNESS_GW] request completed')
  }
  else if (disconnected) {
    logger.info(log, '[HARNESS_GW] client disconnected')
  }
  else {
    // The message goes to the client only: provider errors can quote request content.
    const { error } = outcome
    Object.assign(log, { error: error instanceof Error ? error.name : 'incomplete stream', status: errorStatus(error) })
    logger.warn(log, '[HARNESS_GW] request failed')
  }
  return reply
}

/** Strip the run token from a URL before logging it. */
export function redactGatewayToken(url: string): string {
  return url.startsWith(`${PREFIX}/`) ? url.replace(/^(\/harness-gateway\/)[^/?]+/, '$1***') : url
}

function tokenParam(req: FastifyRequest): string {
  const { params } = req
  return isObject(params) && typeof params.token === 'string' ? params.token : ''
}

export function registerHarnessGatewayRoutes(server: FastifyInstance<any, any, any, any, any>): void {
  for (const { wire, paths } of ROUTES) {
    for (const path of paths) {
      server.route({
        method: 'POST',
        url: `${PREFIX}/:token${path}`,
        bodyLimit: BODY_LIMIT,
        // Reject unknown tokens before reading the body.
        onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
          if (!getGatewayRun(tokenParam(req)))
            return reply.code(404).send({ error: 'Unknown harness gateway token' })
        },
        // Body parse failures (malformed JSON, too large, wrong content type), in the client's protocol.
        errorHandler: (error: { statusCode?: number, message: string }, _req: FastifyRequest, reply: FastifyReply) => {
          const status = error.statusCode ?? 500
          reply.code(status).send(wire.encodeError(status, error.message))
        },
        handler: (req: FastifyRequest, reply: FastifyReply) => handleRequest(wire, tokenParam(req), req, reply),
      })
    }
  }
  // Claude Code probes its base URL with HEAD on startup. Fastify answers HEAD from the GET route.
  server.get(`${PREFIX}/:token/anthropic/api/hello`, async () => ({ ok: true }))
  // Fastify's default 404 logs the full URL, token included.
  server.all(`${PREFIX}/*`, async (_req: FastifyRequest, reply: FastifyReply) =>
    reply.code(404).send({ error: 'Unsupported harness gateway endpoint' }))
}
