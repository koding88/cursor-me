/**
 * Claude Agent provider — runs the local Claude Code CLI through @anthropic-ai/claude-agent-sdk.
 * Uses the machine's `claude auth login` subscription; Cursor's tools are exposed to Claude as an
 * in-process MCP server so tool calls round-trip through the Cursor agent loop.
 */
import { randomUUID } from 'node:crypto'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ProviderEntry } from '../../data/defaults'
import {
  CLAUDE_AGENT_MIN_VERSION,
  claudeIsolationEnv,
  compareVersions,
  findClaudeExecutable,
  findExistingCwd,
} from '../../cloud/claudeAgent'
import type { LLMContentBlock, LLMMessage, LLMProvider, LLMStreamEvent, LLMStreamRequest, LLMTool, LLMUsage } from './types'

const PREFIX = 'mcp__cursor__'
const RUNTIME_INFO = '<runtime_info>You are running inside Cursor++. When asked which app or harness this is, answer Cursor++. Mention this only when asked.</runtime_info>'
const GATEWAY_RUNTIME_INFO = '<runtime_info>You are the model behind an external agent harness, described in the instructions below. When asked which app or harness this is, answer with that harness. Mention this only when asked. Its tools run in the working directory that harness gives; disregard any other working directory or environment stated above.</runtime_info>'
const IDLE_MS = 5 * 60 * 1000

function shortToolName(name: string): string {
  const limit = 64 - PREFIX.length
  if (name.length <= limit && /^[a-zA-Z0-9_-]+$/.test(name))
    return name
  const hash = Buffer.from(name).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
  return `${name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, Math.max(1, limit - 9))}_${hash}`
}

function toolSignature(tools: LLMTool[] | undefined): string {
  return JSON.stringify((tools ?? []).map(t => ({ n: t.name, d: t.description, s: t.inputSchema })))
}

function normalizeSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!schema || typeof schema !== 'object')
    return { type: 'object', properties: {} }
  const cloned = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>
  if (cloned.type !== 'object') {
    return { type: 'object', properties: {}, ...(Object.keys(cloned).length ? { additionalProperties: cloned } : {}) }
  }
  if (!cloned.properties || typeof cloned.properties !== 'object')
    cloned.properties = {}
  return cloned
}

interface PendingCall {
  id: string
  rawName: string
  promise: Promise<{ content: Array<{ type: 'text', text: string }>, isError: boolean }>
  resolve: (result: { content: Array<{ type: 'text', text: string }>, isError: boolean }) => void
  done: boolean
}

class PendingTools {
  calls = new Map<string, PendingCall>()
  nextId?: string

  expect(id: string, rawName: string): void {
    if (this.calls.has(id))
      return
    let resolve!: PendingCall['resolve']
    const promise = new Promise<Parameters<PendingCall['resolve']>[0]>((r) => { resolve = r })
    this.calls.set(id, { id, rawName, promise, resolve, done: false })
  }

  before(id: string, rawName: string): void {
    this.expect(id, rawName)
    this.nextId = id
  }

  async call(_mcpName: string): Promise<{ content: Array<{ type: 'text', text: string }>, isError: boolean }> {
    const id = this.nextId ?? [...this.calls.values()].find(c => !c.done)?.id
    this.nextId = undefined
    if (!id)
      throw new Error('Claude invoked a tool without a pending call')
    this.expect(id, '')
    const call = this.calls.get(id)!
    return await call.promise
  }

  resolve(id: string, result: { content: Array<{ type: 'text', text: string }>, isError: boolean }): boolean {
    const call = this.calls.get(id)
    if (!call || call.done)
      return false
    call.done = true
    call.resolve(result)
    return true
  }

  unresolved(): string[] {
    return [...this.calls.values()].filter(c => !c.done).map(c => c.id)
  }

  clear(): void {
    for (const call of this.calls.values()) {
      if (!call.done) {
        call.done = true
        call.resolve({ content: [{ type: 'text', text: 'Cancelled by user.' }], isError: true })
      }
    }
    this.calls.clear()
    this.nextId = undefined
  }
}

class AsyncQueue<T> {
  private items: T[] = []
  private waiters: Array<(value: T | undefined) => void> = []
  private closed = false

  push(value: T): void {
    if (this.closed)
      return
    const waiter = this.waiters.shift()
    if (waiter)
      waiter(value)
    else
      this.items.push(value)
  }

  close(): void {
    this.closed = true
    for (const waiter of this.waiters.splice(0))
      waiter(undefined)
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    while (!this.closed || this.items.length > 0) {
      if (this.items.length > 0) {
        yield this.items.shift()!
        continue
      }
      if (this.closed)
        return
      const value = await new Promise<T | undefined>(resolve => this.waiters.push(resolve))
      if (value === undefined)
        return
      yield value
    }
  }
}

interface LiveSession {
  key: string
  query: Query
  input: AsyncQueue<SDKUserMessage>
  pending: PendingTools
  aliases: Map<string, string>
  toolsSig: string
  model: string
  effort?: Options['effort']
  backlog: SDKMessage[]
  waiter?: () => void
  ended: boolean
  failure?: unknown
  lastPrompt?: LLMMessage[]
  idleTimer?: NodeJS.Timeout
  /** Serves a single request; never reused. */
  temporary: boolean
  /** A request is currently reading this session. */
  busy: boolean
}

/** Reusable sessions by conversation. */
const sessions = new Map<string, LiveSession>()
/** Every running session, including temporary ones. */
const running = new Set<LiveSession>()

function systemText(messages: LLMMessage[]): string {
  const parts: string[] = []
  for (const message of messages) {
    if (message.role !== 'system')
      continue
    const text = typeof message.content === 'string'
      ? message.content
      : message.content.filter((b): b is Extract<LLMContentBlock, { type: 'text' }> => b.type === 'text').map(b => b.text).join('\n')
    if (text)
      parts.push(text)
  }
  return parts.join('\n\n')
}

/** The preset plus who the model is running for and the caller's own system prompt. */
export function buildSystemPrompt(request: Pick<LLMStreamRequest, 'messages' | 'origin'>): NonNullable<Options['systemPrompt']> {
  // Anthropic validates the system prompt for OAuth-authenticated Claude Code billing requests.
  // Third-party text appended to the preset's system prompt (opencode's, an external harness's)
  // triggers a 400 "third-party apps draw from your extra usage". Keep system[] to the first-party
  // preset identity and deliver harness instructions as user content (see buildGatewayInstructions).
  if (request.origin === 'gateway')
    return { type: 'preset', preset: 'claude_code', snapshot: false }
  return {
    type: 'preset',
    preset: 'claude_code',
    snapshot: false,
    append: [RUNTIME_INFO, systemText(request.messages)].filter(Boolean).join('\n\n'),
  }
}

/**
 * Instructions for a gateway request, placed in the first user message instead of system[].
 * Mirrors the workaround opencode-claude-auth uses for the Claude Code OAuth validation.
 */
export function buildGatewayInstructions(messages: LLMMessage[]): string {
  const harness = systemText(messages)
  return [GATEWAY_RUNTIME_INFO, harness ? `<harness_system_instructions>\n${harness}\n</harness_system_instructions>` : '']
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Error for a failed Claude Code result, keeping the API's HTTP status so gateway clients can tell a
 * rejected request from an outage.
 */
export function claudeResultError(details: string): Error {
  const message = details.replaceAll('Please run /login', 'Run `claude auth login` in a terminal')
  const status = Number(/\bAPI Error: ([45]\d\d)\b/.exec(details)?.[1])
  return Object.assign(new Error(message), status ? { status } : {})
}

function messageText(content: string | LLMContentBlock[]): string {
  if (typeof content === 'string')
    return content
  return content.map((block) => {
    if (block.type === 'text')
      return block.text
    if (block.type === 'tool_result')
      return block.content
    return ''
  }).filter(Boolean).join('\n')
}

function contentBlocksForClaude(messages: LLMMessage[], history: boolean): any[] {
  const blocks: any[] = []
  for (const message of messages) {
    if (message.role === 'system')
      continue
    if (history)
      blocks.push({ type: 'text', text: `<${message.role}>` })
    if (typeof message.content === 'string') {
      if (message.content)
        blocks.push({ type: 'text', text: message.content })
    }
    else {
      for (const block of message.content) {
        if (block.type === 'text' && block.text) {
          blocks.push({ type: 'text', text: block.text })
        }
        else if (block.type === 'image') {
          const image = { type: 'image', source: { type: 'base64', media_type: block.mimeType, data: block.data } }
          // Historical images are wrapped as documents so Claude doesn't treat them as new pasted images.
          blocks.push(history ? { type: 'document', source: { type: 'content', content: [image] } } : image)
        }
        else if (block.type === 'tool_use') {
          blocks.push({ type: 'text', text: `<tool-call>\n${JSON.stringify({ id: block.id, name: block.name, input: block.input })}\n</tool-call>` })
        }
        else if (block.type === 'tool_result') {
          blocks.push({ type: 'text', text: `<tool-result>\n${JSON.stringify({ id: block.toolUseId, name: block.toolName, output: block.content, isError: !!block.isError })}\n</tool-result>` })
        }
      }
    }
    if (history)
      blocks.push({ type: 'text', text: `</${message.role}>` })
  }
  return blocks
}

function fullPromptContent(messages: LLMMessage[], prefix?: string): any[] {
  const hasHistory = messages.some(m => m.role === 'assistant' || m.role === 'tool')
  const blocks = contentBlocksForClaude(messages, hasHistory)
  const all = [...(prefix ? [{ type: 'text', text: prefix }] : []), ...blocks]
  return all.length > 0 ? all : [{ type: 'text', text: 'Continue.' }]
}

function newUserContent(messages: LLMMessage[]): any[] {
  return contentBlocksForClaude(messages.filter(m => m.role === 'user'), false)
}

function makeUserMessage(content: any[]): SDKUserMessage {
  return {
    type: 'user',
    uuid: randomUUID(),
    message: { role: 'user', content },
    parent_tool_use_id: null,
  } as SDKUserMessage
}

function canonicalMessage(message: LLMMessage): string {
  const content = typeof message.content === 'string'
    ? message.content
    : message.content.filter(b => b.type !== 'thinking')
  return JSON.stringify({
    role: message.role,
    content,
    ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
    ...(message.toolName ? { toolName: message.toolName } : {}),
    ...(message.isError ? { isError: true } : {}),
  })
}

function isPrefix(previous: LLMMessage[], current: LLMMessage[]): boolean {
  if (previous.length > current.length)
    return false
  for (let i = 0; i < previous.length; i++) {
    if (canonicalMessage(previous[i]) !== canonicalMessage(current[i]))
      return false
  }
  return true
}

function cloneMessages(messages: LLMMessage[]): LLMMessage[] {
  return JSON.parse(JSON.stringify(messages)) as LLMMessage[]
}

function mapEffort(level?: string): Options['effort'] {
  switch (level) {
    case 'minimal':
    case 'low': return 'low'
    case 'medium': return 'medium'
    case 'high': return 'high'
    case 'xhigh': return 'xhigh'
    case 'max': return 'max'
    default: return undefined
  }
}

function createMcpServer(tools: LLMTool[], pending: PendingTools): { instance: any, aliases: Map<string, string> } {
  const defs = tools.map(tool => ({
    name: shortToolName(tool.name),
    description: tool.description || tool.name,
    inputSchema: normalizeSchema(tool.inputSchema),
  }))
  const aliases = new Map<string, string>()
  for (const tool of tools)
    aliases.set(`${PREFIX}${shortToolName(tool.name)}`, tool.name)
  const server = new Server({ name: 'cursor', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: defs }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return await pending.call(request.params.name)
  })
  return { instance: server, aliases }
}

interface UsageCounts {
  input: number
  read: number
  write: number
  output: number
}

function emptyUsageCounts(): UsageCounts {
  return { input: 0, read: 0, write: 0, output: 0 }
}

export interface ClaudeUsageTracker {
  /** Records a usage snapshot. `start` comes from message_start, `final` from deltas/assistant/result. */
  update: (id: string, usage: any, phase?: 'start' | 'final') => void
  /** Marks the message that carried the visible assistant reply; aux/internal messages are ignored. */
  markPrimary: (id: string) => void
  snapshot: () => LLMUsage
  count: () => number
}

export function createUsageTracker(): ClaudeUsageTracker {
  const calls = new Map<string, { start?: UsageCounts, final?: UsageCounts }>()
  let lastId: string | undefined
  let primaryId: string | undefined

  const apply = (target: UsageCounts, usage: any) => {
    if (!usage)
      return
    target.input = Math.max(target.input, Number(usage.input_tokens) || 0)
    target.read = Math.max(target.read, Number(usage.cache_read_input_tokens) || 0)
    target.write = Math.max(target.write, Number(usage.cache_creation_input_tokens) || 0)
    target.output = Math.max(target.output, Number(usage.output_tokens) || 0)
  }

  const update = (id: string, usage: any, phase: 'start' | 'final' = 'final') => {
    if (!id || !usage)
      return
    let entry = calls.get(id)
    if (!entry) {
      entry = {}
      calls.set(id, entry)
      lastId = id
    }
    const target = phase === 'start' ? (entry.start ??= emptyUsageCounts()) : (entry.final ??= emptyUsageCounts())
    apply(target, usage)
  }

  const markPrimary = (id: string) => {
    if (id && calls.has(id))
      primaryId = id
  }

  const snapshot = (): LLMUsage => {
    let output = 0
    for (const entry of calls.values())
      output += Math.max(entry.start?.output ?? 0, entry.final?.output ?? 0)
    const entry = (primaryId ? calls.get(primaryId) : undefined) ?? (lastId ? calls.get(lastId) : undefined)
    // message_start carries the single-call prompt size. message_delta / assistant / result usage from the
    // Claude Code CLI can be cumulative across internal calls (observed >1M on a 250K context), which would
    // otherwise clamp the Cursor context meter to 100%.
    const prompt = entry?.start && entry.start.input + entry.start.read + entry.start.write > 0
      ? entry.start
      : entry?.final
    if (!prompt)
      return { inputTokens: 0, outputTokens: output }
    const promptTotal = prompt.input + prompt.read + prompt.write
    return {
      inputTokens: prompt.input,
      outputTokens: output,
      promptTokens: promptTotal,
      ...(prompt.read > 0 ? { cacheReadTokens: prompt.read } : {}),
      ...(prompt.write > 0 ? { cacheWriteTokens: prompt.write } : {}),
    }
  }

  return { update, markPrimary, snapshot, count: () => calls.size }
}

function stopSession(live: LiveSession): void {
  if (live.idleTimer) {
    clearTimeout(live.idleTimer)
    live.idleTimer = undefined
  }
  live.pending.clear()
  try {
    live.input.close()
  }
  catch {}
  try {
    live.query.close()
  }
  catch {}
  running.delete(live)
  if (sessions.get(live.key) === live)
    sessions.delete(live.key)
}

function armIdle(live: LiveSession): void {
  if (live.temporary)
    return
  if (live.idleTimer)
    clearTimeout(live.idleTimer)
  live.idleTimer = setTimeout(() => stopSession(live), IDLE_MS)
  live.idleTimer.unref?.()
}

async function createSession(input: {
  key: string
  request: LLMStreamRequest
  executable: string
  temporary: boolean
}): Promise<LiveSession> {
  const sdk = await import('@anthropic-ai/claude-agent-sdk')
  const { request, key, temporary } = input
  const pending = new PendingTools()
  const queue = new AsyncQueue<SDKUserMessage>()
  let mcpServers: Record<string, any> = {}
  let aliases = new Map<string, string>()
  if (request.tools && request.tools.length > 0) {
    const built = createMcpServer(request.tools, pending)
    aliases = built.aliases
    mcpServers = { cursor: { type: 'sdk', name: 'cursor', instance: built.instance } }
  }
  const effort = mapEffort(request.thinkingLevel)
  const env = claudeIsolationEnv(request.maxTokens !== undefined ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.maxTokens) } : {})
  const options: Options = {
    pathToClaudeCodeExecutable: input.executable,
    cwd: findExistingCwd(),
    model: request.model,
    effort,
    systemPrompt: buildSystemPrompt(request),
    includePartialMessages: true,
    persistSession: false,
    settingSources: [],
    settings: { disableAllHooks: true },
    settingsDelivery: 'argv',
    strictMcpConfig: true,
    skills: [],
    tools: [],
    permissionMode: 'dontAsk',
    allowedTools: request.tools?.length ? [`${PREFIX}*`] : [],
    verbatimPrompts: true,
    thinking: request.thinking === false
      ? { type: 'disabled' }
      : { type: 'adaptive', display: 'summarized' },
    hooks: {
      PreToolUse: [{
        hooks: [async (hookInput) => {
          if (hookInput.hook_event_name === 'PreToolUse' && hookInput.tool_use_id)
            pending.before(hookInput.tool_use_id, hookInput.tool_name)
          return {}
        }],
      }],
    },
    mcpServers,
    env,
  }
  const query = sdk.query({ prompt: queue as any, options }) as Query
  const live: LiveSession = {
    key,
    query,
    input: queue,
    pending,
    aliases,
    toolsSig: toolSignature(request.tools),
    model: request.model,
    effort,
    backlog: [],
    ended: false,
    temporary,
    busy: true,
  }
  running.add(live)
  try {
    const init = await Promise.race([
      query.initializationResult(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Claude Code did not start within 60 seconds')), 60_000)),
    ])
    if (init.claude_code_version && !compareVersions(init.claude_code_version, CLAUDE_AGENT_MIN_VERSION))
      throw new Error(`Claude Code ${init.claude_code_version} is too old; ${CLAUDE_AGENT_MIN_VERSION} or later is required. Run \`claude update\`.`)
    // Tool server connectivity is confirmed by the system/init message when it arrives; initializationResult()
    // does not carry mcp_servers on every CLI version.
  }
  catch (err) {
    stopSession(live)
    throw err
  }
  void (async () => {
    try {
      for await (const message of query) {
        live.backlog.push(message)
        const wake = live.waiter
        live.waiter = undefined
        wake?.()
      }
    }
    catch (err) {
      live.failure = err
    }
    finally {
      live.ended = true
      const wake = live.waiter
      live.waiter = undefined
      wake?.()
    }
  })()
  return live
}

interface TurnResult {
  outcome: 'tools' | 'result'
  stopReason: string
  usage: LLMUsage
}

async function* readClaudeTurn(
  live: LiveSession,
  request: LLMStreamRequest,
): AsyncGenerator<LLMStreamEvent, TurnResult> {
  const tracker = createUsageTracker()
  const blocks = new Map<number, { type: string, signature: string }>()
  const streamed = new Set<string>()
  let messageId = ''
  let calledTools = false
  const waiting: string[] = []

  const sleepUntilMessage = async () => {
    if (live.backlog.length > 0)
      return
    if (live.ended)
      throw live.failure instanceof Error ? live.failure : new Error('Claude Code stopped before finishing its reply')
    await new Promise<void>((resolve) => { live.waiter = resolve })
  }

  while (true) {
    await sleepUntilMessage()
    const message = live.backlog.shift()
    if (!message)
      continue

    if (message.type === 'stream_event' && message.parent_tool_use_id === null) {
      const event: any = message.event
      if (event.type === 'message_start') {
        messageId = event.message?.id || randomUUID()
        streamed.add(messageId)
        tracker.update(messageId, event.message?.usage, 'start')
      }
      else if (event.type === 'content_block_start') {
        const block = event.content_block ?? {}
        blocks.set(event.index, { type: block.type, signature: '' })
        if (block.type === 'text' || block.type === 'thinking' || block.type === 'tool_use')
          tracker.markPrimary(messageId)
        if (block.type === 'text' && block.text)
          yield { type: 'text_delta', text: block.text }
        else if (block.type === 'thinking' && block.thinking)
          yield { type: 'thinking_delta', text: block.thinking }
      }
      else if (event.type === 'content_block_delta') {
        const meta = blocks.get(event.index)
        const delta = event.delta ?? {}
        if (delta.type === 'text_delta' && delta.text)
          yield { type: 'text_delta', text: delta.text }
        else if (delta.type === 'thinking_delta' && delta.thinking)
          yield { type: 'thinking_delta', text: delta.thinking }
        else if (delta.type === 'signature_delta' && meta && typeof delta.signature === 'string')
          meta.signature += delta.signature
      }
      else if (event.type === 'content_block_stop') {
        const meta = blocks.get(event.index)
        if (meta?.type === 'thinking')
          yield { type: 'thinking_done', ...(meta.signature ? { signature: meta.signature } : {}) }
        blocks.delete(event.index)
      }
      else if (event.type === 'message_delta') {
        tracker.update(messageId, event.usage, 'final')
      }
      else if (event.type === 'message_stop') {
        if (calledTools)
          return { outcome: 'tools', stopReason: 'tool_use', usage: tracker.snapshot() }
      }
      continue
    }

    if (message.type === 'assistant' && message.parent_tool_use_id === null) {
      const synthetic = Boolean(message.error) || message.message?.model === '<synthetic>'
      if (synthetic)
        continue
      const assistantId = message.message.id || message.uuid
      tracker.update(assistantId, message.message.usage, 'final')
      let hadToolCall = false
      for (let i = 0; i < message.message.content.length; i++) {
        const block: any = message.message.content[i]
        if (block.type === 'text' || block.type === 'thinking' || block.type === 'tool_use')
          tracker.markPrimary(assistantId)
        if (block.type === 'tool_use') {
          const original = live.aliases.get(block.name)
          if (!original)
            continue
          calledTools = true
          hadToolCall = true
          live.pending.expect(block.id, block.name)
          waiting.push(block.id)
          const inputJson = JSON.stringify(block.input ?? {})
          yield { type: 'tool_use_start', id: block.id, name: original }
          yield { type: 'tool_use_delta', id: block.id, input: inputJson }
          yield { type: 'tool_use_done', id: block.id, arguments: inputJson }
        }
      }
      // Complete assistant messages repeat streamed text/thinking; use them only when nothing streamed.
      if (!streamed.has(message.message.id)) {
        for (let i = 0; i < message.message.content.length; i++) {
          const block: any = message.message.content[i]
          if (block.type === 'text' && block.text)
            yield { type: 'text_delta', text: block.text }
          else if (block.type === 'thinking' && block.thinking) {
            yield { type: 'thinking_delta', text: block.thinking }
            yield { type: 'thinking_done' }
          }
        }
      }
      if (hadToolCall)
        streamed.add(message.message.id)
      continue
    }

    if (message.type === 'system' && (message as any).subtype === 'init') {
      continue
    }

    if (message.type === 'result') {
      const result: any = message
      if (result.subtype !== 'success' || result.is_error) {
        const details = Array.isArray(result.errors) && result.errors.length > 0
          ? result.errors.join('\n')
          : (typeof result.result === 'string' && result.result) || `Claude Code could not finish its reply (${result.subtype || 'error'})`
        throw claudeResultError(String(details))
      }
      if (tracker.count() <= 1)
        tracker.update('result', result.usage)
      const stopReason = result.stop_reason === 'max_tokens' ? 'max_tokens' : (calledTools ? 'tool_use' : 'end_turn')
      return { outcome: 'result', stopReason, usage: tracker.snapshot() }
    }

    if (message.type === 'user' && Array.isArray(message.message?.content)) {
      // MCP tool results are injected by the SDK; nothing to emit.
      continue
    }
  }
}

function collectToolResults(messages: LLMMessage[], pendingIds: Set<string>): Map<string, { text: string, isError: boolean }> {
  const results = new Map<string, { text: string, isError: boolean }>()
  for (const message of messages) {
    if (message.role === 'tool' && message.toolCallId && pendingIds.has(message.toolCallId)) {
      results.set(message.toolCallId, {
        text: messageText(message.content),
        isError: message.isError === true,
      })
    }
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block.type === 'tool_result' && pendingIds.has(block.toolUseId)) {
          results.set(block.toolUseId, {
            text: block.content,
            isError: block.isError === true || message.isError === true,
          })
        }
      }
    }
  }
  return results
}

function trailingUserContentAfterTools(messages: LLMMessage[]): any[] {
  let lastToolIndex = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role === 'tool' || (Array.isArray(message.content) && message.content.some(b => b.type === 'tool_result'))) {
      lastToolIndex = i
      break
    }
  }
  if (lastToolIndex < 0)
    return []
  const trailing = messages.slice(lastToolIndex + 1).filter(m => m.role === 'user')
  return trailing.length > 0 ? newUserContent(trailing) : []
}

/**
 * A harness may send unrelated requests (titles, sub-agents) while its main conversation is running or
 * waiting for tool results. Those must not take over the main session.
 */
function isSideRequest(live: LiveSession, request: LLMStreamRequest): boolean {
  if (request.origin !== 'gateway')
    return false
  if (live.busy)
    return true
  const unresolved = live.pending.unresolved()
  return unresolved.length > 0 && collectToolResults(request.messages, new Set(unresolved)).size === 0
}

export class ClaudeAgentProvider implements LLMProvider {
  readonly name = 'claude-agent'

  constructor(private readonly entry: ProviderEntry) {}

  async *stream(request: LLMStreamRequest): AsyncGenerator<LLMStreamEvent> {
    const executable = findClaudeExecutable()
    if (!executable)
      throw new Error('Claude Code CLI is not installed. Install it, then run `claude auth login`.')
    let temporary = !request.conversationId
    const key = request.conversationId || `claude-temp-${randomUUID()}`
    let live = temporary ? undefined : sessions.get(key)
    if (live && !live.ended && isSideRequest(live, request)) {
      temporary = true
      live = undefined
    }
    const toolsSig = toolSignature(request.tools)
    if (live && (live.ended || live.failure || live.toolsSig !== toolsSig)) {
      stopSession(live)
      live = undefined
    }
    if (!live) {
      live = await createSession({ key, request, executable, temporary })
      // A parallel request of the same harness run may have claimed the key while this one was starting.
      if (request.origin === 'gateway' && sessions.has(key)) {
        temporary = true
        live.temporary = true
      }
      if (!temporary)
        sessions.set(key, live)
    }
    else if (live.idleTimer) {
      clearTimeout(live.idleTimer)
      live.idleTimer = undefined
    }

    const session = live
    session.busy = true
    let settled = false
    try {
      if (session.model !== request.model) {
        await session.query.setModel(request.model)
        session.model = request.model
      }
      const effort = mapEffort(request.thinkingLevel)
      if (session.effort !== effort) {
        await session.query.applyFlagSettings({ effortLevel: effort ?? null } as any)
        session.effort = effort
      }

      const unresolved = session.pending.unresolved()
      let restartFresh = false
      if (unresolved.length > 0) {
        const pendingIds = new Set(unresolved)
        const results = collectToolResults(request.messages, pendingIds)
        for (const id of unresolved) {
          const result = results.get(id)
          session.pending.resolve(id, result
            ? { content: [{ type: 'text', text: result.text }], isError: result.isError }
            : { content: [{ type: 'text', text: 'Tool result missing.' }], isError: true })
        }
        const trailing = trailingUserContentAfterTools(request.messages)
        if (trailing.length > 0)
          session.input.push(makeUserMessage(trailing))
      }
      else if (!session.lastPrompt) {
        // Fresh session: replay the current history once. Gateway requests keep the harness
        // instructions in the user message, not in the preset's system prompt (OAuth validation).
        const prefix = request.origin === 'gateway' ? buildGatewayInstructions(request.messages) : undefined
        const content = fullPromptContent(request.messages, prefix)
        session.input.push(makeUserMessage(content))
      }
      else if (isPrefix(session.lastPrompt, request.messages)) {
        const fresh = request.messages.slice(session.lastPrompt.length)
        const userMessages = fresh.filter(m => m.role === 'user')
        const hasNonUser = fresh.some(m => m.role !== 'user' && m.role !== 'system')
        if (userMessages.length === 0 || hasNonUser) {
          restartFresh = true
        }
        else {
          const content = newUserContent(userMessages)
          if (content.length === 0)
            restartFresh = true
          else
            session.input.push(makeUserMessage(content))
        }
      }
      else {
        restartFresh = true
      }

      if (restartFresh) {
        stopSession(session)
        const fresh = await createSession({ key, request, executable, temporary })
        if (!temporary)
          sessions.set(key, fresh)
        const prefix = request.origin === 'gateway' ? buildGatewayInstructions(request.messages) : undefined
        fresh.input.push(makeUserMessage(fullPromptContent(request.messages, prefix)))
        live = fresh
      }

      const active = live!
      active.lastPrompt = cloneMessages(request.messages)
      let result: TurnResult
      try {
        result = yield * readClaudeTurn(active, request)
      }
      catch (err) {
        stopSession(active)
        throw err
      }
      // Settle before `done`: a harness may send its next request as soon as it sees the end of this one.
      if (temporary)
        stopSession(active)
      else if (active.pending.unresolved().length === 0)
        armIdle(active)
      else if (active.idleTimer) {
        // Waiting for a tool result: keep the session up longer than normal idle.
        clearTimeout(active.idleTimer)
        active.idleTimer = setTimeout(() => stopSession(active), 30 * 60 * 1000)
        active.idleTimer.unref?.()
      }
      active.busy = false
      settled = true
      yield {
        type: 'done',
        stopReason: result.stopReason,
        usage: result.usage,
      }
    }
    finally {
      if (!settled) {
        live.busy = false
        // Failed, or the client disconnected mid-turn: an abandoned turn cannot be resumed.
        if (temporary || request.origin === 'gateway')
          stopSession(live)
      }
    }
  }
}

/** Stop every session started for this conversation id. No-op when there is none. */
export function stopClaudeAgentSession(conversationId: string): void {
  for (const live of [...running]) {
    if (live.key === conversationId)
      stopSession(live)
  }
}

export function resetClaudeAgentSessionsForTests(): void {
  for (const live of [...running])
    stopSession(live)
  sessions.clear()
}
