/**
 * ZCode over its app server: streamed events, and permission requests and questions that wait for an answer.
 *
 * The session runs in ZCode's "build" mode, the one that asks before commands and edits.
 */
import type { JsonObject } from '../adapters/types'
import type { HarnessEvent } from '../harnessStream'
import type { HarnessQuestion, HarnessTransport, HarnessTransportContext } from '../transport'
import type { ServerMessage } from './zcodeAppServer'
import { applyPatch, reversePatch } from 'diff'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, extname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { contentText, errorText, list, num, obj, str, toUsage } from '../adapters/shared'
import { commonBinDirs, resolveHarnessBinary } from '../harnessBinary'
import { HarnessStream } from '../harnessStream'
import { ZcodeAppServer } from './zcodeAppServer'

const DEFAULT_TIMEOUT_MS = 30 * 60_000
const POLL_MS = 100
/** A longer gap means the computer slept; that is not run time. */
const MAX_TICK_MS = 5000
const BACKGROUND_POLL_MS = 1000
/** How long a finished background task may take to start the turn that reports on it. */
const BACKGROUND_SETTLE_MS = 500
const MAX_DIFFED_FILE_BYTES = 1024 * 1024

/** They need host features (a scheduler, chat bots) that only ZCode's desktop app has. */
const HOST_ONLY_TOOLS = ['CronCreate', 'CronDelete', 'CronList', 'CronUpdate', 'ReadTopicResource']
/** Shown to the user as questions, so they get no tool card of their own. */
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
/** ZCode requires an option on every question; this one stands for "type an answer". */
const FREE_TEXT_OPTION = '__zcode_free_text__'
const APPROVE_PLAN = 'approve'
const KEEP_PLANNING = 'Keep planning'

const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL', ...(process.platform === 'win32' ? ['SystemRoot', 'ComSpec', 'PATHEXT'] : [])]

const IMAGE_MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

/** What ZCode calls a session that does not exist or belongs to another folder. */
const UNKNOWN_SESSION = 'project.session-lineage-invalid'

const CANCELLED = new Error('Cancelled')

export function buildZcodeConfig(baseUrl: string, apiKey: string): unknown {
  return {
    schemaVersion: 1,
    config: {
      providerConfigRules: {
        providerRules: [{
          providerId: 'cursorpp',
          providerName: 'Cursor++',
          config: {
            group: 'standard-personal',
            access: { type: 'api-key', apiKey },
            api: { type: 'openai-chat-completions', baseUrl },
            personalModelIds: ['byok'],
          },
        }],
      },
      modelConfigRules: {
        // Without this, ZCode strips attached images from the request.
        providerModelRules: [{
          providerId: 'cursorpp',
          modelId: 'byok',
          config: { properties: { inputFormat: { supportsImage: true } } },
        }],
        manualProviderModelRules: [],
      },
      defaultModelSelection: { providerId: 'cursorpp', modelId: 'byok' },
    },
  }
}

/** One file per run, so conversations starting together keep their own gateway URL. */
export function zcodeConfigPath(home: string, runId: string): string {
  return join(home, '.zcode', 'v2', `provider_config-${runId}.json`)
}

export function zcodeEnv(root: string, home: string, runId: string): Record<string, string> {
  return {
    ZCODE_DATA_BASE_DIR: join(root, 'data'),
    ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: zcodeConfigPath(home, runId),
    ...(process.platform === 'win32' ? { USERPROFILE: home } : {}),
  }
}

function runEnv(bin: string, { root, home, runId }: HarnessTransportContext): Record<string, string> {
  const inherited = INHERITED_ENV.flatMap(name => process.env[name] ? [[name, process.env[name]!]] : [])
  return {
    ...Object.fromEntries(inherited),
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
    ...zcodeEnv(root, home, runId),
  }
}

/** The protocol has no field for a system prompt. */
function promptContent({ instructions, prompt }: HarnessTransportContext): string {
  return instructions.trim() ? `<cursor_context>\n${instructions.trim()}\n</cursor_context>\n\n${prompt}` : prompt
}

// ── Tool results ──

/** The unified diff of an edit and, if the file still matches it, the content before the edit. */
function editOutcome(display: JsonObject, cwd: string): { diff?: string, before?: string } {
  const hunks = list(display.structuredPatch)
  if (display.kind !== 'file_diff' || hunks.length === 0)
    return {}
  const path = str(display.filePath)
  const diff = [
    `--- ${path}`,
    `+++ ${path}`,
    ...hunks.flatMap(hunk => [
      `@@ -${num(hunk.oldStart)},${num(hunk.oldLines)} +${num(hunk.newStart)},${num(hunk.newLines)} @@`,
      ...(Array.isArray(hunk.lines) ? hunk.lines.map(line => str(line)) : []),
    ]),
  ].join('\n')
  if (display.truncated)
    return { diff }
  try {
    const file = isAbsolute(path) ? path : join(cwd, path)
    if (statSync(file).size > MAX_DIFFED_FILE_BYTES)
      return { diff }
    const before = applyPatch(readFileSync(file, 'utf8'), reversePatch({
      oldFileName: path,
      newFileName: path,
      oldHeader: undefined,
      newHeader: undefined,
      hunks: hunks.map(hunk => ({
        oldStart: num(hunk.oldStart),
        oldLines: num(hunk.oldLines),
        newStart: num(hunk.newStart),
        newLines: num(hunk.newLines),
        lines: Array.isArray(hunk.lines) ? hunk.lines.map(line => str(line)) : [],
      })),
    }))
    return before === false ? { diff } : { diff, before }
  }
  catch {
    return { diff }
  }
}

// ── Questions and permissions ──

/** ZCode's `interaction/requestUserInput`: the model's questions, a plan to approve, or an MCP server's form. */
async function answerUserInput(context: HarnessTransportContext, params: JsonObject): Promise<JsonObject> {
  const requestId = str(params.requestId)
  const isPlan = params.toolName === 'ExitPlanMode'
  const raw = list(params.questions)
  const optionsOf = (question: JsonObject): JsonObject[] => list(question.options).filter(option => option.value !== FREE_TEXT_OPTION)
  const questions = raw.map((question, index): HarnessQuestion => {
    const options = optionsOf(question).map(option => ({
      label: str(option.label),
      ...(str(option.description) ? { description: str(option.description) } : {}),
    }))
    const plan = isPlan ? str(obj(params.input).plan) : ''
    return {
      id: `q${index + 1}`,
      question: plan ? `${str(question.question)}\n\n${plan}` : str(question.question),
      ...(str(question.header) ? { header: str(question.header) } : {}),
      ...(options.length > 0 ? { options: isPlan ? [...options, { label: KEEP_PLANNING }] : options } : {}),
      multiple: question.multiSelect === true,
      allowCustom: true,
    }
  })
  const reply = await context.interaction.askQuestion({
    requestId,
    questions,
    ...(isPlan ? { title: 'Plan' } : {}),
    ...(str(params.toolCallId) ? { toolCallId: str(params.toolCallId) } : {}),
    ...(str(params.toolName) ? { toolName: str(params.toolName) } : {}),
  })

  const answers: Record<string, string | string[]> = {}
  raw.forEach((question, index) => {
    const toValue = (label: string): string => str(optionsOf(question).find(option => option.label === label)?.value, label)
    const answer = reply.answers[`q${index + 1}`]
    const values = (Array.isArray(answer) ? answer : [answer ?? '']).filter(value => value.trim()).map(toValue)
    if (values.length > 0)
      answers[str(question.question)] = values.length === 1 ? values[0] : values
  })
  const given = Object.values(answers)
  if (reply.cancelled || given.length === 0 || (isPlan && given[0] === KEEP_PLANNING))
    return { action: 'decline' }
  // ZCode takes any plan answer other than the approval value as feedback on the plan.
  return { action: 'accept', content: isPlan ? { answer: [given[0]].flat().join(', ') || APPROVE_PLAN } : { answers } }
}

async function answerPermission(context: HarnessTransportContext, params: JsonObject): Promise<JsonObject> {
  const options = list(params.options)
  const reply = await context.interaction.requestPermission({
    requestId: str(params.requestId),
    ...(str(params.toolName) ? { toolName: str(params.toolName) } : {}),
    input: obj(params.input),
    ...(str(params.reason) ? { reason: str(params.reason) } : {}),
    options: options.map(option => ({ id: str(option.optionId), label: str(option.name) })),
  })
  const responseOf = (kind: string): JsonObject | undefined => {
    const option = options.find(candidate => candidate.kind === kind)
    return option && obj(option.response)
  }
  if (reply.decision === 'allow')
    return (reply.remember ? responseOf('allow_always') : undefined) ?? responseOf('allow_once') ?? { decision: 'allow' }
  const denied = responseOf('deny') ?? { decision: 'deny' }
  return reply.message?.trim()
    ? { ...denied, reason: `${str(denied.reason)} To tell you how to proceed, the user said:\n${reply.message.trim()}`.trim() }
    : denied
}

// ── Run ──

function runTimeoutMs(): number {
  const configured = Number(process.env.HARNESS_RUN_TIMEOUT_MS)
  return configured > 0 ? configured : DEFAULT_TIMEOUT_MS
}

export const runZcode: HarnessTransport = (context) => {
  const { cwd, home, interaction, runId, token } = context
  const configPath = zcodeConfigPath(home, runId)
  const stream = new HarnessStream()
  let server: ZcodeAppServer | undefined
  let disposed = false
  /** Questions the user has not answered yet; their time does not count against the run. */
  let waiting = 0
  let activeMs = 0
  let lastTick = Date.now()

  let sessionId = ''
  let turnRunning = false
  /** The user's prompt is still being worked on, as opposed to a turn ZCode started for a background task. */
  let promptOpen = false
  let assistantMessageId = ''
  const toolInputs = new Map<string, JsonObject>()
  /** ZCode repeats an unanswered request every second under a new RPC id. */
  const interactions = new Map<string, { rpcId: string | number, result?: JsonObject }>()

  const dispose = (): void => {
    disposed = true
    server?.stop()
    try {
      rmSync(configPath, { force: true })
    }
    catch {
      // Nothing else can be done about a file that refuses to go.
    }
  }

  const interact = (message: ServerMessage, answer: (context: HarnessTransportContext, params: JsonObject) => Promise<JsonObject>, fallback: JsonObject): void => {
    const rpcId = message.id!
    const key = str(message.params.requestId)
    const known = interactions.get(key)
    if (known) {
      known.rpcId = rpcId
      if (known.result)
        server!.respond(rpcId, known.result)
      return
    }
    const entry: { rpcId: string | number, result?: JsonObject } = { rpcId }
    interactions.set(key, entry)
    waiting++
    void answer(context, message.params).catch(() => fallback).then((result) => {
      waiting--
      entry.result = result
      server!.respond(entry.rpcId, result)
    })
  }

  const onRequest = (message: ServerMessage): void => {
    switch (message.method) {
      case 'session/requestRuntimePreferences':
        server!.respond(message.id!, {
          nativeSearchEnhancementsEnabled: true,
          memoryEnabled: true,
          // Otherwise ZCode answers its own questions after a countdown.
          askUserQuestionAutoResolutionEnabled: false,
          // Subagents report within the turn unless the model asks for a background one.
          agentAlwaysBackgroundEnabled: false,
        })
        break
      case 'interaction/requestPermission':
        interact(message, answerPermission, { decision: 'deny', reason: 'The permission request could not be shown to the user.' })
        break
      case 'interaction/requestUserInput':
        interact(message, answerUserInput, { action: 'cancel' })
        break
      default:
        server!.respondUnsupported(message.id!, message.method)
    }
  }

  const onModelStreaming = (payload: JsonObject): void => {
    const messageId = str(payload.assistantMessageId)
    if (messageId && messageId !== assistantMessageId) {
      assistantMessageId = messageId
      stream.breakText()
    }
    switch (payload.kind) {
      case 'text_start':
        stream.breakText()
        break
      case 'text_delta':
        stream.addText(str(payload.delta))
        break
      case 'reasoning_delta':
        stream.addThinking(str(payload.delta))
        break
      case 'reasoning_end':
        stream.endThinking()
        break
      // The arguments are about to be written: nothing more is being thought.
      case 'tool_input_start':
        stream.endThinking()
        break
      case 'tool_call':
        toolInputs.set(str(payload.toolCallId), obj(payload.input))
        break
    }
  }

  const onToolUpdated = (payload: JsonObject): void => {
    // A subagent's tool call, mirrored into the main session; its outcome is the Agent tool's result.
    if (payload.source === 'subagent')
      return
    const id = str(payload.toolCallId)
    switch (payload.kind) {
      case 'scheduled':
        // The input is left out when it was already streamed.
        if (!QUESTION_TOOLS.has(str(payload.toolName)))
          stream.startTool(id, str(payload.toolName), payload.input ? obj(payload.input) : toolInputs.get(id) ?? {})
        toolInputs.delete(id)
        break
      case 'result': {
        const result = obj(payload.result)
        const { exitCode } = obj(obj(obj(result.perf).detail).command)
        stream.finishTool(id, {
          output: contentText(result.content) || (result.success === false ? errorText(result.error, 'Tool failed') : ''),
          isError: result.success === false || (typeof exitCode === 'number' && exitCode !== 0),
          ...(typeof exitCode === 'number' ? { exitCode } : {}),
          ...editOutcome(obj(result.display), cwd),
        })
        break
      }
      case 'error':
        stream.finishTool(id, { output: errorText(payload.error, 'Tool failed'), isError: true })
        break
    }
  }

  const onTurnCompleted = (payload: JsonObject): void => {
    turnRunning = false
    promptOpen = false
    const usage = obj(payload.usage)
    const cacheRead = num(usage.cacheReadTokens)
    const cacheWrite = num(usage.cacheWriteTokens)
    // ZCode counts cached tokens as input.
    const input = Math.max(0, num(usage.inputTokens) - cacheRead - cacheWrite)
    const total = stream.usage
    stream.usage = toUsage(
      input + (total?.inputTokens ?? 0),
      num(usage.outputTokens) + (total?.outputTokens ?? 0),
      cacheRead + (total?.cacheReadTokens ?? 0),
      cacheWrite + (total?.cacheWriteTokens ?? 0),
    )
    const resultType = str(payload.resultType)
    if (resultType.startsWith('error'))
      throw new Error(`ZCode stopped (${resultType}).`)
    stream.addFinalText(str(payload.response))
  }

  const onEvent = (event: JsonObject): void => {
    if (event.sessionId !== sessionId)
      return
    const payload = obj(event.payload)
    switch (event.type) {
      case 'turn.started':
        turnRunning = true
        stream.breakText()
        break
      case 'model.streaming':
        onModelStreaming(payload)
        break
      case 'tool.updated':
        onToolUpdated(payload)
        break
      case 'turn.completed':
        onTurnCompleted(payload)
        break
      case 'turn.failed': {
        const message = errorText(payload.error, 'ZCode reported an error.')
        const cause = str(obj(payload.error).underlyingErrorMessage)
        throw new Error(cause && !message.includes(cause) ? `${message} ${cause}` : message)
      }
    }
  }

  /** The end of a prompt that never became a turn: it was rejected, or was a command ZCode handled itself. */
  const onStateUpdated = ({ sessionId: id, reason }: JsonObject): void => {
    if (!promptOpen || id !== sessionId || (reason !== 'prompt_completed' && reason !== 'prompt_failed'))
      return
    turnRunning = false
    promptOpen = false
    if (reason === 'prompt_failed')
      throw new Error('ZCode could not run the prompt.')
  }

  const checkLimits = (): void => {
    if (disposed || context.isCancelled())
      throw CANCELLED
    const now = Date.now()
    if (waiting === 0)
      activeMs += Math.min(now - lastTick, MAX_TICK_MS)
    lastTick = now
    if (activeMs > runTimeoutMs())
      throw new Error('ZCode timed out.')
  }

  /** Handle what the server sends next, for at most one poll interval. */
  async function* pump(): AsyncGenerator<HarnessEvent, void, void> {
    checkLimits()
    const message = await server!.next(POLL_MS)
    checkLimits()
    if (message === null)
      throw new Error(server!.failure())
    if (!message)
      return
    if (message.id !== undefined) {
      // The tool card must be up before the question about it.
      yield* stream.drain()
      onRequest(message)
    }
    else if (message.method === 'session/event') {
      onEvent(message.params)
    }
    else if (message.method === 'state.updated') {
      onStateUpdated(message.params)
    }
    yield* stream.drain()
  }

  /** Keeps serving the server while it works on our request: it asks us things before it answers. */
  async function* call(method: string, params: JsonObject): AsyncGenerator<HarnessEvent, JsonObject, void> {
    let outcome: { result: JsonObject } | { error: Error } | undefined
    void server!.request(method, params).then(
      (result) => { outcome = { result } },
      (error: Error) => { outcome = { error } },
    )
    while (!outcome)
      yield* pump()
    if ('error' in outcome)
      throw outcome.error.message === UNKNOWN_SESSION ? new Error('ZCode session not found for this folder.') : outcome.error
    return outcome.result
  }

  async function* openSession(): AsyncGenerator<HarnessEvent, void, void> {
    const shared = { workspace: { workspacePath: cwd, workspaceKey: cwd }, toolDenylist: HOST_ONLY_TOOLS }
    const snapshot = context.resumeId
      ? yield* call('session/resume', { ...shared, sessionId: context.resumeId })
      : yield* call('session/create', { ...shared, mode: 'build', titleGenerationEnabled: false })
    const session = obj(snapshot.session)
    sessionId = str(session.sessionId)
    if (!sessionId)
      throw new Error('ZCode did not report a session.')
    context.setSessionId(sessionId)
    // A session the model left in plan mode stays there until the user approves its plan.
    if (session.mode !== 'build' && session.mode !== 'plan')
      yield* call('session/setMode', { sessionId, mode: 'build' })
    yield* call('session/subscribe', { sessionId, deliveryKind: 'desktop-continuous' })
  }

  async function* pumpFor(ms: number): AsyncGenerator<HarnessEvent, void, void> {
    const until = Date.now() + ms
    while (!turnRunning && Date.now() < until)
      yield* pump()
  }

  /**
   * Background subagents and commands die with the process, and ZCode starts a new turn when one ends.
   * So wait for them, as `zcode --prompt` does. Ends once a new turn is running or nothing is left.
   */
  async function* awaitBackgroundWork(): AsyncGenerator<HarnessEvent, void, void> {
    let hadWork = false
    while (!turnRunning) {
      const { projection } = yield* call('session/read', { sessionId, messageLimit: 1 })
      if (list(obj(projection).backgroundJobs).some(job => job.status === 'running')) {
        hadWork = true
        yield* pumpFor(BACKGROUND_POLL_MS)
        continue
      }
      if (hadWork)
        yield* pumpFor(BACKGROUND_SETTLE_MS)
      return
    }
  }

  async function* events(): AsyncGenerator<HarnessEvent, void, void> {
    try {
      checkLimits()
      const bin = resolveHarnessBinary('zcode')
      if (!bin)
        throw new Error('ZCode was not found. Install it, or choose another agent harness in the Cursor++ settings.')
      mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 })
      writeFileSync(configPath, JSON.stringify(buildZcodeConfig(`${context.gatewayUrl}/openai/v1`, token), null, 2), { mode: 0o600 })
      server = new ZcodeAppServer(bin, ['app-server', '--stdio', '--cwd', cwd, '--no-color'], { cwd, env: runEnv(bin, context) })

      yield* openSession()
      turnRunning = true
      promptOpen = true
      yield* call('session/send', {
        sessionId,
        content: promptContent(context),
        ...(context.imagePaths.length > 0
          ? {
              attachments: context.imagePaths.map(path => ({
                kind: 'image',
                localPath: path,
                filename: basename(path),
                mimeType: IMAGE_MIME[extname(path).toLowerCase()] ?? 'image/png',
              })),
            }
          : {}),
      })
      do {
        while (turnRunning)
          yield* pump()
        yield* awaitBackgroundWork()
      } while (turnRunning)
      stream.endThinking()
      stream.closeOpenTools('No result reported')
      yield* stream.drain()
    }
    catch (error) {
      const cancelled = error === CANCELLED || disposed || context.isCancelled()
      // Free the CLI now: the consumer may take its time over the last events.
      dispose()
      stream.endThinking()
      stream.closeOpenTools(cancelled ? 'Cancelled' : 'No result reported')
      yield* stream.drain()
      if (!cancelled)
        throw new Error((error as Error).message.replaceAll(token, '<token>'))
    }
    finally {
      dispose()
    }
  }

  return { events: events(), usage: () => stream.usage, dispose }
}
