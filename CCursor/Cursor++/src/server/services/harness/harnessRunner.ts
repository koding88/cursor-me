/**
 * Runs one turn of an external harness CLI and yields what it does as HarnessEvents.
 *
 * Every run is isolated from the user's own CLI setup: a minimal environment, a HOME under the runtime
 * root, and the model gateway URL + token of this run only. Prompts, tokens and raw output are never logged.
 */
import type { HarnessProcess } from './harnessProcess'
import type { ExternalHarnessMode } from './harnessBinary'
import type { HarnessEvent, HarnessToolEvent } from './harnessStream'
import type { HarnessInteraction, HarnessTransport, HarnessTransportRun } from './transport'
import type { LLMUsage } from '../../handlers/llm/types'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, delimiter, join } from 'node:path'
import process from 'node:process'
import { randomBytes } from 'node:crypto'
import { logger } from '../../logger'
import { HARNESS_ADAPTERS } from './adapters'
import { commonBinDirs, harnessRuntimeRoot, resolveHarnessBinary } from './harnessBinary'
import { startHarnessProcess } from './harnessProcess'
import { clearHarnessSession, getHarnessSession, setHarnessSession } from './harnessSessions'
import { HarnessStream } from './harnessStream'

const DEFAULT_TIMEOUT_MS = 30 * 60_000
const CANCEL_POLL_MS = 100
const LOGGED_ERROR_CHARS = 300

/** Windows programs do not start without these. */
const WINDOWS_ENV = ['SystemRoot', 'ComSpec', 'PATHEXT']
const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL']

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** Notices CLIs print on every run; useless as an explanation of a failure. */
const STDERR_NOISE = /^(?:Reading additional input from stdin.*|\[claude-code:unrecognized_model\].*)$/gm

const STALE_SESSION = /(?:session|conversation|thread|rollout)\b[\s\S]{0,120}(?:not found|does not exist|unknown|invalid)|(?:no|unknown|invalid) (?:session|conversation|thread|rollout)\b|resume failed/i

export interface HarnessRunRequest {
  mode: ExternalHarnessMode
  conversationId: string
  prompt: string
  /** Cursor++ rules, skills and context for the model; may be empty. Only rich transports deliver it. */
  instructions: string
  cwd: string
  images: Array<{ mimeType: string, data: string }>
  gatewayUrl: string
  token: string
  isCancelled: () => boolean
  /** How a rich transport asks the user something. */
  interaction: HarnessInteraction
}

export interface HarnessRun {
  /** Ends normally on success and on cancellation; throws when the harness fails. */
  events: AsyncGenerator<HarnessEvent, void, void>
  /** Usage reported by the CLI itself. */
  usage: () => LLMUsage | undefined
  /** Kill the process and delete the run's files. Safe to call repeatedly. */
  dispose: () => void
}

export function harnessName(mode: ExternalHarnessMode): string {
  return HARNESS_ADAPTERS[mode].name
}

function runTimeoutMs(): number {
  const configured = Number(process.env.HARNESS_RUN_TIMEOUT_MS)
  return configured > 0 ? configured : DEFAULT_TIMEOUT_MS
}

function baseEnv(bin: string, home: string): Record<string, string> {
  const env: Record<string, string> = {
    // A GUI-launched Cursor has a minimal PATH; npm-installed CLIs still need to find `node`.
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
  }
  for (const name of [...INHERITED_ENV, ...(process.platform === 'win32' ? WINDOWS_ENV : [])]) {
    const value = process.env[name]
    if (value)
      env[name] = value
  }
  return env
}

function writeImages(dir: string, images: HarnessRunRequest['images']): string[] {
  if (images.length === 0)
    return []
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return images.map((image, index) => {
    const path = join(dir, `image-${index + 1}.${IMAGE_EXTENSIONS[image.mimeType.toLowerCase()] ?? 'png'}`)
    writeFileSync(path, Buffer.from(image.data, 'base64'), { mode: 0o600 })
    return path
  })
}

function parseEvent(line: string): Record<string, unknown> | null {
  try {
    const event: unknown = JSON.parse(line)
    return event && typeof event === 'object' ? event as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

/**
 * Log a failed run and turn it into the error to report. Also drops the stored session when resuming it
 * can only fail again.
 */
function failRun(
  request: HarnessRunRequest,
  run: { runId: string, resumeId: string | undefined, hasOutput: boolean, exitCode?: number | null, stderr?: string },
  rawMessage: string,
): Error {
  const { mode, conversationId, token } = request
  const { runId, resumeId, hasOutput, exitCode, stderr = '' } = run
  const message = rawMessage.replaceAll(token, '<token>')
  logger.warn({ mode, runId, conversationId, exitCode, error: message.slice(0, LOGGED_ERROR_CHARS) }, '[HARNESS] run failed')
  if (resumeId && !hasOutput && STALE_SESSION.test(`${message}\n${stderr}`)) {
    clearHarnessSession(mode, conversationId)
    return new Error(`${harnessName(mode)} could not resume its earlier session for this chat, so that session was dropped. Try again to continue in a new one.`)
  }
  // A new session that never got anywhere would only replay the failed prompt.
  if (!resumeId && !hasOutput)
    clearHarnessSession(mode, conversationId)
  return new Error(message)
}

export function startHarnessRun(request: HarnessRunRequest): HarnessRun {
  const { run } = HARNESS_ADAPTERS[request.mode]
  return run ? startTransportRun(request, run) : startProcessRun(request)
}

/** Runs an adapter that owns its process and protocol. This side guarantees that the run always ends. */
function startTransportRun(request: HarnessRunRequest, startTransport: HarnessTransport): HarnessRun {
  const { mode, conversationId } = request
  const runId = randomBytes(6).toString('hex')
  const root = join(harnessRuntimeRoot(), mode)
  const home = join(root, 'home')
  const attachmentsDir = join(root, 'attachments', runId)
  const resumeId = getHarnessSession(mode, conversationId)
  const openTools = new Map<string, HarnessToolEvent>()
  let transport: HarnessTransportRun | undefined
  let hasOutput = false
  let stopReason: 'cancelled' | 'timeout' | 'disposed' | undefined
  let resolveStopped: () => void = () => {}
  const stopped = new Promise<null>((resolve) => {
    resolveStopped = () => resolve(null)
  })
  let cancelPoll: NodeJS.Timeout | undefined
  let timeout: NodeJS.Timeout | undefined

  const disposeTransport = (): void => {
    try {
      transport?.dispose()
    }
    catch (error) {
      logger.warn({ mode, runId, error: (error as Error).name }, '[HARNESS] run cleanup failed')
    }
  }
  const stop = (reason: NonNullable<typeof stopReason>): void => {
    stopReason ??= reason
    clearInterval(cancelPoll)
    clearTimeout(timeout)
    resolveStopped()
    disposeTransport()
  }
  const dispose = (): void => {
    stop('disposed')
    try {
      rmSync(attachmentsDir, { recursive: true, force: true })
    }
    catch (error) {
      logger.warn({ mode, runId, error: (error as Error).message }, '[HARNESS] run cleanup failed')
    }
  }

  const start = async (): Promise<HarnessTransportRun> => {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    let savedSession = resumeId
    const started = await startTransport({
      runId,
      root,
      home,
      cwd: request.cwd,
      // A NUL cannot be passed in a process argument.
      prompt: request.prompt.replaceAll('\0', ''),
      instructions: request.instructions.replaceAll('\0', ''),
      imagePaths: writeImages(attachmentsDir, request.images),
      resumeId,
      gatewayUrl: request.gatewayUrl,
      token: request.token,
      isCancelled: () => stopReason !== undefined || request.isCancelled(),
      interaction: request.interaction,
      setSessionId: (id) => {
        if (!id || id === savedSession)
          return
        savedSession = id
        setHarnessSession(mode, conversationId, id)
      },
    })
    transport = started
    // Stopped while it was still starting: nobody else will clean it up.
    if (stopReason)
      disposeTransport()
    return started
  }

  /** Keeps every tool card paired: one start, one end. */
  function* track(event: HarnessEvent): Generator<HarnessEvent, void, void> {
    if (event.type === 'text' || event.type === 'tool')
      hasOutput = true
    if (event.type === 'tool') {
      const { tool } = event
      if (tool.phase === 'start')
        openTools.set(tool.id, tool)
      else if (!openTools.delete(tool.id))
        yield { type: 'tool', tool: { id: tool.id, name: tool.name, input: tool.input, phase: 'start' } }
    }
    yield event
  }
  function* closeOpenTools(reason: string): Generator<HarnessEvent, void, void> {
    yield { type: 'thinking_done' }
    for (const { id, name, input } of openTools.values())
      yield { type: 'tool', tool: { id, name, input, phase: 'done', output: reason, isError: true } }
    openTools.clear()
  }

  async function* run(): AsyncGenerator<HarnessEvent, void, void> {
    if (stopReason)
      return
    logger.info({ mode, runId, conversationId, resumed: !!resumeId, images: request.images.length }, '[HARNESS] starting run')
    cancelPoll = setInterval(() => {
      if (request.isCancelled())
        stop('cancelled')
    }, CANCEL_POLL_MS)
    timeout = setTimeout(() => stop('timeout'), runTimeoutMs())

    let failure: unknown
    try {
      const started = await Promise.race([start(), stopped])
      const iterator = started?.events[Symbol.asyncIterator]()
      while (iterator && !stopReason) {
        const result = await Promise.race([iterator.next(), stopped])
        if (!result || result.done)
          break
        if (request.isCancelled())
          stop('cancelled')
        else
          yield* track(result.value)
      }
      // Not awaited: a generator stuck in an await would never answer.
      if (stopReason)
        iterator?.return?.().catch(() => {})
    }
    catch (error) {
      failure = error
    }
    finally {
      // The transport may not have noticed the cancellation before it ended or failed.
      if (request.isCancelled())
        stopReason ??= 'cancelled'
      stop('disposed')
    }

    if (stopReason === 'cancelled') {
      logger.info({ mode, runId, conversationId }, '[HARNESS] run cancelled')
      yield* closeOpenTools('Cancelled')
      return
    }
    yield* closeOpenTools('No result reported')
    if (stopReason === 'timeout')
      throw failRun(request, { runId, resumeId, hasOutput }, `${harnessName(mode)} timed out.`)
    if (failure !== undefined)
      throw failRun(request, { runId, resumeId, hasOutput }, (failure instanceof Error ? failure.message : String(failure)) || `${harnessName(mode)} failed.`)
    logger.info({ mode, runId, conversationId }, '[HARNESS] run completed')
  }

  return { events: run(), usage: () => transport?.usage(), dispose }
}

/** Runs an adapter that only describes how to launch its CLI and how to read its output. */
function startProcessRun(request: HarnessRunRequest): HarnessRun {
  const { mode, conversationId, token } = request
  const adapter = HARNESS_ADAPTERS[mode]
  const runId = randomBytes(6).toString('hex')
  const root = join(harnessRuntimeRoot(), mode)
  const attachmentsDir = join(root, 'attachments', runId)
  const resumeId = getHarnessSession(mode, conversationId)
  const stream = new HarnessStream()
  let configPath: string | undefined
  let child: HarnessProcess | undefined

  const dispose = (): void => {
    child?.stop()
    try {
      rmSync(attachmentsDir, { recursive: true, force: true })
      if (configPath)
        rmSync(configPath, { force: true })
    }
    catch (error) {
      logger.warn({ mode, runId, error: (error as Error).message }, '[HARNESS] run cleanup failed')
    }
  }

  const launch = (): HarnessProcess => {
    const bin = resolveHarnessBinary(mode)
    if (!bin)
      throw new Error(`${adapter.name} was not found. Install it, or choose another agent harness in the Cursor++ settings.`)
    const home = join(root, 'home')
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const { args, env, configFile } = adapter.launch({
      runId,
      root,
      home,
      cwd: request.cwd,
      // A NUL cannot be passed in a process argument.
      prompt: request.prompt.replaceAll('\0', ''),
      imagePaths: writeImages(attachmentsDir, request.images),
      resumeId,
      gatewayUrl: request.gatewayUrl,
      token,
    })
    if (configFile) {
      configPath = configFile.path
      mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 })
      writeFileSync(configPath, configFile.content, { mode: 0o600 })
    }
    logger.info({ mode, runId, conversationId, resumed: !!resumeId, images: request.images.length }, '[HARNESS] starting run')
    return startHarnessProcess(bin, args, { cwd: request.cwd, env: { ...baseEnv(bin, home), ...env }, timeoutMs: runTimeoutMs() })
  }

  /** Why the finished process counts as failed, or undefined when it succeeded. */
  const failure = (process: HarnessProcess): string | undefined => {
    const { code, signal, timedOut, spawnError } = process.exit()
    if (timedOut)
      return `${adapter.name} timed out.`
    if (spawnError)
      return `${adapter.name} could not be started: ${spawnError.message}`
    if (code === 0 && !stream.error && (stream.completed || !adapter.requiresResult))
      return undefined
    const stderr = process.stderrTail().replace(STDERR_NOISE, '').trim()
    return stream.error
      || stderr
      || (code === 0
        ? `${adapter.name} ended without reporting a result.`
        : `${adapter.name} exited with ${code === null ? `signal ${signal}` : `code ${code}`}.`)
  }

  async function* run(): AsyncGenerator<HarnessEvent, void, void> {
    let cancelled = false
    let savedSession = resumeId
    child = launch()
    const proc = child
    const cancelPoll = setInterval(() => {
      if (request.isCancelled()) {
        cancelled = true
        proc.stop()
      }
    }, CANCEL_POLL_MS)
    try {
      const parse = adapter.createParser(stream, runId)
      for await (const line of proc.lines) {
        if (request.isCancelled()) {
          cancelled = true
          break
        }
        const event = parseEvent(line)
        if (!event)
          continue
        parse(event)
        if (stream.sessionId && stream.sessionId !== savedSession) {
          savedSession = stream.sessionId
          setHarnessSession(mode, conversationId, savedSession)
        }
        yield* stream.drain()
      }
    }
    finally {
      clearInterval(cancelPoll)
      proc.stop()
    }

    stream.endThinking()
    if (cancelled) {
      logger.info({ mode, runId, conversationId }, '[HARNESS] run cancelled')
      stream.closeOpenTools('Cancelled')
      yield* stream.drain()
      return
    }
    stream.closeOpenTools('No result reported')
    yield* stream.drain()
    const message = failure(proc)
    if (message)
      throw failRun(request, { runId, resumeId, hasOutput: stream.hasOutput, exitCode: proc.exit().code, stderr: proc.stderrTail() }, message)
    logger.info({ mode, runId, conversationId }, '[HARNESS] run completed')
  }

  return { events: run(), usage: () => stream.usage, dispose }
}
