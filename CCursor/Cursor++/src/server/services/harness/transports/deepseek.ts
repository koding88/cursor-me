/**
 * DeepSeek Harness over its SDK profile: `dsh --profile sdk`, newline-delimited JSON-RPC 2.0 on stdio.
 *
 * The SDK wire reports durable session events only, one message per finished model step, and it has no
 * per-session system prompt. A small Cordis plugin, loaded with `--patch` for this run only, adds both:
 * it forwards dsh's in-process `agent/assistant-stream` frames as `ccursor/assistant-stream` notifications
 * and registers the Cursor++ instructions as a system prompt section.
 *
 * Approvals (`approval/request`) and questions (`user-question/ask`) are requests from dsh to us. The
 * protocol has no cancel method: a turn is abandoned by ending the process, and dsh repairs the
 * interrupted turn when the session is resumed.
 */
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { JsonObject } from '../adapters/types'
import type { HarnessEvent } from '../harnessStream'
import type { HarnessQuestion, HarnessTransport, HarnessTransportContext } from '../transport'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, extname, join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { computeDiffFromContents } from '../../../handlers/agent/toolkit/definitions/ApplyPatch'
import { contentText, errorText, list, num, obj, str, toUsage } from '../adapters/shared'
import { commonBinDirs, resolveHarnessBinary } from '../harnessBinary'
import { HarnessStream } from '../harnessStream'

const NAME = 'DeepSeek Harness'
/** The gateway picks the real model; dsh only needs a route and model id it knows. */
const PROVIDER = 'deepseek-official'
const MODEL = 'deepseek-flash'
/** dsh's own default: sandboxed to the workspace, and anything wider asks for approval. */
const PERMISSION_MODE = 'workspace-write'
const QUESTION_TOOL = 'ask_user_question'
const STREAM_METHOD = 'ccursor/assistant-stream'

const CANCEL_POLL_MS = 100
const KILL_GRACE_MS = 2000
const STARTUP_TIMEOUT_MS = 60_000
/** After the process exits, a job it left behind can hold stdout open. */
const EXIT_DRAIN_MS = 1000
const STDERR_TAIL_CHARS = 2000

const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL']
const WINDOWS_ENV = ['SystemRoot', 'ComSpec', 'PATHEXT']
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}
const EXIT_CODE = /\n?\[exit code: (\d+)\]\s*$/

/**
 * Changes to the SDK profile. The DeepSeek web search providers would send the gateway token to
 * api.deepseek.com. Schedules are stored per runtime home, not per conversation: a due reminder of
 * another chat would run inside this one's process, and none fires once the turn is over.
 */
const PROFILE_PATCH: JsonObject[] = [
  ...['web-search-deepseek', 'web-deepseek-api', 'schedule', 'tool-schedule'].map(id => ({ id, disabled: true })),
  { id: 'tool-web', config: { fetch: true, search: false } },
]

function bridgeSource(instructions: string): string {
  const section = instructions.trim()
    ? `The user's editor, Cursor, supplies these rules, skills and context for this conversation:\n<cursor_context>\n${instructions.trim()}\n</cursor_context>`
    : ''
  return `export const name = 'ccursor-bridge'
export const inject = ['systemPrompt']
const section = ${JSON.stringify(section)}
export function apply(ctx) {
  if (section)
    ctx.systemPrompt.section({ name: 'ccursor:context', order: 9000, interpolate: false, text: section })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const chunk = frame.chunk
    if (frame.type !== 'chunk' || (chunk.type !== 'text-delta' && chunk.type !== 'reasoning-delta'))
      return
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: '${STREAM_METHOD}', params: { sessionId: String(agent.session.id), type: chunk.type, text: chunk.text } }) + '\\n')
  }, { global: true })
}
`
}

/** Write the run's plugin and profile patch; JSON is valid YAML. Returns the patch path. */
function writePatch(dir: string, instructions: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const bridge = join(dir, 'bridge.mjs')
  const patch = join(dir, 'cordis.patch.yml')
  writeFileSync(bridge, bridgeSource(instructions), { mode: 0o600 })
  writeFileSync(patch, JSON.stringify([
    ...PROFILE_PATCH,
    { insert: [{ id: 'ccursor-bridge', name: pathToFileURL(bridge).href }] },
  ]), { mode: 0o600 })
  return patch
}

function buildEnv(bin: string, { root, home, gatewayUrl, token }: HarnessTransportContext): Record<string, string> {
  const env: Record<string, string> = {
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
    DSH_HOME: join(root, 'dsh-home'),
    DEEPSEEK_BASE_URL: `${gatewayUrl}/anthropic`,
    DEEPSEEK_API_KEY: token,
  }
  for (const name of [...INHERITED_ENV, ...(process.platform === 'win32' ? WINDOWS_ENV : [])]) {
    const value = process.env[name]
    if (value)
      env[name] = value
  }
  return env
}

function promptBlocks(prompt: string, imagePaths: string[]): JsonObject[] {
  const blocks: JsonObject[] = []
  let text = prompt
  for (const path of imagePaths) {
    const mimeType = IMAGE_TYPES[extname(path).toLowerCase()]
    if (mimeType)
      blocks.push({ type: 'image', data: readFileSync(path).toString('base64'), mimeType, name: basename(path) })
    else
      text += `\n\nAttached file: ${path}`
  }
  return [{ type: 'text', text }, ...blocks]
}

function parseArguments(value: unknown): JsonObject {
  try {
    return obj(JSON.parse(str(value)))
  }
  catch {
    return {}
  }
}

function toQuestion(item: JsonObject): HarnessQuestion {
  const detail = str(item.detail)
  return {
    id: str(item.id),
    question: detail ? `${str(item.question)}\n\n${detail}` : str(item.question),
    ...(str(item.header) ? { header: str(item.header) } : {}),
    options: list(item.options).map(option => ({
      label: str(option.label),
      ...(str(option.description) ? { description: str(option.description) } : {}),
    })),
    multiple: item.multiSelect === true,
    // A permission decision has fixed actions only.
    allowCustom: obj(item.intent).kind !== 'approval',
  }
}

/** dsh wants every question answered exactly once: option labels in `selected`, typed text in `custom`. */
function toAnswer(question: HarnessQuestion, answer: string | string[] | undefined): JsonObject {
  const values = (Array.isArray(answer) ? answer : [answer ?? '']).filter(Boolean)
  const labels = new Set(question.options?.map(option => option.label))
  const custom = values.filter(value => !labels.has(value)).join(', ')
  return { id: question.id, selected: values.filter(value => labels.has(value)), ...(custom ? { custom } : {}) }
}

/** Unified diff of the hunks dsh attaches to a write or edit result. */
function metaDiff(meta: JsonObject): string | undefined {
  const diffs = list(meta.diffs)
  if (diffs.length === 0)
    return undefined
  // Hunk texts come without their final newline, which would show up as a change of its own.
  const lines = (text: string): string => text ? `${text}\n` : ''
  return diffs.map(diff => computeDiffFromContents(lines(str(diff.oldText)), lines(str(diff.newText))).diffString).join('\n')
}

/** One `dsh` process and its JSON-RPC peer. */
class Connection {
  onRequest: (method: string, params: JsonObject) => Promise<unknown> = async () => ({})
  onNotification: (method: string, params: JsonObject) => void = () => {}
  /** Resolves with the reason once the process is gone. */
  readonly closed: Promise<string>

  private readonly child: ChildProcessWithoutNullStreams
  private readonly pending = new Map<number, { resolve: (value: unknown) => void, reject: (error: Error) => void }>()
  private nextId = 0
  private partial = ''
  private stderr = ''
  private exited = false
  private stopping = false

  constructor(bin: string, args: string[], cwd: string, env: Record<string, string>) {
    this.child = spawn(bin, args, { cwd, env, stdio: 'pipe', detached: process.platform !== 'win32', windowsHide: true })
    const { child } = this
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.read(chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL_CHARS)
    })
    for (const stdio of [child.stdin, child.stdout, child.stderr])
      stdio.on('error', () => {})
    this.closed = new Promise((resolve) => {
      const close = (reason: string): void => {
        this.exited = true
        for (const { reject } of this.pending.values())
          reject(new Error(reason))
        this.pending.clear()
        resolve(reason)
      }
      child.on('error', error => close(`${NAME} could not be started: ${error.message}`))
      const exitReason = (code: number | null, signal: NodeJS.Signals | null): string =>
        this.stderr.trim() || `${NAME} exited with ${code === null ? `signal ${signal}` : `code ${code}`}.`
      child.on('exit', (code, signal) => {
        this.exited = true
        setTimeout(() => close(exitReason(code, signal)), EXIT_DRAIN_MS).unref()
      })
      child.on('close', (code, signal) => close(exitReason(code, signal)))
    })
  }

  private read(chunk: string): void {
    const lines = (this.partial + chunk).split('\n')
    this.partial = lines.pop()!
    for (const line of lines) {
      let message: JsonObject
      try {
        message = obj(JSON.parse(line))
      }
      catch {
        continue
      }
      this.receive(message)
    }
  }

  private receive(message: JsonObject): void {
    const { id, method } = message
    if (typeof method === 'string' && id !== undefined) {
      this.onRequest(method, obj(message.params)).then(
        result => this.send({ id, result }),
        (error: Error) => this.send({ id, error: { code: -32603, message: error.message } }),
      )
    }
    else if (typeof method === 'string') {
      this.onNotification(method, obj(message.params))
    }
    else if (typeof id === 'number') {
      const pending = this.pending.get(id)
      this.pending.delete(id)
      if (message.error)
        pending?.reject(new Error(errorText(message.error, `${NAME} reported an error.`)))
      else
        pending?.resolve(message.result)
    }
  }

  private send(message: JsonObject): void {
    if (!this.exited && this.child.stdin.writable)
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  }

  async request(method: string, params?: JsonObject): Promise<unknown> {
    if (this.exited)
      throw new Error(await this.closed)
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.send({ id, method, ...(params ? { params } : {}) })
    })
  }

  private signal(signal: NodeJS.Signals): void {
    try {
      process.kill(-this.child.pid!, signal)
    }
    catch {
      // Already gone.
    }
  }

  /** SIGTERM lets dsh save the session and stop its own shells, which run in process groups of their own. */
  stop(): void {
    if (this.stopping)
      return
    this.stopping = true
    const { pid } = this.child
    if (pid === undefined)
      return
    if (process.platform === 'win32') {
      if (!this.exited)
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => this.child.kill())
      return
    }
    this.signal('SIGTERM')
    setTimeout(() => this.signal('SIGKILL'), KILL_GRACE_MS).unref()
  }

  /** Stop and wait until the process has released the session, so the next turn can resume it. */
  async stopped(): Promise<void> {
    this.stop()
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      this.closed,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, KILL_GRACE_MS + EXIT_DRAIN_MS)
      }),
    ])
    clearTimeout(timer)
  }

  destroy(): void {
    this.stop()
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    this.child.stderr.destroy()
  }
}

/** Translates the session's notifications into HarnessStream calls. */
class Turn {
  readonly stream = new HarnessStream()
  private readonly inputs = new Map<string, JsonObject>()
  /** Question tool calls not yet matched to the question dsh sends for them. */
  private readonly questionCalls: string[] = []
  private stepText = ''
  private stepThinking = ''

  constructor(readonly sessionId: string) {}

  input(callId: string): JsonObject | undefined {
    return this.inputs.get(callId)
  }

  takeQuestionCall(): string | undefined {
    return this.questionCalls.shift()
  }

  notification(method: string, params: JsonObject): void {
    if (method === 'session.event') {
      const event = obj(params.event)
      const data = obj(event.data)
      // Calls of subagents are kept too: their approvals come to us as well.
      if (event.type === 'tool/call')
        this.inputs.set(str(data.callId), parseArguments(data.arguments))
      // Subagents have sessions of their own; the chat shows the root one.
      if (params.sessionId === this.sessionId)
        this.event(str(event.type), data)
    }
    else if (method === STREAM_METHOD && params.sessionId === this.sessionId) {
      const text = str(params.text)
      if (params.type === 'reasoning-delta') {
        this.stepThinking += text
        this.stream.addThinking(text)
      }
      else {
        this.stepText += text
        this.stream.addText(text)
      }
    }
  }

  private event(type: string, data: JsonObject): void {
    const { stream } = this
    switch (type) {
      case 'step/start':
        stream.breakText()
        this.stepText = ''
        this.stepThinking = ''
        break
      case 'assistant/message':
        this.message(data)
        break
      case 'tool/call': {
        const callId = str(data.callId)
        if (data.name === QUESTION_TOOL)
          this.questionCalls.push(callId)
        else
          stream.startTool(callId, str(data.name), this.inputs.get(callId) ?? {})
        break
      }
      case 'tool/result':
        this.toolResult(data)
        break
      case 'turn/end': {
        const reason = obj(data.reason)
        stream.endThinking()
        stream.completed = reason.kind === 'completed'
        stream.error = stream.completed
          ? undefined
          : reason.kind === 'max-tokens'
            ? `${NAME} stopped because the model reached its output limit.`
            : errorText(reason, `${NAME} stopped (${str(reason.kind) || 'unknown reason'}).`)
        break
      }
    }
  }

  /** The finished step. Its text was already streamed, unless the bridge plugin missed it. */
  private message(data: JsonObject): void {
    const { stream } = this
    for (const block of list(obj(data.message).content)) {
      if (block.type === 'reasoning' && !this.stepThinking)
        stream.addThinking(str(block.text))
      else if (block.type === 'text' && !this.stepText)
        stream.addText(str(block.text))
    }
    stream.endThinking()
    const usage = obj(data.usage)
    const previous = stream.usage
    if (data.usage) {
      stream.usage = toUsage(
        num(previous?.inputTokens) + num(usage.inputTokens),
        num(previous?.outputTokens) + num(usage.outputTokens),
        num(previous?.cacheReadTokens) + num(usage.cacheReadTokens),
        num(previous?.cacheWriteTokens) + num(usage.cacheWriteTokens),
      )
    }
  }

  private toolResult(data: JsonObject): void {
    const message = obj(data.message)
    const meta = obj(data.meta)
    const callId = str(message.toolCallId)
    const text = contentText(message.content)
    const exitCode = EXIT_CODE.exec(text)?.[1]
    // `read` wraps the file in markup for the model; its metadata has the plain lines.
    const lines = Array.isArray(meta.lines) ? list(meta.lines).map(line => str(line.text)).join('\n') : undefined
    const diff = metaDiff(meta)
    this.stream.finishTool(callId, {
      output: lines ?? (exitCode ? text.replace(EXIT_CODE, '') : text || errorText(data.error, '')),
      isError: message.isError === true || Number(exitCode ?? 0) !== 0,
      ...(exitCode ? { exitCode: Number(exitCode) } : {}),
      ...(diff ? { diff } : {}),
    })
  }
}

export const runDeepseek: HarnessTransport = (context) => {
  const { runId, root, cwd, token, interaction, resumeId } = context
  const bin = resolveHarnessBinary('deepseek')
  if (!bin)
    throw new Error(`${NAME} was not found. Install it, or choose another agent harness in the Cursor++ settings.`)

  const runDir = join(root, 'runs', runId)
  const turn = new Turn(resumeId ?? `ccursor-${randomUUID()}`)
  const { stream } = turn
  let connection: Connection | undefined
  let disposed = false

  const removeFiles = (): void => {
    try {
      rmSync(runDir, { recursive: true, force: true })
    }
    catch {
      // Nothing the user could do about it.
    }
  }

  const answer = async (method: string, params: JsonObject): Promise<unknown> => {
    if (method === 'approval/request') {
      const callId = str(params.callId)
      const { decision } = await interaction.requestPermission({
        requestId: randomUUID(),
        toolName: str(params.toolName),
        input: turn.input(callId),
        ...(str(params.reason) ? { reason: str(params.reason) } : {}),
        // Approvals are one-shot in this protocol, so there is no "always allow".
        options: [{ id: 'allowed-once', label: 'Allow once' }, { id: 'rejected', label: 'Reject' }],
      })
      return { outcome: decision === 'allow' ? 'allowed-once' : 'rejected' }
    }
    if (method === 'user-question/ask') {
      const items = list(params.questions)
      const questions = items.map(toQuestion)
      // Plan reviews and similar come from tools that have a card of their own.
      const toolCallId = items.some(item => item.intent) ? undefined : turn.takeQuestionCall()
      const reply = await interaction.askQuestion({
        requestId: str(params.requestId) || randomUUID(),
        questions,
        ...(toolCallId ? { toolCallId, toolName: QUESTION_TOOL } : {}),
      })
      if (reply.cancelled)
        return { cancelled: true }
      return { answers: questions.map(question => toAnswer(question, reply.answers[question.id])) }
    }
    throw new Error(`method not supported: ${method}`)
  }

  const converse = async (rpc: Connection): Promise<void> => {
    await rpc.request('initialize', {
      cwd,
      provider: PROVIDER,
      model: MODEL,
      approvalRequests: true,
      capabilities: { userQuestions: true },
    })
    const { sessionId } = turn
    if (resumeId) {
      try {
        await rpc.request('session/resume', { sessionId, permissionMode: PERMISSION_MODE })
      }
      catch (error) {
        throw new Error(`Session resume failed: ${(error as Error).message}`)
      }
    }
    await rpc.request('session/prompt', { sessionId, contentBlocks: promptBlocks(context.prompt, context.imagePaths) })
    context.setSessionId(sessionId)
    // Answered once the agent and its subagents are idle, after every notification of the turn.
    await rpc.request('session/wait', { sessionId })
  }

  async function* run(): AsyncGenerator<HarnessEvent, void, void> {
    let wake = (): void => {}
    let settled = false
    let cancelled = false
    let failure: string | undefined
    if (disposed || context.isCancelled())
      return

    const rpc = new Connection(bin!, ['--profile', 'sdk', '--patch', writePatch(runDir, context.instructions)], cwd, buildEnv(bin!, context))
    connection = rpc
    const finish = (error?: string): void => {
      if (settled)
        return
      settled = true
      failure = error
      wake()
    }
    const startup = setTimeout(finish, STARTUP_TIMEOUT_MS, `${NAME} did not start in time.`)
    const cancelPoll = setInterval(() => {
      if (context.isCancelled()) {
        cancelled = true
        finish()
      }
    }, CANCEL_POLL_MS)
    rpc.onRequest = answer
    rpc.onNotification = (method, params) => {
      if (settled)
        return
      clearTimeout(startup)
      turn.notification(method, params)
      wake()
    }
    converse(rpc).then(() => finish(), (error: Error) => finish(error.message))

    try {
      while (true) {
        const next = new Promise<void>((resolve) => {
          wake = resolve
        })
        yield* stream.drain()
        if (settled)
          break
        await next
      }
      stream.endThinking()
      stream.closeOpenTools(cancelled ? 'Cancelled' : 'No result reported')
      yield* stream.drain()
      await rpc.stopped()
    }
    finally {
      clearTimeout(startup)
      clearInterval(cancelPoll)
      rpc.destroy()
      removeFiles()
    }
    const message = cancelled || disposed ? undefined : failure ?? stream.error ?? (stream.completed ? undefined : `${NAME} ended without reporting a result.`)
    if (message)
      throw new Error(message.replaceAll(token, '<token>'))
  }

  return {
    events: run(),
    usage: () => stream.usage,
    dispose: () => {
      disposed = true
      connection?.destroy()
      removeFiles()
    },
  }
}
