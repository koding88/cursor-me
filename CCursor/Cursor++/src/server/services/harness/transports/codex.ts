/**
 * Codex over `codex app-server` (JSON-RPC on stdio): one process per turn, the thread is resumed by id.
 *
 * All configuration, including the gateway URL (it contains the run's token), travels in
 * thread/start|resume `config` over stdin. Nothing run-specific is written to disk or visible in argv,
 * so conversations can share CODEX_HOME, which resuming needs.
 *
 * Approvals use Codex's own default: commands run sandboxed to the workspace (no network) without asking,
 * and Codex asks before running anything outside of the sandbox.
 */
import type { HarnessEvent } from '../harnessStream'
import type { HarnessTransport, HarnessTransportContext } from '../transport'
import type { JsonObject } from '../adapters/types'
import type { CodexRpc } from './codexRpc'
import { Buffer } from 'node:buffer'
import { mkdirSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import process from 'node:process'
import { errorText, num, obj, str, toUsage } from '../adapters/shared'
import { commonBinDirs, resolveHarnessBinary } from '../harnessBinary'
import { HarnessStream } from '../harnessStream'
import { CodexItemMapper } from './codexItems'
import { createRequestHandler } from './codexRequests'
import { startCodexRpc } from './codexRpc'

const CANCEL_POLL_MS = 100
const STARTUP_TIMEOUT_MS = 60_000
/** The previous turn's process can hold the thread for up to its kill grace period. */
const THREAD_BUSY = /already has an active writer/i
const THREAD_BUSY_RETRY_MS = 150
const THREAD_BUSY_TIMEOUT_MS = 4000
const MAX_ERROR_CHARS = 500
/** Codex silently cuts the middle out of a context entry above 40,000 bytes. */
const MAX_CONTEXT_BYTES = 32_000
const PROVIDER = 'cursorpp'
const TOKEN_ENV = 'CURSORPP_CODEX_KEY'

const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL']
/** Windows programs do not start without these. */
const WINDOWS_ENV = ['SystemRoot', 'ComSpec', 'PATHEXT']

const ARGS = [
  // Otherwise every start clones OpenAI's plugin marketplace from GitHub.
  '--disable',
  'plugins',
  'app-server',
  '-c',
  'analytics.enabled=false',
]

function buildEnv(bin: string, { home, root, token }: HarnessTransportContext): Record<string, string> {
  const env: Record<string, string> = {
    // A GUI-launched Cursor has a minimal PATH; npm-installed CLIs still need to find `node`.
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
    CODEX_HOME: join(root, 'codex-home'),
    [TOKEN_ENV]: token,
    // stderr is only read to explain a crash; log lines there could quote commands.
    RUST_LOG: 'off',
  }
  for (const name of [...INHERITED_ENV, ...(process.platform === 'win32' ? WINDOWS_ENV : [])]) {
    const value = process.env[name]
    if (value)
      env[name] = value
  }
  return env
}

/**
 * No `cwd` here: with one, Codex marks the workspace as trusted and starts whatever MCP servers and hooks
 * its .codex/config.toml names, without asking. The process already runs in the workspace, and AGENTS.md
 * and skills load either way.
 */
function threadParams({ gatewayUrl }: HarnessTransportContext): JsonObject {
  return {
    model: 'byok',
    modelProvider: PROVIDER,
    approvalPolicy: 'on-request',
    sandbox: 'workspace-write',
    config: {
      model_providers: {
        [PROVIDER]: { name: 'Cursor++', base_url: `${gatewayUrl}/openai`, env_key: TOKEN_ENV, wire_api: 'responses' },
      },
      // request_user_input is otherwise limited to plan mode. update_plan is off by default, although
      // the system prompt for models Codex does not know tells them to use it.
      features: { default_mode_request_user_input: true },
      suppress_unstable_features_warning: true,
      tools: { update_plan: { enabled: true } },
      // Keep the gateway token away from the commands the model runs.
      shell_environment_policy: { exclude: [TOKEN_ENV] },
    },
  }
}

/**
 * Cursor++ rules, skills and context as developer messages. Unlike developerInstructions these can change
 * on a resumed thread, and Codex only adds them to the history again when they did.
 */
export function contextEntries(instructions: string): JsonObject {
  const chunks: string[] = []
  let chunk = ''
  let bytes = 0
  // Whole lines, unless a single one is over the limit.
  for (const piece of instructions.trim().match(/[^\n]{1,8000}\n?|\n/gu) ?? []) {
    const size = Buffer.byteLength(piece)
    if (chunk && bytes + size > MAX_CONTEXT_BYTES) {
      chunks.push(chunk)
      chunk = ''
      bytes = 0
    }
    chunk += piece
    bytes += size
  }
  if (chunk)
    chunks.push(chunk)
  // Entries are ordered by key.
  return Object.fromEntries(chunks.map((value, index) => [
    chunks.length === 1 ? 'cursor_context' : `cursor_context_${String(index + 1).padStart(3, '0')}`,
    { value, kind: 'application' },
  ]))
}

/** Provider errors arrive as the raw response body. */
function turnError(error: JsonObject): string {
  const message = str(error.message)
  try {
    return errorText(JSON.parse(message), message)
  }
  catch {
    return message || 'Codex reported an error.'
  }
}

export const runCodex: HarnessTransport = (context) => {
  const bin = resolveHarnessBinary('codex')
  if (!bin)
    throw new Error('Codex was not found. Install it, or choose another agent harness in the Cursor++ settings.')

  const stream = new HarnessStream()
  const items = new CodexItemMapper(stream, context.runId)
  const turnUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0 }
  let rpc: CodexRpc | undefined
  let threadId = ''
  let turnId = ''
  let state: 'running' | 'completed' | 'stopped' | 'failed' = 'running'
  let failure = ''
  let wake = (): void => {}

  const finish = (next: 'completed' | 'stopped' | 'failed', message = ''): void => {
    if (state !== 'running')
      return
    state = next
    failure = message
    wake()
  }

  const dispose = (): void => {
    // Lets Codex record the turn as interrupted before it goes down.
    if (state === 'running' && turnId)
      rpc?.post('turn/interrupt', { threadId, turnId })
    finish('stopped')
    rpc?.stop()
  }

  const isCancelled = (): boolean => {
    if (state === 'running' && context.isCancelled())
      dispose()
    return state === 'stopped'
  }

  const onNotification = (method: string, params: JsonObject): void => {
    // Sub-agents run as threads of their own; the main thread reports what they return.
    if (state !== 'running' || !threadId || params.threadId !== threadId)
      return
    switch (method) {
      case 'turn/started':
        turnId = str(obj(params.turn).id) || turnId
        break
      case 'thread/tokenUsage/updated': {
        // Resuming replays the previous turn's usage.
        if (!turnId || params.turnId !== turnId)
          break
        const last = obj(obj(params.tokenUsage).last)
        turnUsage.input += num(last.inputTokens)
        turnUsage.cached += num(last.cachedInputTokens)
        turnUsage.cacheWrite += num(last.cacheWriteInputTokens)
        turnUsage.output += num(last.outputTokens)
        const { input, cached, cacheWrite, output } = turnUsage
        stream.usage = toUsage(Math.max(0, input - cached - cacheWrite), output, cached, cacheWrite)
        break
      }
      case 'turn/completed': {
        const turn = obj(params.turn)
        if (turnId && turn.id !== turnId)
          break
        if (turn.status === 'completed')
          finish('completed')
        else
          finish('failed', turn.status === 'interrupted' ? 'Codex interrupted the turn.' : turnError(obj(turn.error)))
        break
      }
      default:
        items.onNotification(method, params)
        wake()
    }
  }

  const openThread = async (client: CodexRpc): Promise<JsonObject> => {
    const params = threadParams(context)
    if (!context.resumeId)
      return client.request('thread/start', params, STARTUP_TIMEOUT_MS)
    const deadline = Date.now() + THREAD_BUSY_TIMEOUT_MS
    while (true) {
      try {
        return await client.request('thread/resume', { threadId: context.resumeId, excludeTurns: true, ...params }, STARTUP_TIMEOUT_MS)
      }
      catch (error) {
        if (!THREAD_BUSY.test((error as Error).message) || Date.now() > deadline)
          throw error
        await new Promise(resolve => setTimeout(resolve, THREAD_BUSY_RETRY_MS))
      }
    }
  }

  const startTurn = async (client: CodexRpc): Promise<void> => {
    await client.request('initialize', {
      clientInfo: { name: 'cursorpp', title: 'Cursor++', version: '1.0.0' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    }, STARTUP_TIMEOUT_MS)
    client.notify('initialized')
    const thread = obj((await openThread(client)).thread)
    threadId = str(thread.id)
    if (!threadId)
      throw new Error('Codex did not report a thread id.')
    context.setSessionId(threadId)
    const { turn } = await client.request('turn/start', {
      threadId,
      // A resumed thread otherwise stays in the directory it was started in.
      cwd: context.cwd,
      additionalContext: contextEntries(context.instructions),
      input: [
        { type: 'text', text: context.prompt, text_elements: [] },
        ...context.imagePaths.map(path => ({ type: 'localImage', path })),
      ],
    }, STARTUP_TIMEOUT_MS)
    turnId ||= str(obj(turn).id)
  }

  async function* events(): AsyncGenerator<HarnessEvent, void, void> {
    if (isCancelled())
      return
    const env = buildEnv(bin!, context)
    mkdirSync(env.CODEX_HOME, { recursive: true, mode: 0o700 })
    rpc = startCodexRpc(bin!, ARGS, { cwd: context.cwd, env }, {
      onNotification,
      onRequest: createRequestHandler({ interaction: context.interaction, items, runId: context.runId }),
      onExit: reason => finish('failed', reason),
    })
    const poll = setInterval(isCancelled, CANCEL_POLL_MS)
    try {
      startTurn(rpc).catch((error: Error) => finish('failed', error.message))
      while (true) {
        for (const event of stream.drain()) {
          if (isCancelled())
            break
          yield event
        }
        if (isCancelled() || state !== 'running')
          break
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    }
    finally {
      clearInterval(poll)
      dispose()
    }

    stream.endThinking()
    items.closeOpenTools(state === 'stopped' ? 'Cancelled' : 'Still running when the turn ended, so it was stopped.')
    yield* stream.drain()
    if (state === 'failed')
      throw new Error(failure.replaceAll(context.token, '<token>').slice(0, MAX_ERROR_CHARS))
  }

  return { events: events(), usage: () => stream.usage, dispose }
}
