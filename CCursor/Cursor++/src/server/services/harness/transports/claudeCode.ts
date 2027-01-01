/**
 * Claude Code through its Agent SDK, over the gateway's Anthropic Messages wire.
 *
 * The SDK drives the installed `claude` binary over stdin/stdout. Unlike plain `claude -p` that gives us a
 * way to answer: tool approvals and AskUserQuestion arrive in `canUseTool`. Instructions and settings also
 * travel over stdin, so neither they nor the run's token show up in the process list.
 */
import type { CanUseTool, Options, PermissionResult, PermissionUpdate, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ChildProcess, ChildProcessWithoutNullStreams } from 'node:child_process'
import type { JsonObject } from '../adapters/types'
import type { HarnessEvent } from '../harnessStream'
import type { HarnessQuestion, HarnessTransport, HarnessTransportContext } from '../transport'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { delimiter, dirname, extname, join } from 'node:path'
import process from 'node:process'
import { list, obj, str } from '../adapters/shared'
import { commonBinDirs, resolveHarnessBinary } from '../harnessBinary'
import { HarnessStream } from '../harnessStream'
import { createClaudeParser, QUESTION_TOOL } from './claudeCodeEvents'
import { isolateFromUserConfig } from './claudeCodeIsolation'

const POLL_MS = 100
const KILL_GRACE_MS = 2000
/** How long a finished CLI may take to exit by itself once its stdin is closed. */
const EXIT_GRACE_MS = 1000
/** CLIs that do not report `idle` are considered done this long after their result. */
const RESULT_GRACE_MS = 3000
const DRAIN_LIMIT_MS = 2000
const DEFAULT_TIMEOUT_MS = 30 * 60_000
const STDERR_TAIL_CHARS = 2000

const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL', ...(process.platform === 'win32' ? ['SystemRoot', 'ComSpec', 'PATHEXT'] : [])]
const STDERR_NOISE = /^\[claude-code:unrecognized_model\].*$/gm
const SDK_ERROR_PREFIX = /^Claude Code returned an error result: /

/** These act after the turn, when the process is gone. */
const UNAVAILABLE_TOOLS = ['CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'Monitor']

/** Project settings may set environment variables; these would send the run to another provider. */
const OTHER_PROVIDERS = ['BEDROCK', 'VERTEX', 'FOUNDRY', 'MANTLE', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD', 'GATEWAY']

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' } as const

type UserContent = Exclude<SDKUserMessage['message']['content'], string>

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

// ── "Always allow" ──

interface Remembered {
  allow: string[]
  directories: string[]
  acceptEdits: boolean
}

/** What the user chose to always allow, per session: Claude Code itself forgets it when the process ends. */
const remembered = new Map<string, Remembered>()

function remember(sessionId: string, updates: PermissionUpdate[]): void {
  const saved = remembered.get(sessionId) ?? { allow: [], directories: [], acceptEdits: false }
  for (const update of updates) {
    if (update.type === 'addRules' && update.behavior === 'allow')
      saved.allow.push(...update.rules.map(rule => rule.ruleContent ? `${rule.toolName}(${rule.ruleContent.replace(/[\\()]/g, '\\$&')})` : rule.toolName))
    else if (update.type === 'addDirectories')
      saved.directories.push(...update.directories)
    else if (update.type === 'setMode' && update.mode === 'acceptEdits')
      saved.acceptEdits = true
  }
  remembered.set(sessionId, saved)
}

// ── Launch ──

function buildEnv(context: HarnessTransportContext, bin: string): Record<string, string> {
  const env: Record<string, string> = {
    // A GUI-launched Cursor has a minimal PATH; tools still need to find `node` and friends.
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: context.home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
    // Sessions, memory and global state live here instead of ~/.claude.
    CLAUDE_CONFIG_DIR: join(context.root, 'claude-config'),
    // The default of 10 retries even a rejected API key for minutes before reporting it.
    CLAUDE_CODE_MAX_RETRIES: '3',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // The process ends with the turn, so nothing can keep running behind it; subagents run in the foreground.
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    // Reports `idle`, the only reliable sign that no further result follows.
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
  }
  for (const name of INHERITED_ENV) {
    const value = process.env[name]
    if (value)
      env[name] = value
  }
  return { ...env, ...gatewayEnv(context) }
}

function gatewayEnv({ gatewayUrl, token }: HarnessTransportContext): Record<string, string> {
  return { ANTHROPIC_BASE_URL: `${gatewayUrl}/anthropic`, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_API_KEY: token }
}

function buildOptions(context: HarnessTransportContext, bin: string): Options {
  const isolation = isolateFromUserConfig(context.cwd)
  const allowed = context.resumeId ? remembered.get(context.resumeId) : undefined
  return {
    pathToClaudeCodeExecutable: bin,
    cwd: context.cwd,
    env: buildEnv(context, bin),
    model: 'byok',
    thinking: { type: 'adaptive', display: 'summarized' },
    tools: { type: 'preset', preset: 'claude_code' },
    disallowedTools: UNAVAILABLE_TOOLS,
    permissionMode: allowed?.acceptEdits ? 'acceptEdits' : 'default',
    ...(allowed?.directories.length ? { additionalDirectories: allowed.directories } : {}),
    includePartialMessages: true,
    // The workspace's CLAUDE.md, rules, skills, agents and settings.
    settingSources: isolation.settingSources,
    strictMcpConfig: true,
    // Flag settings win over the project's.
    settings: {
      // A repository's hooks and key helper would run commands without asking.
      disableAllHooks: true,
      apiKeyHelper: '',
      env: { ...gatewayEnv(context), ...Object.fromEntries(OTHER_PROVIDERS.map(name => [`CLAUDE_CODE_USE_${name}`, ''])) },
      claudeMdExcludes: isolation.claudeMdExcludes,
      skillOverrides: isolation.skillOverrides,
      permissions: { allow: allowed?.allow ?? [], deny: isolation.deny },
    },
    settingsDelivery: 'initialize',
    // Without `snapshot: false` a resumed session keeps the instructions of its first turn.
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: false, ...(context.instructions.trim() ? { append: context.instructions } : {}) },
    ...(context.resumeId ? { resume: context.resumeId } : {}),
  }
}

function buildContent({ prompt, imagePaths }: HarnessTransportContext): UserContent {
  const images: UserContent = []
  const unsupported: string[] = []
  for (const path of imagePaths) {
    const type = IMAGE_TYPES[extname(path).toLowerCase() as keyof typeof IMAGE_TYPES]
    if (type)
      images.push({ type: 'image', source: { type: 'base64', media_type: type, data: readFileSync(path).toString('base64') } })
    else
      unsupported.push(path)
  }
  const note = unsupported.length > 0 ? `\n\nAttached images (use the Read tool if you need to view them):\n${unsupported.join('\n')}` : ''
  return [...images, { type: 'text', text: prompt + note }]
}

// ── Process ──

/** Process groups to take down if this server exits mid-run; they are detached and would survive it. */
const liveGroups = new Set<number>()
let exitHookInstalled = false

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal)
    return true
  }
  catch {
    return false
  }
}

function startProcess(command: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
  // Writing to a CLI that was just killed is not an error worth crashing for.
  child.stdin.on('error', () => {})
  if (child.pid !== undefined && process.platform !== 'win32') {
    liveGroups.add(child.pid)
    if (!exitHookInstalled) {
      exitHookInstalled = true
      process.once('exit', () => liveGroups.forEach(pid => signalGroup(pid, 'SIGKILL')))
    }
  }
  return child
}

/** SIGTERM lets Claude Code stop the shells it started, which have process groups of their own. */
function killTree(child: ChildProcess): void {
  const { pid } = child
  if (pid === undefined)
    return
  if (process.platform === 'win32') {
    if (child.exitCode === null)
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
    return
  }
  if (!signalGroup(pid, 'SIGTERM')) {
    liveGroups.delete(pid)
    return
  }
  setTimeout(() => {
    signalGroup(pid, 'SIGKILL')
    liveGroups.delete(pid)
  }, KILL_GRACE_MS).unref()
}

// ── Questions ──

/** Claude Code identifies questions by their text and expects several choices as one comma-separated string. */
function toQuestions(input: JsonObject): HarnessQuestion[] {
  return list(input.questions).map((question, index) => ({
    id: `q${index + 1}`,
    question: str(question.question),
    ...(str(question.header) ? { header: str(question.header) } : {}),
    options: list(question.options).map(option => ({
      label: str(option.label),
      ...(str(option.description) ? { description: str(option.description) } : {}),
    })),
    multiple: question.multiSelect === true,
    allowCustom: true,
  }))
}

function toAnswers(questions: HarnessQuestion[], answers: Record<string, string | string[]>): Record<string, string> {
  return Object.fromEntries(questions.flatMap(({ id, question }) => {
    const answer = [answers[id] ?? []].flat().filter(Boolean).join(', ')
    return answer ? [[question, answer]] : []
  }))
}

// ── Run ──

function inactivityTimeoutMs(): number {
  const configured = Number(process.env.HARNESS_RUN_TIMEOUT_MS)
  return configured > 0 ? configured : DEFAULT_TIMEOUT_MS
}

export const runClaudeCode: HarnessTransport = async (context) => {
  const bin = resolveHarnessBinary('claude-code')
  if (!bin)
    throw new Error('Claude Code was not found. Install it, or choose another agent harness in the Cursor++ settings.')
  mkdirSync(context.home, { recursive: true, mode: 0o700 })
  const { query: startQuery } = await import('@anthropic-ai/claude-agent-sdk')

  const stream = new HarnessStream()
  const parse = createClaudeParser(stream)
  let child: ChildProcess | undefined
  let stderr = ''
  let stopped = false
  let disposed = false
  let timedOut = false
  /** Everything Claude Code has sent so far was handed to the consumer. */
  let waiting = false
  let openInteractions = 0
  let lastActivity = Date.now()
  let resultAt: number | undefined
  let reportsState = false

  let closeInput!: () => void
  const inputClosed = new Promise<void>(resolve => closeInput = resolve)
  let signalEnd!: () => void
  const ended = new Promise<'ended'>(resolve => signalEnd = () => resolve('ended'))

  // Stdin has to stay open until the turn is over: answers to permission requests go through it.
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
    await inputClosed
  }

  const isOver = (): boolean => stopped || context.isCancelled()

  /** The text and tool card that led to a request belong before it, so let the consumer catch up first. */
  const caughtUp = async (): Promise<void> => {
    const deadline = Date.now() + DRAIN_LIMIT_MS
    do
      await sleep(5)
    while (!waiting && !stopped && Date.now() < deadline)
  }

  /** The user's reply, or undefined when the run ended or Claude Code withdrew the request. */
  const ask = async <T>(signal: AbortSignal, request: () => Promise<T>): Promise<T | undefined> => {
    openInteractions++
    try {
      await caughtUp()
      if (isOver() || signal.aborted)
        return undefined
      const withdrawn = new Promise<undefined>(resolve => signal.addEventListener('abort', () => resolve(undefined), { once: true }))
      const reply = await Promise.race([request(), ended, withdrawn])
      return reply === 'ended' || isOver() ? undefined : reply
    }
    finally {
      openInteractions--
      lastActivity = Date.now()
    }
  }

  const ENDED: PermissionResult = { behavior: 'deny', message: 'The run was cancelled.', interrupt: true }

  const canUseTool: CanUseTool = async (toolName, toolInput, details) => {
    const requestId = `${context.runId}-${details.requestId || details.toolUseID}`
    if (toolName === QUESTION_TOOL) {
      const questions = toQuestions(toolInput)
      const reply = await ask(details.signal, () => context.interaction.askQuestion({ requestId, questions, toolCallId: details.toolUseID, toolName }))
      if (!reply)
        return ENDED
      const answers = toAnswers(questions, reply.answers)
      if (reply.cancelled || Object.keys(answers).length === 0)
        return { behavior: 'deny', message: 'The user dismissed the questions without answering them.' }
      return { behavior: 'allow', updatedInput: { ...toolInput, answers } }
    }

    const suggestions = details.suppressAlwaysAllowRule ? [] : details.suggestions ?? []
    const reply = await ask(details.signal, () => context.interaction.requestPermission({
      requestId,
      toolName,
      input: toolInput,
      reason: details.title || details.decisionReason || details.description || `Claude Code wants to use ${details.displayName || toolName}.`,
      options: [
        { id: 'allow', label: 'Allow' },
        ...(suggestions.length > 0 ? [{ id: 'allow_always', label: 'Always allow in this chat' }] : []),
        { id: 'deny', label: 'Deny' },
      ],
    }))
    if (!reply)
      return ENDED
    if (reply.decision !== 'allow')
      return { behavior: 'deny', message: reply.message || 'The user denied permission to use this tool.' }
    if (!reply.remember || suggestions.length === 0)
      return { behavior: 'allow', updatedInput: toolInput }
    // `session` instead of the suggested destination, which may be a settings file in the workspace.
    const updates = suggestions.map(update => ({ ...update, destination: 'session' as const }))
    if (stream.sessionId)
      remember(stream.sessionId, updates)
    return { behavior: 'allow', updatedInput: toolInput, updatedPermissions: updates }
  }

  const content = buildContent(context)
  const query = startQuery({
    prompt: input(),
    options: {
      ...buildOptions(context, bin),
      canUseTool,
      spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
        const proc = startProcess(command, args, cwd, env)
        child = proc
        proc.stderr.setEncoding('utf8')
        proc.stderr.on('error', () => {})
        proc.stderr.on('data', (chunk: string) => {
          stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS)
        })
        // The run was disposed of before the SDK got here.
        if (stopped)
          killTree(proc)
        return proc
      },
    },
  })

  const stop = (): void => {
    if (stopped)
      return
    stopped = true
    clearInterval(poll)
    signalEnd()
    closeInput()
    try {
      if (child)
        killTree(child)
      query.close()
    }
    catch {}
  }

  const poll = setInterval(() => {
    const now = Date.now()
    if (context.isCancelled()) {
      stop()
    }
    else if (openInteractions === 0 && now - lastActivity > inactivityTimeoutMs()) {
      timedOut = true
      stop()
    }
    else if (resultAt !== undefined && !reportsState && now - lastActivity > RESULT_GRACE_MS) {
      signalEnd()
    }
  }, POLL_MS)

  const failure = (thrown: unknown): string | undefined => {
    if (timedOut)
      return 'Claude Code timed out.'
    if (stream.error)
      return stream.error
    if (stream.completed)
      return undefined
    const message = thrown instanceof Error ? thrown.message.replace(SDK_ERROR_PREFIX, '') : ''
    // "exited with code 1" says less than what the CLI printed.
    const printed = stderr.replace(STDERR_NOISE, '').trim()
    return printed || message || 'Claude Code ended without reporting a result.'
  }

  async function* events(): AsyncGenerator<HarnessEvent, void, void> {
    const messages = query[Symbol.asyncIterator]()
    let savedSession = context.resumeId
    let thrown: unknown
    try {
      while (!isOver()) {
        waiting = true
        const next = await Promise.race([messages.next(), ended])
        waiting = false
        if (next === 'ended' || next.done || isOver())
          break
        lastActivity = Date.now()
        const message = next.value as unknown as JsonObject
        parse(message)
        if (stream.sessionId && stream.sessionId !== savedSession) {
          savedSession = stream.sessionId
          context.setSessionId(savedSession)
        }
        yield* stream.drain()
        if (message.type === 'result')
          resultAt = lastActivity
        if (message.type === 'system' && message.subtype === 'session_state_changed') {
          reportsState = true
          if (message.state === 'idle' && resultAt !== undefined)
            break
        }
      }
    }
    catch (error) {
      thrown = error
    }
    finally {
      // Let a CLI that is done finish writing its session; the next turn resumes it.
      if (resultAt !== undefined && !isOver()) {
        closeInput()
        const proc = child
        if (proc && proc.exitCode === null && proc.signalCode === null)
          await Promise.race([new Promise<void>(resolve => proc.once('exit', () => resolve())), ended, sleep(EXIT_GRACE_MS)])
      }
      stop()
    }

    stream.endThinking()
    if (context.isCancelled()) {
      stream.closeOpenTools('Cancelled')
      yield* stream.drain()
      return
    }
    stream.closeOpenTools('No result reported')
    yield* stream.drain()
    // Whoever disposes of a running turn no longer wants to hear how it ended.
    const message = disposed ? undefined : failure(thrown)
    if (message)
      throw new Error(message.replaceAll(context.token, '<token>'))
  }

  return {
    events: events(),
    usage: () => stream.usage,
    dispose: () => {
      disposed = true
      stop()
    },
  }
}
