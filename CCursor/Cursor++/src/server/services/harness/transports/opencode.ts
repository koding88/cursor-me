/**
 * opencode over its server API: one private server per turn (see opencodeServer.ts).
 *
 * `opencode run --format json` reports tools only when they are over and cannot ask anything; the
 * server streams every delta and lets questions (forms) and permission requests be answered.
 */
import type { LLMUsage } from '../../../handlers/llm/types'
import type { JsonObject } from '../adapters/types'
import type { HarnessEvent, HarnessToolOutcome } from '../harnessStream'
import type { HarnessQuestion, HarnessTransport, HarnessTransportContext } from '../transport'
import type { OpencodeServer } from './opencodeServer'
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { contentText, errorText, list, num, obj, str, toUsage } from '../adapters/shared'
import { resolveHarnessBinary } from '../harnessBinary'
import { HarnessStream } from '../harnessStream'
import { OPENCODE_MODEL, opencodeEnv, opencodeProviders, projectGuidance } from './opencodeConfig'
import { OpencodeApiError, startOpencodeServer } from './opencodeServer'

const POLL_MS = 100
const DEFAULT_TIMEOUT_MS = 30 * 60_000
/** opencode dies on start when another process is creating the shared database at the same time. */
const START_ATTEMPTS = 4
const START_RETRY_MS = 300
/** opencode retries a failing model call for minutes; the gateway has done its own retries by then. */
const MAX_MODEL_ATTEMPTS = 3
const MAX_RETRY_DELAY_MS = 15_000
const INTERRUPT_WAIT_MS = 1000
/** How often to look whether background work is over, and how long a background command may hold the turn. */
const BACKGROUND_POLL_MS = 500
const BACKGROUND_SHELL_MS = 10 * 60_000
/** A result that has been queued for the model but is not picked up. */
const INBOX_GRACE_MS = 2000
const SETTLE_MS = 100
const MAX_ERROR_CHARS = 1000

const INSTRUCTIONS_KEY = 'cursor_context'
/** opencode's limit is 256 KiB of JSON per entry. */
const MAX_ENTRY_BYTES = 250_000
/** Short enough for any text: a UTF-16 unit takes at most 6 bytes in JSON. */
const ENTRY_CHARS = 40_000

const SKIPPED_QUESTION = 'The user skipped this question. Continue without an answer: make reasonable assumptions and state them.'
const DENIED_PERMISSION = 'The user denied this action. Do not retry it; continue without it.'

interface ToolCall {
  eventId: string
  name: string
  input: JsonObject
}

/** What a finished tool reports, given its metadata. Shared with the `opencode run` parser. */
export function toolOutcome(output: string, failed: boolean, metadata: JsonObject): HarnessToolOutcome {
  const exitCode = typeof metadata.exit === 'number' ? metadata.exit : undefined
  const diff = list(metadata.files).map(file => str(file.patch)).filter(Boolean).join('\n')
  return {
    output,
    isError: failed || (exitCode !== undefined && exitCode !== 0),
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(diff ? { diff } : {}),
  }
}

export function addTokens(usage: LLMUsage | undefined, tokens: JsonObject): LLMUsage {
  const cache = obj(tokens.cache)
  return toUsage(
    num(usage?.inputTokens) + num(tokens.input),
    num(usage?.outputTokens) + num(tokens.output),
    num(usage?.cacheReadTokens) + num(cache.read),
    num(usage?.cacheWriteTokens) + num(cache.write),
  )
}

// ── Forms ──

function toQuestion(field: JsonObject): HarnessQuestion {
  const title = str(field.title)
  const text = str(field.description) || title || str(field.key)
  const base = { id: str(field.key), question: text, ...(title && title !== text ? { header: title } : {}) }
  switch (field.type) {
    case 'boolean':
      return { ...base, options: [{ label: 'Yes' }, { label: 'No' }] }
    case 'external':
      return { ...base, question: `${text}\n${str(field.url)}`, options: [{ label: 'Done' }] }
    default: {
      const options = list(field.options).map(option => ({
        label: str(option.label) || str(option.value),
        ...(str(option.description) ? { description: str(option.description) } : {}),
      }))
      return {
        ...base,
        ...(options.length > 0 ? { options } : {}),
        multiple: field.type === 'multiselect',
        allowCustom: options.length === 0 || field.custom === true,
      }
    }
  }
}

/** The user's answer as the value the field expects, or undefined when it was left open. */
function toFieldValue(field: JsonObject, answer: string | string[] | undefined): unknown {
  const values = [answer ?? []].flat().filter(Boolean)
    .map(label => str(list(field.options).find(option => (str(option.label) || option.value) === label)?.value) || label)
  if (values.length === 0)
    return undefined
  switch (field.type) {
    case 'multiselect':
      return values
    case 'boolean':
      return values[0] === 'Yes'
    case 'external':
      return true
    case 'number':
    case 'integer':
      return Number(values[0])
    default:
      return values.join(', ')
  }
}

// ── Turn ──

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b)
  }
  catch {
    return a === b
  }
}

function idleTimeoutMs(): number {
  const configured = Number(process.env.HARNESS_RUN_TIMEOUT_MS)
  return configured > 0 ? configured : DEFAULT_TIMEOUT_MS
}

class OpencodeTurn {
  readonly stream = new HarnessStream()
  private server: OpencodeServer | undefined
  private readonly configPath: string

  /** This chat's session, and every subagent session below it. */
  private root = ''
  private readonly sessions = new Set<string>()
  /** Calls of all these sessions, by message and call id. Only the root's are shown. */
  private readonly tools = new Map<string, ToolCall>()
  private readonly toolEventIds = new Set<string>()
  /** Subagent session → the call waiting for its result. */
  private readonly subagents = new Map<string, string>()

  private promptedAt = 0
  /** Set while the root session is not running. */
  private idleSince: number | undefined
  private lastBusyAt = 0
  private settling = false
  private openRequests = 0
  private lastActivity = Date.now()

  private finished = false
  private disposed = false
  private cancelled = false
  private error: Error | undefined
  private wake: (() => void) | undefined
  private poll: NodeJS.Timeout | undefined
  private settleTimer: NodeJS.Timeout | undefined

  constructor(private readonly context: HarnessTransportContext, private readonly bin: string) {
    this.configPath = join(context.root, 'config', `opencode-${context.runId}.json`)
  }

  async* events(): AsyncGenerator<HarnessEvent, void, void> {
    if (this.disposed)
      return
    this.poll = setInterval(() => this.tick(), POLL_MS)
    this.start().catch(error => this.finish(error))
    try {
      while (true) {
        const batch = this.stream.drain()
        if (batch.length > 0) {
          yield* batch
          continue
        }
        if (this.finished)
          break
        await new Promise<void>((resolve) => {
          this.wake = resolve
        })
      }
    }
    finally {
      this.dispose()
    }
    this.stream.endThinking()
    this.stream.closeOpenTools(this.cancelled ? 'Cancelled' : 'No result reported')
    yield* this.stream.drain()
    if (this.error && !this.cancelled)
      throw this.error
  }

  dispose(): void {
    if (this.disposed)
      return
    this.disposed = true
    this.finish()
    clearInterval(this.poll)
    clearTimeout(this.settleTimer)
    this.server?.stop()
    try {
      rmSync(this.configPath, { force: true })
    }
    catch {
      // Cleanup must not fail the run.
    }
  }

  private notify(): void {
    this.wake?.()
    this.wake = undefined
  }

  private finish(reason?: unknown): void {
    if (this.finished)
      return
    this.finished = true
    if (reason !== undefined) {
      const message = reason instanceof Error ? reason.message : String(reason)
      this.error = new Error(message.replaceAll(this.context.token, '<token>').slice(0, MAX_ERROR_CHARS))
    }
    this.notify()
  }

  private tick(): void {
    if (this.context.isCancelled())
      void this.cancel()
    else if (this.openRequests === 0 && Date.now() - this.lastActivity > idleTimeoutMs())
      this.finish(new Error('opencode timed out.'))
  }

  /** Let opencode record the turn as interrupted; killing it alone would leave the session half-way. */
  private async cancel(): Promise<void> {
    if (this.cancelled || this.finished)
      return
    this.cancelled = true
    if (this.root) {
      await Promise.race([
        this.api('POST', `/api/session/${this.root}/interrupt`).catch(() => {}),
        sleep(INTERRUPT_WAIT_MS, undefined, { ref: false }),
      ])
    }
    this.finish()
  }

  private api(method: string, path: string, body?: unknown): Promise<unknown> {
    return this.server!.request(method, path, body)
  }

  // ── Start ──

  private async start(): Promise<void> {
    const { context } = this
    mkdirSync(join(context.root, 'config'), { recursive: true, mode: 0o700 })
    writeFileSync(this.configPath, JSON.stringify({
      providers: opencodeProviders(`${context.gatewayUrl}/openai/v1`, context.token),
      ...projectGuidance(context.cwd),
      // No permission rules: opencode's defaults allow everything except reading .env files, and ask for that.
    }, null, 2), { mode: 0o600 })

    await this.startServer()
    if (this.finished)
      return
    await this.server!.subscribe(
      (type, data) => this.onEvent(type, data),
      error => this.finish(error),
    )
    this.root = context.resumeId ? await this.resumeSession(context.resumeId) : await this.createSession()
    this.sessions.add(this.root)
    context.setSessionId(this.root)
    await this.sendInstructions()
    if (this.finished || this.cancelled)
      return
    const prompt = obj(await this.api('POST', `/api/session/${this.root}/prompt`, {
      text: context.prompt,
      files: context.imagePaths.map(path => ({ uri: pathToFileURL(path).href, name: basename(path) })),
    }))
    this.promptedAt = num(obj(prompt.time).created)
  }

  private async startServer(): Promise<void> {
    for (let attempt = 1; !this.finished; attempt++) {
      const password = randomBytes(24).toString('hex')
      this.server = startOpencodeServer(this.bin, {
        cwd: this.context.cwd,
        env: opencodeEnv(this.bin, this.context.home, this.configPath, password),
        password,
      })
      try {
        return await this.server.ready
      }
      catch (error) {
        this.server.stop()
        if (attempt === START_ATTEMPTS)
          throw error
        await sleep(START_RETRY_MS)
      }
    }
  }

  private async createSession(): Promise<string> {
    const { cwd, prompt } = this.context
    const session = obj(await this.api('POST', '/api/session', {
      // A session without a title costs an extra model call to make one up.
      title: prompt.trim().split('\n')[0].slice(0, 80) || 'Cursor chat',
      location: { directory: cwd },
      model: OPENCODE_MODEL,
    }))
    return str(session.id)
  }

  private async resumeSession(id: string): Promise<string> {
    const session = obj(await this.api('GET', `/api/session/${encodeURIComponent(id)}`))
    const model = obj(session.model)
    if (model.providerID !== OPENCODE_MODEL.providerID || model.id !== OPENCODE_MODEL.id)
      await this.api('POST', `/api/session/${id}/model`, { model: OPENCODE_MODEL })
    if (!samePath(str(obj(session.location).directory), this.context.cwd))
      await this.api('POST', `/api/session/${id}/move`, { directory: this.context.cwd })
    return id
  }

  /** Session instruction entries join the system prompt; a changed one is announced to the model. */
  private async sendInstructions(): Promise<void> {
    const path = `/api/experimental/session/${this.root}/instructions/entries`
    const text = this.context.instructions.trim()
    const entries = new Map<string, string>()
    if (Buffer.byteLength(JSON.stringify(text)) <= MAX_ENTRY_BYTES) {
      if (text)
        entries.set(INSTRUCTIONS_KEY, text)
    }
    else {
      for (let start = 0, part = 1; start < text.length; start += ENTRY_CHARS, part++)
        entries.set(`${INSTRUCTIONS_KEY}_${part}`, text.slice(start, start + ENTRY_CHARS))
    }
    if (this.context.resumeId) {
      const stale = list(await this.api('GET', path)).map(entry => str(entry.key))
        .filter(key => key.startsWith(INSTRUCTIONS_KEY) && !entries.has(key))
      for (const key of stale)
        await this.api('DELETE', `${path}/${key}`)
    }
    for (const [key, value] of entries)
      await this.api('PUT', `${path}/${key}`, { value })
  }

  // ── Events ──

  private onEvent(type: string, data: JsonObject): void {
    if (this.finished)
      return
    this.lastActivity = Date.now()
    const session = str(data.sessionID)
    if (type === 'permission.asked')
      void this.answer(() => this.askPermission(data))
    else if (type === 'form.created')
      void this.answer(() => this.askForm(obj(data.form)))
    else if (type === 'session.created' && this.sessions.has(str(data.parentID)))
      this.sessions.add(session)
    else if (this.sessions.has(session))
      this.onSessionEvent(type, data, session === this.root)
    this.notify()
  }

  private onSessionEvent(type: string, data: JsonObject, isRoot: boolean): void {
    switch (type) {
      case 'session.step.ended':
      case 'session.step.failed':
        if (data.tokens)
          this.stream.usage = addTokens(this.stream.usage, obj(data.tokens))
        return
      case 'session.retry.scheduled':
        if (num(data.attempt) > MAX_MODEL_ATTEMPTS || num(data.at) - Date.now() > MAX_RETRY_DELAY_MS)
          this.finish(errorText(data.error, 'The model request failed.'))
        return
      case 'session.tool.input.started':
        this.tools.set(this.toolKey(data), { eventId: this.toolEventId(data), name: str(data.name), input: {} })
        return
      case 'session.tool.called': {
        const tool = this.tools.get(this.toolKey(data))
        if (!tool)
          return
        tool.input = obj(data.input)
        // Questions are shown by the interaction, not as a tool.
        if (isRoot && tool.name !== 'question')
          this.stream.startTool(tool.eventId, tool.name, tool.input)
        return
      }
    }
    if (isRoot)
      this.onRootEvent(type, data)
  }

  private onRootEvent(type: string, data: JsonObject): void {
    switch (type) {
      case 'session.text.started':
        this.stream.breakText()
        break
      case 'session.text.delta':
        this.stream.addText(str(data.delta))
        break
      case 'session.reasoning.delta':
        this.stream.addThinking(str(data.delta))
        break
      case 'session.reasoning.ended':
        this.stream.endThinking()
        break
      case 'session.tool.success':
      case 'session.tool.failed':
        this.finishTool(data, type === 'session.tool.failed')
        break
      case 'session.inbox.enqueued':
        this.finishSubagent(obj(obj(data.item).payload))
        break
      case 'session.execution.started':
        this.idleSince = undefined
        break
      case 'session.execution.succeeded':
        this.idleSince = this.lastBusyAt = Date.now()
        void this.settle()
        break
      case 'session.execution.failed':
        if (!this.cancelled)
          this.finish(errorText(data.error, 'opencode reported an error.'))
        break
      case 'session.execution.interrupted':
        if (!this.cancelled)
          this.finish(`opencode stopped the turn (${str(data.reason)}).`)
        break
    }
  }

  private toolKey(data: JsonObject): string {
    return `${str(data.assistantMessageID)}:${str(data.id)}`
  }

  /** The model's call id, unless the provider has already used it for another call. */
  private toolEventId(data: JsonObject): string {
    const id = this.toolEventIds.has(str(data.id)) ? this.toolKey(data) : str(data.id)
    this.toolEventIds.add(id)
    return id
  }

  private finishTool(data: JsonObject, failed: boolean): void {
    const tool = this.tools.get(this.toolKey(data))
    if (!tool || tool.name === 'question')
      return
    const metadata = obj(data.metadata)
    if (tool.name === 'subagent' && !failed && metadata.status === 'running') {
      // It only says that the subagent was started. The card stays open until its answer arrives.
      this.subagents.set(str(metadata.sessionID), tool.eventId)
      return
    }
    // A call whose input could not be parsed fails without having been started.
    this.stream.startTool(tool.eventId, tool.name, tool.input)
    const output = [failed ? errorText(data.error, 'Tool failed') : '', contentText(data.content)].filter(Boolean).join('\n')
    this.stream.finishTool(tool.eventId, toolOutcome(output, failed, metadata))
  }

  /** Background results are queued for the model as `<background-result …>` text. */
  private finishSubagent(payload: JsonObject): void {
    const metadata = obj(payload.metadata)
    const eventId = this.subagents.get(str(metadata.childID))
    if (metadata.source !== 'subagent' || !eventId)
      return
    this.subagents.delete(str(metadata.childID))
    const output = str(payload.text).replace(/^<background-result[^\n]*\n/, '').replace(/\n?<\/background-result>\s*$/, '')
    this.stream.finishTool(eventId, { output, isError: metadata.state !== 'completed' })
  }

  // ── End of turn ──

  /**
   * The root session going idle is not the end: subagents and background commands wake it again with
   * their results, and they die with the server.
   */
  private async settle(): Promise<void> {
    if (this.settling || this.finished)
      return
    this.settling = true
    try {
      if (await this.isSettled())
        this.finish()
    }
    catch (error) {
      this.finish(error)
    }
    finally {
      this.settling = false
    }
    if (!this.finished && this.idleSince !== undefined)
      this.settleTimer = setTimeout(() => void this.settle(), BACKGROUND_POLL_MS)
  }

  private async isSettled(): Promise<boolean> {
    // In this order: a job that ends in between shows up in the inbox, then as a running session.
    const jobs = list(await this.api('GET', `/api/experimental/job?sessionID=${this.root}&descendants=true`))
      .filter(job => num(obj(job.time).started) >= this.promptedAt && job.persistent !== true)
    const inbox = list(await this.api('GET', `/api/session/${this.root}/inbox`))
    const active = Object.keys(obj(await this.api('GET', '/api/session/active'))).some(id => this.sessions.has(id))
    const { idleSince } = this
    if (idleSince === undefined)
      return false
    if (active || jobs.length > 0) {
      this.lastActivity = this.lastBusyAt = Date.now()
      return !active && jobs.every(job => job.kind === 'shell') && Date.now() - idleSince > BACKGROUND_SHELL_MS
    }
    if (inbox.length > 0 && Date.now() - this.lastBusyAt < INBOX_GRACE_MS)
      return false
    if (this.lastBusyAt > idleSince) {
      // The events of a session that was just woken may still be on their way.
      await sleep(SETTLE_MS)
    }
    return this.idleSince === idleSince
  }

  // ── Questions and permissions ──

  private async answer(ask: () => Promise<void>): Promise<void> {
    if (this.cancelled)
      return
    this.openRequests++
    try {
      await ask()
    }
    catch (error) {
      // 404: it was settled elsewhere, e.g. by an "always" given to another request.
      if (!(error instanceof OpencodeApiError && error.status === 404))
        this.finish(error)
    }
    finally {
      this.openRequests--
      this.lastActivity = Date.now()
    }
  }

  private async askPermission(data: JsonObject): Promise<void> {
    const source = obj(data.source)
    const tool = this.tools.get(`${str(source.messageID)}:${str(source.id)}`)
    const resources = Array.isArray(data.resources) ? data.resources.map(String) : []
    const { decision, remember, message } = await this.context.interaction.requestPermission({
      requestId: str(data.id),
      toolName: tool?.name ?? str(data.action),
      input: tool?.input ?? { resources },
      reason: str(data.message) || `${str(data.action)}: ${resources.join(', ')}`,
      options: [
        { id: 'once', label: 'Allow once' },
        { id: 'always', label: 'Always allow' },
        { id: 'reject', label: 'Reject' },
      ],
    })
    if (this.finished)
      return
    // Without a message, a rejection ends the whole turn.
    await this.api('POST', `/api/session/${str(data.sessionID)}/permission/${str(data.id)}/reply`, decision === 'allow'
      ? { decision: remember ? 'always' : 'once' }
      : { decision: 'reject', message: message || DENIED_PERMISSION })
  }

  private async askForm(form: JsonObject): Promise<void> {
    const metadata = obj(form.metadata)
    const source = obj(metadata.tool)
    const tool = this.tools.get(`${str(source.messageID)}:${str(source.id)}`)
    const fields = list(form.fields).filter(field => field.hidden !== true)
    const path = `/api/session/${str(form.sessionID)}/form/${str(form.id)}`
    const { answers, cancelled } = await this.context.interaction.askQuestion({
      requestId: str(form.id),
      questions: fields.map(toQuestion),
      title: str(form.title),
      ...(tool ? { toolCallId: tool.eventId, toolName: tool.name } : {}),
    })
    if (this.finished)
      return
    if (!cancelled) {
      const answer = Object.fromEntries(fields
        .map(field => [str(field.key), toFieldValue(field, answers[str(field.key)])])
        .filter(([, value]) => value !== undefined))
      try {
        await this.api('POST', `${path}/reply`, { answer })
        return
      }
      catch (error) {
        if (!(error instanceof OpencodeApiError && error.status === 400))
          throw error
        // Not a value the form accepts. It must not stay open, or the turn would never end.
      }
    }
    // Without a message, a dismissed question ends the whole turn.
    await this.api('DELETE', `${path}?message=${encodeURIComponent(SKIPPED_QUESTION)}`)
  }
}

export const runOpencode: HarnessTransport = (context) => {
  const bin = resolveHarnessBinary('opencode')
  if (!bin)
    throw new Error('opencode was not found. Install it, or choose another agent harness in the Cursor++ settings.')
  const turn = new OpencodeTurn(context, bin)
  return {
    events: turn.events(),
    usage: () => turn.stream.usage,
    dispose: () => turn.dispose(),
  }
}
