import type { AgentServerMessage } from '../gen/agent_v1_pb'
import type { ParsedRunRequest } from '../handlers/agent/protocol'
import type { AgentSession } from '../handlers/agent/session'
import type { ExternalHarnessMode } from '../services/harness/harnessBinary'
import type { HarnessToolEvent } from '../services/harness/harnessStream'
import { Buffer } from 'node:buffer'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fromBinary, toBinary, toJson } from '@bufbuild/protobuf'
import { ConnectError } from '@connectrpc/connect'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureRoutesFile, setHarnessMode } from '../config/routesStore'
import { HARNESS_MODES } from '../data/defaults'
import { AgentServerMessageSchema, ConversationStepSchema } from '../gen/agent_v1_pb'
import { getCachedBlob } from '../handlers/agent/blobStore'
import { handleConversationRun } from '../handlers/agent/conversationRuntime'
import { handleExternalHarnessRun, isExternalHarnessMode } from '../handlers/agent/externalHarnessRuntime'
import { emptyParsed } from '../handlers/agent/protocol/shared'
import { createEphemeralSession, pushSessionMessage } from '../handlers/agent/session'
import { toolCallCompleted, toolCallStarted } from '../handlers/agent/stream'
import { readTurnBaseline } from '../handlers/agent/turnTracker'
import { HARNESS_ADAPTERS } from '../services/harness/adapters'
import { getGatewayRun, recordGatewayUsage, registerHarnessGatewayRoutes, resetGatewayForTests } from '../services/harness/gateway'
import { resolveHarnessBinary } from '../services/harness/harnessBinary'
import { getHarnessSession, setHarnessSession, setHarnessSessionsFileForTests } from '../services/harness/harnessSessions'
import { resetLocalServerBaseUrlForTests, setLocalServerBaseUrl } from '../services/harness/localServerUrl'
import { buildToolCard } from '../services/harness/toolCards'
import { useTempAgentDatabase } from './helpers'

/**
 * Runs the real runner against fake CLIs: shell scripts that record how they were called and print
 * event lines in the shapes captured from the real CLIs.
 */
const MODES: ExternalHarnessMode[] = ['claude-code', 'opencode', 'codex', 'deepseek', 'zcode']
const COMMANDS: Record<ExternalHarnessMode, string> = { 'claude-code': 'claude', 'opencode': 'opencode', 'codex': 'codex', 'deepseek': 'dsh', 'zcode': 'zcode' }
const CONVERSATION = 'conv-1'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const GATEWAY = /^http:\/\/127\.0\.0\.1:4567\/harness-gateway\/([0-9a-f]{48})\//
const PARENT_SECRETS = {
  ANTHROPIC_API_KEY: 'parent-anthropic',
  CLAUDE_CODE_OAUTH_TOKEN: 'parent-claude',
  OPENAI_API_KEY: 'parent-openai',
  DEEPSEEK_API_KEY: 'parent-deepseek',
  ZCODE_API_KEY: 'parent-zcode',
  CODEX_HOME: '/parent-codex-home',
  XDG_CONFIG_HOME: '/parent-xdg',
}

type Json = Record<string, any>

let dir: string
let workspace: string
let record: string
const savedEnv = { ...process.env }
/** These tests drive the legacy launch/createParser path with fake CLIs; transport tests cover `adapter.run`. */
const savedRuns = new Map<string, unknown>()

useTempAgentDatabase()

beforeEach(async () => {
  for (const [mode, adapter] of Object.entries(HARNESS_ADAPTERS)) {
    if (adapter.run && !savedRuns.has(mode)) {
      savedRuns.set(mode, adapter.run)
      delete adapter.run
    }
  }
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor-harness-run-')))
  workspace = join(dir, 'workspace')
  record = join(dir, 'record')
  mkdirSync(workspace)
  process.env.CCURSOR_HARNESS_RUNTIME_DIR = join(dir, 'harnesses')
  Object.assign(process.env, PARENT_SECRETS)
  setHarnessSessionsFileForTests(null)
  setLocalServerBaseUrl('http://127.0.0.1:4567/')
  await ensureRoutesFile()
})

afterEach(() => {
  for (const name of ['CCURSOR_HARNESS_RUNTIME_DIR', 'CCURSOR_BUNDLED_HARNESSES_DIR', 'HARNESS_RUN_TIMEOUT_MS', 'PATH', ...Object.keys(PARENT_SECRETS)]) {
    if (savedEnv[name] === undefined)
      delete process.env[name]
    else
      process.env[name] = savedEnv[name]
  }
  resetLocalServerBaseUrlForTests()
  resetGatewayForTests()
  for (const [mode, run] of savedRuns)
    (HARNESS_ADAPTERS as Record<string, { run?: unknown }>)[mode]!.run = run
  savedRuns.clear()
  rmSync(dir, { recursive: true, force: true })
})

// ── Fake CLIs ──

interface Script {
  events?: Json[]
  /** Shell code run before / after the events are printed. */
  before?: string
  after?: string
}

const quote = (text: string): string => `'${text.replaceAll('\'', `'\\''`)}'`
const runtimeDir = (mode: ExternalHarnessMode): string => join(dir, 'harnesses', mode)

function writeExecutable(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  chmodSync(path, 0o755)
}

function install(mode: ExternalHarnessMode, { events = [], before = '', after = '' }: Script): void {
  rmSync(record, { recursive: true, force: true })
  mkdirSync(record)
  const eventsFile = join(dir, 'events.ndjson')
  writeFileSync(eventsFile, events.map(event => `${JSON.stringify(event)}\n`).join(''))
  writeExecutable(join(runtimeDir(mode), 'bin', COMMANDS[mode]), `#!/bin/sh
rec=${quote(record)}
printf '%s\\0' "$@" > "$rec/args"
env > "$rec/env"
pwd > "$rec/cwd"
echo $$ > "$rec/pid"
for f in "$OPENCODE_CONFIG" "$ZCODE_PERSONAL_PROVIDER_CONFIG_FILE" "$CODEX_HOME"/*.config.toml; do
  [ -f "$f" ] && cp -p "$f" "$rec/config"
done
for f in ${quote(runtimeDir(mode))}/attachments/*/*; do
  [ -f "$f" ] && cp -p "$f" "$rec/"
done
${before}
cat ${quote(eventsFile)}
${after}
`)
}

const recorded = (name: string): string => readFileSync(join(record, name), 'utf8')
const recordedArgs = (): string[] => recorded('args').split('\0').slice(0, -1)
function recordedEnv(): Record<string, string> {
  return Object.fromEntries(recorded('env').split('\n').filter(line => line.includes('=')).map((line) => {
    const at = line.indexOf('=')
    return [line.slice(0, at), line.slice(at + 1)]
  }))
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch {
    return false
  }
}

const expectDead = (file: string): Promise<void> => vi.waitFor(() => expect(isAlive(Number(recorded(file)))).toBe(false), { timeout: 4000 })

// ── Running ──

function request(overrides: Partial<ParsedRunRequest> = {}): ParsedRunRequest {
  return {
    ...emptyParsed(),
    userText: 'do the thing',
    modelId: 'claude-sonnet-4',
    conversationId: CONVERSATION,
    mode: 'AGENT_MODE_AGENT',
    env: { workspacePaths: [workspace] },
    ...overrides,
  }
}

async function collect(stream: AsyncIterable<AgentServerMessage>, onFrame?: (frame: Json) => void): Promise<Json[]> {
  const frames: Json[] = []
  for await (const frame of stream) {
    // What goes over the wire must survive a round trip.
    const decoded = toJson(AgentServerMessageSchema, fromBinary(AgentServerMessageSchema, toBinary(AgentServerMessageSchema, frame))) as Json
    frames.push(decoded)
    onFrame?.(decoded)
  }
  return frames
}

async function runTurn(mode: ExternalHarnessMode, overrides: Partial<ParsedRunRequest> = {}, session: AgentSession | null = null, onFrame?: (frame: Json) => void): Promise<Json[]> {
  await setHarnessMode(mode)
  return collect(handleExternalHarnessRun(request(overrides), session), onFrame)
}

/** Runs a turn that must fail; returns the explanation Cursor shows for the provider error. */
async function failureOf(mode: ExternalHarnessMode): Promise<string> {
  const error = await runTurn(mode).then(() => null, (error: unknown) => error)
  expect(error).toBeInstanceOf(ConnectError)
  const [details] = (error as ConnectError).details as unknown as Array<{ value: { details: { detail: string } } }>
  return details.value.details.detail
}

const updates = (frames: Json[], kind: string): Json[] => frames.flatMap(frame => frame.interactionUpdate?.[kind] ? [frame.interactionUpdate[kind]] : [])
const textOf = (frames: Json[]): string => updates(frames, 'textDelta').map(update => update.text).join('')
const thinkingOf = (frames: Json[]): string => updates(frames, 'thinkingDelta').map(update => update.text).join('')
const checkpointOf = (frames: Json[]): Json | undefined => frames.find(frame => frame.conversationCheckpointUpdate)?.conversationCheckpointUpdate

/** Steps of the turn the final checkpoint points at, read back from the stored blobs. */
function storedSteps(frames: Json[]): Json[] {
  const turnId = checkpointOf(frames)!.turns.at(-1) as string
  return readTurnBaseline(turnId)!.stepBlobIds.map(id =>
    toJson(ConversationStepSchema, fromBinary(ConversationStepSchema, Buffer.from(getCachedBlob(id)!, 'base64'))) as Json)
}

// ── Events per CLI ──

const SESSION: Record<ExternalHarnessMode, string> = {
  'claude-code': '5b0c7c0e-6a86-4f0e-9c5b-0f2f6f1f2a11',
  'opencode': 'ses_1',
  'codex': '019b-thread',
  'deepseek': 'dsh-session',
  'zcode': 'sess_z',
}

function claudeDelta(delta: Json): Json {
  return { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta }, parent_tool_use_id: null }
}
const claudeStart = (type: string): Json => ({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type } }, parent_tool_use_id: null })
const claudeStop: Json = { type: 'stream_event', event: { type: 'content_block_stop', index: 0 }, parent_tool_use_id: null }
const claudeAssistant = (...content: Json[]): Json => ({ type: 'assistant', message: { id: 'msg_1', model: 'byok', content }, parent_tool_use_id: null })
function claudeResult(id: string, content: unknown, isError = false, details?: Json): Json {
  return { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] }, parent_tool_use_id: null, ...(details ? { tool_use_result: details } : {}) }
}
const zcode = (type: string, payload: Json): Json => ({ type, sessionId: SESSION.zcode, payload })

interface Transcript { start: Json[], tools: Json[], openTool: Json[], end: Json[] }

/** thinking "hmm" → shell `echo hi` ok → shell `exit 3` failing → edit a.txt → text "Hello world". */
const TRANSCRIPTS: Record<ExternalHarnessMode, Transcript> = {
  'claude-code': {
    start: [
      { type: 'system', subtype: 'init', session_id: SESSION['claude-code'] },
      claudeStart('thinking'),
      claudeDelta({ type: 'thinking_delta', thinking: 'hmm' }),
      claudeStop,
      claudeAssistant({ type: 'thinking', thinking: 'hmm', signature: 's' }),
    ],
    tools: [
      claudeAssistant({ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'echo hi' } }),
      claudeResult('toolu_1', 'hi'),
      claudeAssistant({ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'exit 3' } }),
      claudeResult('toolu_2', 'Exit code 3\nbad', true),
      claudeAssistant({ type: 'tool_use', id: 'toolu_3', name: 'Write', input: { file_path: 'a.txt', content: 'new\n' } }),
      claudeResult('toolu_3', [{ type: 'text', text: 'File created' }], false, { type: 'create', originalFile: null }),
    ],
    openTool: [claudeAssistant({ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'sleep 9' } })],
    end: [
      claudeStart('text'),
      claudeDelta({ type: 'text_delta', text: 'Hello ' }),
      claudeDelta({ type: 'text_delta', text: 'world' }),
      claudeStop,
      claudeAssistant({ type: 'text', text: 'Hello world' }),
      { type: 'result', subtype: 'success', is_error: false, result: 'Hello world', session_id: SESSION['claude-code'], usage: { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 } },
    ],
  },
  'opencode': {
    start: [
      { type: 'step_start', sessionID: SESSION.opencode, part: { id: 'p0' } },
      { type: 'reasoning', sessionID: SESSION.opencode, part: { id: 'p1', text: 'hmm' } },
    ],
    tools: [
      { type: 'tool_use', sessionID: SESSION.opencode, part: { id: 'call_1', tool: 'shell', state: { status: 'completed', input: { command: 'echo hi' }, output: 'hi', metadata: { metadata: { exit: 0 } } } } },
      { type: 'tool_use', sessionID: SESSION.opencode, part: { id: 'call_2', tool: 'shell', state: { status: 'completed', input: { command: 'exit 3' }, output: 'bad', metadata: { metadata: { exit: 3 } } } } },
      { type: 'tool_use', sessionID: SESSION.opencode, part: { id: 'call_3', tool: 'write', state: { status: 'completed', input: { path: 'a.txt', content: 'new\n' }, output: 'ok', metadata: { metadata: { files: [{ file: 'a.txt', patch: '--- a.txt\n+++ a.txt\n@@ -0,0 +1 @@\n+new\n', additions: 1, deletions: 0 }] } } } } },
    ],
    openTool: [{ type: 'tool_use', sessionID: SESSION.opencode, part: { id: 'call_9', tool: 'shell', state: { status: 'running', input: { command: 'sleep 9' } } } }],
    end: [
      { type: 'text', sessionID: SESSION.opencode, part: { id: 'p2', text: 'Hello ' } },
      { type: 'text', sessionID: SESSION.opencode, part: { id: 'p2', text: 'Hello world' } },
      { type: 'step_finish', sessionID: SESSION.opencode, part: { tokens: { input: 11, output: 7, cache: { read: 3, write: 2 } } } },
    ],
  },
  'codex': {
    start: [
      { type: 'thread.started', thread_id: SESSION.codex },
      { type: 'item.completed', item: { id: 'item_w', type: 'error', severity: 'warning', message: 'Model metadata for `byok` not found' } },
      { type: 'turn.started' },
      { type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: 'hmm' } },
    ],
    tools: [
      { type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: '/bin/zsh -lc \'echo hi\'', aggregated_output: '', exit_code: null, status: 'in_progress' } },
      { type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: '/bin/zsh -lc \'echo hi\'', aggregated_output: 'hi', exit_code: 0, status: 'completed' } },
      { type: 'item.started', item: { id: 'item_2', type: 'command_execution', command: '/bin/zsh -lc \'exit 3\'', aggregated_output: '', exit_code: null, status: 'in_progress' } },
      { type: 'item.completed', item: { id: 'item_2', type: 'command_execution', command: '/bin/zsh -lc \'exit 3\'', aggregated_output: 'bad', exit_code: 3, status: 'failed' } },
      { type: 'item.started', item: { id: 'item_3', type: 'file_change', changes: [{ path: 'a.txt', kind: 'add' }], status: 'in_progress' } },
      { type: 'item.completed', item: { id: 'item_3', type: 'file_change', changes: [{ path: 'a.txt', kind: 'add' }], status: 'completed' } },
    ],
    openTool: [{ type: 'item.started', item: { id: 'item_9', type: 'command_execution', command: '/bin/zsh -lc \'sleep 9\'', aggregated_output: '', exit_code: null, status: 'in_progress' } }],
    end: [
      { type: 'error', message: 'Reconnecting... 1/5' },
      { type: 'item.updated', item: { id: 'item_4', type: 'agent_message', text: 'Hello ' } },
      { type: 'item.completed', item: { id: 'item_4', type: 'agent_message', text: 'Hello world' } },
      { type: 'turn.completed', usage: { input_tokens: 16, cached_input_tokens: 5, output_tokens: 7 } },
    ],
  },
  'deepseek': {
    start: [
      { type: 'session', sessionId: SESSION.deepseek },
      { type: 'status', phase: 'turn_start' },
      { type: 'thinking', text: 'hmm' },
    ],
    tools: [
      { type: 'tool_call', callId: 'd1', tool: 'bash', input: { command: 'echo hi' } },
      { type: 'tool_result', callId: 'd1', status: 'completed', result: 'hi' },
      { type: 'tool_call', callId: 'd2', tool: 'bash', input: { command: 'exit 3' } },
      { type: 'tool_result', callId: 'd2', status: 'completed', result: 'bad\n[exit code: 3]' },
      { type: 'tool_call', callId: 'd3', tool: 'write', input: { path: 'a.txt', content: 'new\n' } },
      { type: 'tool_result', callId: 'd3', status: 'completed', result: 'ok' },
    ],
    openTool: [{ type: 'tool_call', callId: 'd9', tool: 'bash', input: { command: 'sleep 9' } }],
    end: [
      { type: 'text', text: 'Hello ' },
      { type: 'status', phase: 'step_end', usage: { inputTokens: 11, outputTokens: 7, cacheReadTokens: 3, cacheWriteTokens: 2 } },
      { type: 'final', sessionId: SESSION.deepseek, reason: { kind: 'completed' }, text: 'Hello world' },
    ],
  },
  'zcode': {
    start: [
      zcode('model.streaming', { kind: 'reasoning_delta', delta: 'hmm' }),
      zcode('model.streaming', { kind: 'reasoning_end' }),
    ],
    tools: [
      zcode('tool.updated', { kind: 'scheduled', toolCallId: 'z1', toolName: 'Bash', input: { command: 'echo hi' } }),
      zcode('tool.updated', { kind: 'started', toolCallId: 'z1', toolName: 'Bash' }),
      zcode('tool.updated', { kind: 'result', toolCallId: 'z1', result: { success: true, content: 'hi', perf: { detail: { command: { exitCode: 0 } } } } }),
      zcode('tool.updated', { kind: 'scheduled', toolCallId: 'z2', toolName: 'Bash', input: { command: 'exit 3' } }),
      zcode('tool.updated', { kind: 'result', toolCallId: 'z2', result: { success: true, content: 'bad', perf: { detail: { command: { exitCode: 3 } } } } }),
      zcode('tool.updated', { kind: 'scheduled', toolCallId: 'z3', toolName: 'Write', input: { file_path: 'a.txt', content: 'new\n' } }),
      zcode('tool.updated', { kind: 'result', toolCallId: 'z3', result: { success: true, content: 'ok' } }),
      zcode('tool.updated', { kind: 'batch' }),
    ],
    openTool: [zcode('tool.updated', { kind: 'scheduled', toolCallId: 'z9', toolName: 'Bash', input: { command: 'sleep 9' } })],
    end: [
      zcode('model.streaming', { kind: 'text_start' }),
      zcode('model.streaming', { kind: 'text_delta', delta: 'Hello ' }),
      { type: 'result', sessionId: SESSION.zcode, response: 'Hello world', usage: { inputTokens: 11, outputTokens: 7, cacheReadTokens: 3, cacheWriteTokens: 2 }, projection: { status: 'idle' } },
    ],
  },
}

function answer(mode: ExternalHarnessMode): Json[] {
  return [...TRANSCRIPTS[mode].start, ...TRANSCRIPTS[mode].end]
}

const RESUME_ARGS: Record<ExternalHarnessMode, string[]> = {
  'claude-code': ['--resume', SESSION['claude-code']],
  'opencode': ['--session', SESSION.opencode],
  'codex': ['resume', SESSION.codex],
  'deepseek': ['--session-id', SESSION.deepseek],
  'zcode': ['--resume', SESSION.zcode],
}

describe('mode helpers', () => {
  it('treats exactly the five CLI harnesses as external', () => {
    expect(HARNESS_MODES.filter(isExternalHarnessMode)).toEqual(MODES)
  })

  it('looks for the CLI in the bundled dir, the runtime dir, then PATH', () => {
    process.env.CCURSOR_BUNDLED_HARNESSES_DIR = join(dir, 'bundled')
    process.env.PATH = join(dir, 'path')
    const bundled = join(dir, 'bundled', 'codex', 'bin', 'codex')
    const managed = join(runtimeDir('codex'), 'bin', 'codex')
    const onPath = join(dir, 'path', 'codex')
    for (const path of [bundled, managed, onPath])
      writeExecutable(path, '#!/bin/sh\n')

    expect(resolveHarnessBinary('codex')).toBe(bundled)
    chmodSync(bundled, 0o644)
    expect(resolveHarnessBinary('codex')).toBe(managed)
    rmSync(managed)
    mkdirSync(managed)
    expect(resolveHarnessBinary('codex')).toBe(onPath)
  })

  it('answers Claude Code\'s startup check of the gateway', async () => {
    const server = Fastify()
    registerHarnessGatewayRoutes(server)
    const url = '/harness-gateway/any/anthropic/api/hello'
    expect((await server.inject({ method: 'HEAD', url })).statusCode).toBe(200)
    expect((await server.inject({ method: 'GET', url })).json()).toEqual({ ok: true })
    await server.close()
  })
})

describe.each(MODES)('%s', (mode) => {
  const { start, tools, openTool, end } = TRANSCRIPTS[mode]

  it('streams thinking and text, stores the turn and saves the session', async () => {
    install(mode, { events: answer(mode) })
    const frames = await runTurn(mode)

    expect(textOf(frames)).toBe('Hello world')
    expect(thinkingOf(frames)).toBe('hmm')
    expect(updates(frames, 'thinkingCompleted')).toHaveLength(1)
    expect(updates(frames, 'turnEnded')).toHaveLength(1)
    expect(storedSteps(frames)).toEqual([
      { thinkingMessage: expect.objectContaining({ text: 'hmm' }) },
      { assistantMessage: expect.objectContaining({ text: 'Hello world' }) },
    ])
    expect(checkpointOf(frames)!.rootPromptMessagesJson).toHaveLength(2)
    expect(getHarnessSession(mode, CONVERSATION)).toBe(SESSION[mode])
    expect(realpathSync(recorded('cwd').trim())).toBe(workspace)
  })

  it('resumes the saved session on the next turn only', async () => {
    install(mode, { events: answer(mode) })
    await runTurn(mode)
    const firstArgs = recordedArgs().join('\0')
    expect(firstArgs).not.toContain(RESUME_ARGS[mode].join('\0'))
    expect(firstArgs).toContain('do the thing')

    await runTurn(mode, { userText: '--and then "this"; $(that)' })
    const args = recordedArgs()
    expect(args.join('\0')).toContain(RESUME_ARGS[mode].join('\0'))
    expect(args.some(arg => arg === '--and then "this"; $(that)' || arg === '--prompt=--and then "this"; $(that)')).toBe(true)

    await runTurn(mode, { conversationId: 'another' })
    expect(recordedArgs().join('\0')).not.toContain(RESUME_ARGS[mode].join('\0'))
  })

  it('shows its tools as Cursor tool cards and stores them in the turn', async () => {
    writeFileSync(join(workspace, 'a.txt'), 'new\n')
    install(mode, { events: [...start, ...tools, ...end] })
    const frames = await runTurn(mode)

    const started = updates(frames, 'toolCallStarted')
    const completed = updates(frames, 'toolCallCompleted')
    expect(started.map(update => Object.keys(update.toolCall).find(key => key.endsWith('ToolCall')))).toEqual(['shellToolCall', 'shellToolCall', 'editToolCall'])
    expect(completed.map(update => update.callId)).toEqual(started.map(update => update.callId))
    expect(new Set(started.map(update => update.callId)).size).toBe(3)

    const [ok, failed, edit] = completed.map(update => update.toolCall)
    expect(ok.shellToolCall.args).toMatchObject({ command: 'echo hi', workingDirectory: workspace })
    expect(ok.shellToolCall.result.success).toMatchObject({ command: 'echo hi', stdout: 'hi' })
    expect(failed.shellToolCall.args.command).toBe('exit 3')
    expect(failed.shellToolCall.result.failure).toMatchObject({ exitCode: 3, stdout: 'bad' })
    expect(edit.editToolCall.args.path).toBe('a.txt')
    expect(edit.editToolCall.result.success).toMatchObject({ path: 'a.txt', afterFullFileContent: 'new\n' })
    // Codex reports only which files changed.
    if (mode !== 'codex')
      expect(edit.editToolCall.result.success.linesAdded).toBe(1)

    // Tool output stays out of the answer, and everything keeps its order.
    expect(textOf(frames)).toBe('Hello world')
    expect(storedSteps(frames).map(step => Object.keys(step)[0])).toEqual(['thinkingMessage', 'toolCall', 'toolCall', 'toolCall', 'assistantMessage'])
    expect(storedSteps(frames)[1].toolCall.shellToolCall.result.success.stdout).toBe('hi')
  })

  it('closes a tool that never reports a result', async () => {
    install(mode, { events: [...start, ...openTool, ...end] })
    const frames = await runTurn(mode)
    const [started] = updates(frames, 'toolCallStarted')
    const [completed] = updates(frames, 'toolCallCompleted')
    expect(completed.callId).toBe(started.callId)
    expect(completed.toolCall.shellToolCall.result.failure.stdout).toBe('No result reported')
    expect(textOf(frames)).toBe('Hello world')
  })

  it('hands attached images over as files and removes them afterwards', async () => {
    install(mode, { events: answer(mode) })
    await runTurn(mode, { selectedImages: [{ mimeType: 'image/png', data: PNG }, { mimeType: 'image/jpeg', data: PNG }] })

    expect(readFileSync(join(record, 'image-1.png')).toString('base64')).toBe(PNG)
    expect(statSync(join(record, 'image-1.png')).mode & 0o777).toBe(0o600)
    const args = recordedArgs()
    const flag = { opencode: '--file', codex: '-i', zcode: '--attach' }[mode as string]
    const paths = flag
      ? args.filter((_, index) => args[index - 1] === flag)
      : args.at(-1)!.match(/\/\S+\/image-\d\.\w+/g)!
    expect(paths.map(path => path.split('/').at(-1))).toEqual(['image-1.png', 'image-2.jpg'])
    expect(paths.every(path => path.startsWith(join(runtimeDir(mode), 'attachments')))).toBe(true)
    expect(readdirSync(join(runtimeDir(mode), 'attachments'))).toEqual([])
  })

  it('runs in an isolated environment pointed at this run\'s gateway', async () => {
    install(mode, { events: answer(mode) })
    await runTurn(mode)

    const env = recordedEnv()
    const root = runtimeDir(mode)
    const config = existsSync(join(record, 'config')) ? recorded('config') : ''
    const url = {
      'claude-code': () => env.ANTHROPIC_BASE_URL,
      'opencode': () => JSON.parse(config).providers.cursorpp.settings.baseURL,
      'codex': () => /^base_url = "(.+)"$/m.exec(config)![1],
      'deepseek': () => env.DEEPSEEK_BASE_URL,
      'zcode': () => JSON.parse(config).config.providerConfigRules.providerRules[0].config.api.baseUrl,
    }[mode]() as string
    const token = GATEWAY.exec(url)![1]
    expect(url.split(token)[1]).toBe({ 'claude-code': '/anthropic', 'opencode': '/openai/v1', 'codex': '/openai', 'deepseek': '/anthropic', 'zcode': '/openai/v1' }[mode])
    const key = {
      'claude-code': () => env.ANTHROPIC_AUTH_TOKEN,
      'opencode': () => JSON.parse(config).providers.cursorpp.settings.apiKey,
      'codex': () => env.CURSORPP_CODEX_KEY,
      'deepseek': () => env.DEEPSEEK_API_KEY,
      'zcode': () => JSON.parse(config).config.providerConfigRules.providerRules[0].config.access.apiKey,
    }[mode]()
    expect(key).toBe(token)

    expect(env.HOME).toBe(join(root, 'home'))
    for (const name of { 'claude-code': ['CLAUDE_CONFIG_DIR'], 'opencode': ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'], 'codex': ['CODEX_HOME'], 'deepseek': ['DSH_HOME'], 'zcode': ['ZCODE_DATA_BASE_DIR'] }[mode])
      expect(env[name]).toMatch(new RegExp(`^${root}/`))
    expect(`${recorded('env')}${config}`).not.toMatch(/parent-/)

    // Nothing that holds the token outlives the run.
    if (config) {
      expect(statSync(join(record, 'config')).mode & 0o777).toBe(0o600)
      const leftovers = readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && entry.name !== COMMANDS[mode])
      expect(leftovers.map(entry => entry.name)).toEqual([])
    }
    expect(getGatewayRun(token)).toBeUndefined()
  })

  it('reports a failing CLI as a provider error, without its token', async () => {
    install(mode, { events: start, after: 'echo "upstream exploded for $(grep -ohE "[0-9a-f]{48}" "$rec"/* | head -1)" >&2; exit 1' })
    expect(await failureOf(mode)).toBe('upstream exploded for <token>')
    expect(readdirSync(runtimeDir(mode))).not.toContain('attachments')
  })

  it('kills the CLI and its children on timeout', async () => {
    // Long enough for the script to have started its child.
    process.env.HARNESS_RUN_TIMEOUT_MS = '1500'
    install(mode, { events: start, after: `sleep 30 &\necho $! > ${quote(join(dir, 'record', 'child'))}\nwait` })
    expect(await failureOf(mode)).toMatch(/^\w.* timed out\.$/)
    await expectDead('pid')
    await expectDead('child')
  })

  it('stops quietly when the user cancels, closing open tools', async () => {
    install(mode, { events: [...start, ...openTool], after: 'sleep 30' })
    const session = createEphemeralSession('cancel')
    const frames = await runTurn(mode, {}, session, (frame) => {
      if (frame.interactionUpdate?.toolCallStarted)
        pushSessionMessage(session, { conversationAction: { cancelAction: { reason: 'user' } } })
    })
    expect(updates(frames, 'toolCallCompleted')[0].toolCall.shellToolCall.result.failure.stdout).toBe('Cancelled')
    expect(checkpointOf(frames)).toBeUndefined()
    await expectDead('pid')
  })
})

describe('run outcome', () => {
  it('does not start anything for an already cancelled run', async () => {
    install('codex', { events: answer('codex') })
    const session = createEphemeralSession('cancelled')
    session.cancelledReason = 'user'
    expect(await runTurn('codex', {}, session)).toEqual([])
    expect(readdirSync(record)).toEqual([])
  })

  it.each<[ExternalHarnessMode, Json[], string]>([
    ['claude-code', [{ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 500 boom', session_id: 's' }], 'API Error: 500 boom'],
    ['claude-code', [{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom one'], session_id: 's' }], 'boom one'],
    ['opencode', [{ type: 'error', sessionID: 's', error: { type: 'provider', message: 'boom' } }], 'boom'],
    ['codex', [{ type: 'turn.failed', error: { message: 'boom' } }], 'boom'],
    ['deepseek', [{ type: 'final', sessionId: 's', reason: { kind: 'aborted' }, text: '' }], 'aborted'],
    ['zcode', [zcode('turn.failed', { error: { message: 'Model failed.', underlyingErrorMessage: 'boom' } }), { type: 'result', sessionId: SESSION.zcode, response: '', projection: { status: 'idle' } }], 'Model failed. boom'],
  ])('fails when %s reports an error but exits 0', async (mode, events, message) => {
    install(mode, { events })
    expect(await failureOf(mode)).toContain(message)
    // The failed prompt must not be replayed by resuming a session that never answered.
    expect(getHarnessSession(mode, CONVERSATION)).toBeUndefined()
  })

  it.each<ExternalHarnessMode>(['codex', 'deepseek', 'zcode'])('fails when %s exits 0 without a result', async (mode) => {
    install(mode, { events: TRANSCRIPTS[mode].start })
    expect(await failureOf(mode)).toContain('ended without reporting a result')
  })

  it.each<[ExternalHarnessMode, string]>([
    ['claude-code', 'No conversation found with session ID: old'],
    ['codex', 'Error: thread/resume failed: no rollout found for thread id old'],
    ['deepseek', 'session "old" does not exist'],
    ['zcode', 'Session not found: old'],
  ])('drops a stored session that %s rejects', async (mode, stderr) => {
    setHarnessSession(mode, CONVERSATION, 'old')
    install(mode, { after: `echo ${quote(stderr)} >&2; exit 1` })
    expect(await failureOf(mode)).toContain('could not resume its earlier session')
    expect(getHarnessSession(mode, CONVERSATION)).toBeUndefined()
  })

  it('keeps a stored session when the failure is about something else', async () => {
    setHarnessSession('codex', CONVERSATION, 'old')
    install('codex', { after: 'echo "429 too many requests" >&2; exit 1' })
    expect(await failureOf('codex')).toContain('429')
    expect(getHarnessSession('codex', CONVERSATION)).toBe('old')
  })

  it('survives malformed output and a broken sessions file', async () => {
    mkdirSync(join(dir, 'harnesses'), { recursive: true })
    writeFileSync(join(dir, 'harnesses', 'sessions.json'), '{ nope')
    install('codex', {
      before: `echo 'not json'; echo '[1]'; echo 'null'; echo '{"type":"item.completed"}'; echo '{"type":"item.completed","item":{"id":"x","type":"file_change","changes":"?"}}'`,
      events: answer('codex'),
    })
    const frames = await runTurn('codex')
    expect(textOf(frames)).toBe('Hello world')
    expect(JSON.parse(readFileSync(join(dir, 'harnesses', 'sessions.json'), 'utf8'))).toEqual({
      version: 1,
      sessions: { [`codex:${CONVERSATION}`]: { sessionId: SESSION.codex, updatedAt: expect.any(Number) } },
    })
  })

  it('prefers the usage counted by the gateway over the CLI\'s own', async () => {
    install('deepseek', { events: answer('deepseek') })
    const own = updates(await runTurn('deepseek'), 'turnEnded')[0]
    expect(own).toMatchObject({ outputTokens: '7' })

    await setHarnessMode('deepseek')
    const frames = await collect(handleExternalHarnessRun(request(), null), (frame) => {
      if (frame.interactionUpdate?.textDelta) {
        const token = GATEWAY.exec(recordedEnv().DEEPSEEK_BASE_URL)![1]
        recordGatewayUsage(token, { inputTokens: 100, outputTokens: 50, cacheReadTokens: 900, cacheWriteTokens: 0, promptTokens: 1000 })
      }
    })
    expect(Number(updates(frames, 'turnEnded')[0].outputTokens)).toBeGreaterThanOrEqual(50)
    expect(checkpointOf(frames)!.tokenDetails.usedTokens).toBeGreaterThanOrEqual(1000)
  })

  it('checkpoints without starting the CLI when there is nothing to resume', async () => {
    install('codex', { events: answer('codex') })
    const frames = await runTurn('codex', { userText: '', isResume: true })
    expect(checkpointOf(frames)).toBeDefined()
    expect(readdirSync(record)).toEqual([])
  })

  it('separates answer segments around a tool call', async () => {
    const [first, second] = ['Let me look.', 'Done.'].map((text, index) => ({ type: 'item.completed', item: { id: `m${index}`, type: 'agent_message', text } }))
    install('codex', { events: [first, ...TRANSCRIPTS.codex.tools.slice(0, 2), second, { type: 'turn.completed' }] })
    const frames = await runTurn('codex')
    expect(textOf(frames)).toBe('Let me look.\n\nDone.')
    expect(storedSteps(frames).map(step => Object.keys(step)[0])).toEqual(['assistantMessage', 'toolCall', 'assistantMessage'])
  })

  it('is what handleConversationRun uses for an external mode', async () => {
    install('opencode', { events: answer('opencode') })
    await setHarnessMode('opencode')
    expect(textOf(await collect(handleConversationRun(request(), createEphemeralSession('route'))))).toBe('Hello world')
    expect(recordedArgs()[0]).toBe('run')
  })
})

describe('tool cards', () => {
  /** Encodes both frames of a card and returns the completed call as the client would decode it. */
  async function card(event: Partial<HarnessToolEvent> & { name: string }): Promise<Json> {
    const full: HarnessToolEvent = { id: 'call-1', phase: 'done', ...event }
    const { toolType, args, result } = buildToolCard(full, 'Codex', workspace)
    async function* frames(): AsyncGenerator<AgentServerMessage> {
      yield toolCallStarted(full.id, toolType, args, 'm')
      yield toolCallCompleted(full.id, toolType, args, result, 'm')
    }
    const [, completed] = await collect(frames())
    return completed.interactionUpdate.toolCallCompleted.toolCall
  }

  it('maps each kind of tool to its Cursor card with a result', async () => {
    expect((await card({ name: 'Read', input: { file_path: '/w/a.ts' }, output: 'one\ntwo' })).readToolCall)
      .toMatchObject({ args: { path: '/w/a.ts' }, result: { success: { content: 'one\ntwo', totalLines: 2 } } })
    expect((await card({ name: 'glob', input: { pattern: '*.ts' }, output: 'a.ts\nb.ts' })).globToolCall.result.success.files).toEqual(['a.ts', 'b.ts'])
    expect((await card({ name: 'Grep', input: { pattern: 'foo' }, output: 'a.ts:3:foo bar' })).grepToolCall.result.success.workspaceResults[workspace].content.matches)
      .toEqual([{ file: 'a.ts', matches: [expect.objectContaining({ lineNumber: 3, content: 'foo bar' })] }])
    expect((await card({ name: 'WebFetch', input: { url: 'https://example.com' }, output: '# Hi' })).webFetchToolCall)
      .toMatchObject({ args: { url: 'https://example.com' }, result: { success: { markdown: '# Hi' } } })
    expect((await card({ name: 'web_search', input: { query: 'cats' }, output: 'found' })).webSearchToolCall)
      .toMatchObject({ args: { searchTerm: 'cats' }, result: { success: { references: [expect.objectContaining({ chunk: 'found' })] } } })
    expect((await card({ name: 'Task', input: { description: 'look', prompt: 'p' }, output: 'answer' })).taskToolCall)
      .toMatchObject({ args: { description: 'look' }, result: { success: { conversationSteps: [{ assistantMessage: { text: 'answer' } }] } } })
    expect((await card({ name: 'mcp__github__list_issues', input: { repo: 'x' }, output: '[]' })).mcpToolCall)
      .toMatchObject({ args: { toolName: 'list_issues', providerIdentifier: 'github', args: { repo: 'x' } }, result: { success: { content: [{ text: { text: '[]' } }] } } })
    expect((await card({ name: 'update_plan', input: { steps: ['a'] }, output: 'ok' })).mcpToolCall.args)
      .toMatchObject({ toolName: 'update_plan', providerIdentifier: 'Codex' })
  })

  it('shows todo lists, questions, skills and memory as more than a nameless call', async () => {
    expect((await card({ name: 'TodoWrite', input: { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }] } })).updateTodosToolCall)
      .toMatchObject({ args: { todos: [{ content: 'a', status: 'TODO_STATUS_COMPLETED' }, { content: 'b', status: 'TODO_STATUS_IN_PROGRESS' }] }, result: { success: { totalCount: 2 } } })
    expect((await card({ name: 'update_plan', input: { plan: [{ step: 'look', status: 'pending' }] } })).updateTodosToolCall.result.success.todos)
      .toEqual([expect.objectContaining({ id: '1', content: 'look', status: 'TODO_STATUS_PENDING' })])
    expect((await card({ name: 'AskUserQuestion', input: { questions: [{ question: 'Which?', options: [{ label: 'A' }, 'B'] }] }, output: 'A' })).askQuestionToolCall)
      .toMatchObject({ args: { questions: [{ prompt: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }] }, result: { success: { answers: [{ freeformText: 'A' }] } } })
    for (const [name, input] of [['Skill', { skill: 'pdf' }], ['skill_load', { name: 'pdf' }], ['memory', { note: 'x' }], ['remember', { fact: 'y' }], ['question', { odd: 1 }], ['todo', { todos: 'none' }]] as const) {
      expect((await card({ name, input, output: 'ok' })).mcpToolCall, name)
        .toMatchObject({ args: { name, toolName: name, providerIdentifier: 'Codex', args: input }, result: { success: { content: [{ text: { text: 'ok' } }] } } })
    }
  })

  it('gives every kind a valid error result', async () => {
    for (const name of ['Bash', 'Read', 'Edit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'mcp__a__b', 'constructor', 'TodoWrite', 'question', 'skill']) {
      const call = await card({ name, input: { todos: [{ content: 'a' }], question: 'Which?' }, output: 'it broke', isError: true })
      const [value] = Object.entries(call).filter(([key]) => key.endsWith('ToolCall')).map(([, value]) => value)
      expect(JSON.stringify(value.result), name).toContain('it broke')
      expect(value.result.success, name).toBeUndefined()
    }
  })

  it('does not throw on inputs of the wrong shape', async () => {
    const input = { command: 5, file_path: {}, path: null, pattern: [1], url: false, query: {}, paths: [null, 3], prompt: 1, timeout: 'x', description: [] }
    for (const name of ['Bash', 'Read', 'Edit', 'file_change', 'apply_patch', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'mcp__a__b', '', '__proto__'])
      await expect(card({ name, input }), name).resolves.toBeDefined()
    for (const name of ['TodoWrite', 'update_plan', 'question', 'skill']) {
      for (const odd of [{ todos: [null, 3] }, { plan: {} }, { questions: [null] }, { questions: [] }, { question: 'q', options: [null, 1] }])
        await expect(card({ name, input: odd }), name).resolves.toBeDefined()
    }
    const untyped = { name: undefined, input: ['x'], output: { a: 1 } } as unknown as { name: string }
    expect((await card(untyped)).mcpToolCall).toMatchObject({ args: { toolName: 'tool' }, result: { success: { content: [{ text: { text: '{"a":1}' } }] } } })
  })

  it('shows the diff of an edit from what the harness reported', async () => {
    writeFileSync(join(workspace, 'a.txt'), 'one\nTWO\n')
    const success = async (event: Partial<HarnessToolEvent>, name = 'Edit'): Promise<Json> =>
      (await card({ name, ...event })).editToolCall.result.success
    expect(await success({ input: { file_path: 'a.txt' }, before: 'one\ntwo\n' })).toMatchObject({ linesAdded: 1, linesRemoved: 1, beforeFullFileContent: 'one\ntwo\n', afterFullFileContent: 'one\nTWO\n' })
    expect(await success({ input: { file_path: 'a.txt', old_string: 'two', new_string: 'TWO' } })).toMatchObject({ linesAdded: 1, linesRemoved: 1 })
    expect(await success({ input: { input: '*** Begin Patch\n*** Update File: a.txt\n@@\n-two\n+TWO\n*** End Patch' } }, 'apply_patch')).toMatchObject({ path: 'a.txt', linesAdded: 1, linesRemoved: 1 })
  })
})
