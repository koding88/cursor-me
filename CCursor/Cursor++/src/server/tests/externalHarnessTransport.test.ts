import type { ParsedRunRequest } from '../handlers/agent/protocol'
import type { AgentSession } from '../handlers/agent/session'
import type * as claudeAgent from '../handlers/llm/claude-agent'
import type { HarnessEvent } from '../services/harness/harnessStream'
import type { HarnessPermissionDecision, HarnessQuestionAnswer, HarnessTransportContext, HarnessTransportRun } from '../services/harness/transport'
import { Buffer } from 'node:buffer'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fromBinary, toBinary, toJson } from '@bufbuild/protobuf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureRoutesFile, setHarnessMode } from '../config/routesStore'
import { AgentServerMessageSchema, ConversationStepSchema } from '../gen/agent_v1_pb'
import { getCachedBlob } from '../handlers/agent/blobStore'
import { handleExternalHarnessRun } from '../handlers/agent/externalHarnessRuntime'
import { emptyParsed } from '../handlers/agent/protocol/shared'
import { createEphemeralSession, markSessionClosed, pushSessionMessage } from '../handlers/agent/session'
import { readTurnBaseline } from '../handlers/agent/turnTracker'
import { HARNESS_ADAPTERS } from '../services/harness/adapters'
import { resetGatewayForTests } from '../services/harness/gateway'
import { getHarnessSession, setHarnessSession, setHarnessSessionsFileForTests } from '../services/harness/harnessSessions'
import { resetLocalServerBaseUrlForTests, setLocalServerBaseUrl } from '../services/harness/localServerUrl'
import { cacheMessage, useTempAgentDatabase } from './helpers'

const { stopClaudeAgentSession } = vi.hoisted(() => ({ stopClaudeAgentSession: vi.fn() }))
vi.mock('../handlers/llm/claude-agent', async importOriginal => ({ ...await importOriginal<typeof claudeAgent>(), stopClaudeAgentSession }))

/** Runs the real runtime and runner with a transport scripted per test in place of Codex's. */
const CONVERSATION = 'conv-1'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Json = Record<string, any>

let dir: string
let context: HarnessTransportContext | undefined
const dispose = vi.fn()
const originalRun = HARNESS_ADAPTERS.codex.run

useTempAgentDatabase()

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor-transport-')))
  mkdirSync(join(dir, 'workspace'))
  process.env.CCURSOR_HARNESS_RUNTIME_DIR = join(dir, 'harnesses')
  context = undefined
  dispose.mockReset()
  stopClaudeAgentSession.mockReset()
  setHarnessSessionsFileForTests(null)
  setLocalServerBaseUrl('http://127.0.0.1:4567/')
  await ensureRoutesFile()
  await setHarnessMode('codex')
})

afterEach(() => {
  HARNESS_ADAPTERS.codex.run = originalRun
  delete process.env.CCURSOR_HARNESS_RUNTIME_DIR
  delete process.env.HARNESS_RUN_TIMEOUT_MS
  resetLocalServerBaseUrlForTests()
  resetGatewayForTests()
  rmSync(dir, { recursive: true, force: true })
})

function script(events: (context: HarnessTransportContext) => AsyncGenerator<HarnessEvent>, overrides: Partial<HarnessTransportRun> = {}): void {
  HARNESS_ADAPTERS.codex.run = (given) => {
    context = given
    return { events: events(given), usage: () => undefined, dispose, ...overrides }
  }
}

function start(overrides: Partial<ParsedRunRequest> = {}, session: AgentSession | null = null): ReturnType<typeof handleExternalHarnessRun> {
  return handleExternalHarnessRun({
    ...emptyParsed(),
    userText: 'do the thing',
    modelId: 'claude-sonnet-4',
    conversationId: CONVERSATION,
    mode: 'AGENT_MODE_AGENT',
    env: { workspacePaths: [join(dir, 'workspace')] },
    ...overrides,
  }, session)
}

async function runTurn(overrides: Partial<ParsedRunRequest> = {}, session: AgentSession | null = null, onFrame?: (frame: Json) => void): Promise<Json[]> {
  const frames: Json[] = []
  for await (const frame of start(overrides, session)) {
    const decoded = toJson(AgentServerMessageSchema, fromBinary(AgentServerMessageSchema, toBinary(AgentServerMessageSchema, frame))) as Json
    frames.push(decoded)
    onFrame?.(decoded)
  }
  return frames
}

async function failureOf(): Promise<string> {
  const error = await runTurn().then(() => null, (error: unknown) => error) as { details: Array<{ value: { details: { detail: string } } }> } | null
  expect(error).not.toBeNull()
  return error!.details[0].value.details.detail
}

const updates = (frames: Json[], kind: string): Json[] => frames.flatMap(frame => frame.interactionUpdate?.[kind] ? [frame.interactionUpdate[kind]] : [])
const textOf = (frames: Json[]): string => updates(frames, 'textDelta').map(update => update.text).join('')
const checkpointOf = (frames: Json[]): Json | undefined => frames.find(frame => frame.conversationCheckpointUpdate)?.conversationCheckpointUpdate
function storedSteps(frames: Json[]): Json[] {
  return readTurnBaseline(checkpointOf(frames)!.turns.at(-1))!.stepBlobIds.map(id =>
    toJson(ConversationStepSchema, fromBinary(ConversationStepSchema, Buffer.from(getCachedBlob(id)!, 'base64'))) as Json)
}

function reply(session: AgentSession, id: number, result: Json): void {
  pushSessionMessage(session, { interactionResponse: { id, askQuestionInteractionResponse: { result } } })
}

/** Answers every interaction query with the given answers, in order. */
function answering(session: AgentSession, ...answers: Json[][]): (frame: Json) => void {
  return (frame) => {
    if (frame.interactionQuery)
      reply(session, frame.interactionQuery.id, { success: { answers: answers.shift() } })
  }
}

const COLOR = { id: 'color', question: 'Which color?', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] }

describe('rich transport run', () => {
  it('hands the turn to the transport and streams, stores and resumes it', async () => {
    script(async function* ({ setSessionId }) {
      setSessionId('thread-1')
      yield { type: 'thinking', text: 'hmm' }
      yield { type: 'thinking_done' }
      yield { type: 'tool', tool: { id: 't1', name: 'bash', input: { command: 'ls' }, phase: 'start' } }
      yield { type: 'tool', tool: { id: 't1', name: 'bash', input: { command: 'ls' }, output: 'a', phase: 'done' } }
      yield { type: 'text', text: 'Done' }
    }, { usage: () => ({ inputTokens: 5, outputTokens: 7 }) })
    const frames = await runTurn({ userText: 'a\0b', userRules: ['Be brief'] })

    expect(textOf(frames)).toBe('Done')
    expect(updates(frames, 'turnEnded')[0]).toMatchObject({ outputTokens: '7' })
    expect(storedSteps(frames).map(step => Object.keys(step)[0])).toEqual(['thinkingMessage', 'toolCall', 'assistantMessage'])
    expect(context).toMatchObject({ prompt: 'ab', cwd: join(dir, 'workspace'), resumeId: undefined, imagePaths: [], root: join(dir, 'harnesses', 'codex'), home: join(dir, 'harnesses', 'codex', 'home') })
    expect(context!.instructions).toContain('Be brief')
    expect(context!.gatewayUrl).toBe(`http://127.0.0.1:4567/harness-gateway/${context!.token}`)
    expect(statSync(context!.home).mode & 0o777).toBe(0o700)
    expect(getHarnessSession('codex', CONVERSATION)).toBe('thread-1')
    expect(dispose).toHaveBeenCalled()
    await vi.waitFor(() => expect(stopClaudeAgentSession).toHaveBeenCalledWith(`harness-gateway:${context!.token}`))

    await runTurn()
    expect(context!.resumeId).toBe('thread-1')
  })

  it('tells a new session about the earlier conversation, a resumed one not', async () => {
    script(async function* () {
      yield { type: 'text', text: 'ok' }
    })
    const historyBlobIds = [cacheMessage('user', '<user_query>\nremember 42\n</user_query>'), cacheMessage('assistant', 'Noted.')]
    await runTurn({ historyBlobIds })
    expect(context!.instructions).toContain('remember 42')
    setHarnessSession('codex', CONVERSATION, 'old')
    await runTurn({ historyBlobIds })
    expect(context!.instructions).not.toContain('remember 42')
  })

  it('writes images for the transport and removes them afterwards', async () => {
    let image = ''
    script(async function* ({ imagePaths }) {
      image = readFileSync(imagePaths[0]).toString('base64')
      yield { type: 'text', text: 'seen' }
    })
    await runTurn({ selectedImages: [{ mimeType: 'image/png', data: PNG }] })
    expect(image).toBe(PNG)
    expect(readdirSync(join(dir, 'harnesses', 'codex', 'attachments'))).toEqual([])
  })

  it('reports a failure without the token and closes open tools', async () => {
    const seen: Json[] = []
    script(async function* ({ token }) {
      yield { type: 'tool', tool: { id: 't1', name: 'bash', input: { command: 'ls' }, phase: 'start' } }
      throw new Error(`exploded for ${token}`)
    })
    await expect(runTurn({}, null, frame => seen.push(frame))).rejects.toThrow()
    expect(updates(seen, 'toolCallCompleted')[0].toolCall.shellToolCall.result.failure.stdout).toBe('No result reported')
    expect(await failureOf()).toBe('exploded for <token>')
    expect(dispose).toHaveBeenCalled()
  })

  it('reports a transport that cannot start', async () => {
    HARNESS_ADAPTERS.codex.run = async () => {
      throw new Error('Codex was not found')
    }
    expect(await failureOf()).toBe('Codex was not found')
  })

  it('drops a stored session only when that session is the problem', async () => {
    setHarnessSession('codex', CONVERSATION, 'old')

    script(async function* () {
      throw new Error('429 too many requests')
    })
    expect(await failureOf()).toContain('429')
    expect(getHarnessSession('codex', CONVERSATION)).toBe('old')

    script(async function* () {
      throw new Error('thread not found')
    })
    expect(await failureOf()).toContain('could not resume its earlier session')
    expect(getHarnessSession('codex', CONVERSATION)).toBeUndefined()
  })

  it.each(['events', 'start'])('times out when %s hangs', async (where) => {
    process.env.HARNESS_RUN_TIMEOUT_MS = '100'
    if (where === 'events') {
      script(async function* () {
        yield { type: 'text', text: 'hi' }
        await new Promise(() => {})
      })
    }
    else {
      HARNESS_ADAPTERS.codex.run = () => new Promise(() => {})
    }
    expect(await failureOf()).toMatch(/timed out\.$/)
    // A transport that never started has nothing to dispose.
    expect(dispose.mock.calls.length > 0).toBe(where === 'events')
  })

  it('ends a cancelled run even if the transport ignores it', async () => {
    const session = createEphemeralSession('cancel')
    script(async function* () {
      yield { type: 'tool', tool: { id: 't1', name: 'bash', input: { command: 'sleep' }, phase: 'start' } }
      await new Promise(() => {})
    })
    const frames = await runTurn({}, session, (frame) => {
      if (frame.interactionUpdate?.toolCallStarted)
        pushSessionMessage(session, { conversationAction: { cancelAction: { reason: 'user' } } })
    })
    expect(updates(frames, 'toolCallCompleted')[0].toolCall.shellToolCall.result.failure.stdout).toBe('Cancelled')
    expect(checkpointOf(frames)).toBeUndefined()
    expect(dispose).toHaveBeenCalled()
  })

  it('disposes a transport that finishes starting after the run was cancelled', async () => {
    const session = createEphemeralSession('late')
    let finish: (run: HarnessTransportRun) => void = () => {}
    HARNESS_ADAPTERS.codex.run = () => new Promise((resolve) => {
      finish = resolve
      pushSessionMessage(session, { conversationAction: { cancelAction: { reason: 'user' } } })
    })
    expect(checkpointOf(await runTurn({}, session))).toBeUndefined()
    finish({ events: (async function* () {})(), usage: () => undefined, dispose })
    await vi.waitFor(() => expect(dispose).toHaveBeenCalled())
  })

  it('cleans up when the client stops reading', async () => {
    script(async function* () {
      yield { type: 'text', text: 'one' }
      yield { type: 'text', text: 'two' }
    })
    const set = vi.spyOn(globalThis, 'setInterval')
    const clear = vi.spyOn(globalThis, 'clearInterval')
    for await (const frame of start()) {
      if (frame.message.case === 'interactionUpdate' && frame.message.value.message.case === 'textDelta')
        break
    }
    expect(dispose).toHaveBeenCalled()
    const polls = set.mock.results.filter((_, index) => set.mock.calls[index][1] === 100).map(result => result.value)
    expect(polls).toHaveLength(1)
    expect(clear.mock.calls.map(([timer]) => timer)).toContain(polls[0])
    set.mockRestore()
    clear.mockRestore()
  })
})

describe('questions', () => {
  it('shows the card before the answer, passes the answer back and stores the card', async () => {
    const session = createEphemeralSession('ask')
    let answer: HarnessQuestionAnswer | undefined
    script(async function* ({ interaction }) {
      yield { type: 'text', text: 'Let me ask.' }
      answer = await interaction.askQuestion({ requestId: 'r1', toolCallId: 'call-q', questions: [COLOR, { id: 'sizes', question: 'Sizes?', multiple: true, options: [{ label: 'S' }, { label: 'M' }] }] })
      yield { type: 'text', text: 'Red it is.' }
    })
    const frames = await runTurn({}, session, (frame) => {
      if (!frame.interactionQuery)
        return
      expect(answer).toBeUndefined()
      reply(session, frame.interactionQuery.id, { success: { answers: [{ questionId: 'color', selectedOptionIds: ['option-1'] }, { questionId: 'sizes', selectedOptionIds: ['option-2'], freeformText: 'XL' }] } })
    })

    expect(answer).toEqual({ requestId: 'r1', answers: { color: 'Red', sizes: ['M', 'XL'] } })
    const at = (find: (frame: Json) => unknown): number => frames.findIndex(find)
    const started = at(frame => frame.interactionUpdate?.toolCallStarted)
    const query = at(frame => frame.interactionQuery)
    const completed = at(frame => frame.interactionUpdate?.toolCallCompleted)
    expect(at(frame => frame.interactionUpdate?.textDelta)).toBeLessThan(started)
    expect(started).toBeLessThan(query)
    expect(query).toBeLessThan(completed)

    expect(frames[query].interactionQuery.askQuestionInteractionQuery).toMatchObject({
      toolCallId: 'call-q',
      args: { questions: [{ id: 'color', prompt: 'Which color?', options: [{ id: 'option-1', label: 'Red — warm' }, { id: 'option-2', label: 'Blue' }] }, { id: 'sizes', allowMultiple: true }] },
    })
    expect(frames[started].interactionUpdate.toolCallStarted.callId).toBe('call-q')
    expect(textOf(frames)).toBe('Let me ask.\n\nRed it is.')
    expect(storedSteps(frames).map(step => Object.keys(step)[0])).toEqual(['assistantMessage', 'toolCall', 'assistantMessage'])
    expect(storedSteps(frames)[1].toolCall.askQuestionToolCall.result.success.answers[0]).toMatchObject({ questionId: 'color', selectedOptionIds: ['option-1'] })
  })

  it('keeps streaming while it waits and asks one question at a time', async () => {
    const session = createEphemeralSession('parallel')
    const results: unknown[] = []
    script(async function* ({ interaction }) {
      const asked = ['a', 'b'].map(id => interaction.askQuestion({ requestId: id, questions: [{ ...COLOR, id }] }).then(result => results.push(result.answers)))
      await new Promise(resolve => setTimeout(resolve, 60))
      yield { type: 'text', text: 'still here' }
      await Promise.all(asked)
    })
    let open = 0
    await runTurn({}, session, (frame) => {
      if (frame.interactionQuery)
        expect(++open).toBe(1)
      if (frame.interactionUpdate?.toolCallCompleted)
        open--
      // The first answer comes only once the text got through; the second right away.
      if (frame.interactionUpdate?.textDelta)
        reply(session, 1, { success: { answers: [{ questionId: 'a', selectedOptionIds: ['option-1'] }] } })
      if (frame.interactionQuery?.id === 2)
        reply(session, 2, { success: { answers: [{ questionId: 'b', selectedOptionIds: ['option-2'] }] } })
    })
    expect(results).toEqual([{ a: 'Red' }, { b: 'Blue' }])
  })

  it('does not store what was typed into a secret question', async () => {
    const session = createEphemeralSession('secret')
    let answer: HarnessQuestionAnswer | undefined
    script(async function* ({ interaction }) {
      answer = await interaction.askQuestion({ requestId: 'r', questions: [{ id: 'key', question: 'API key?', secret: true }] })
      yield { type: 'text', text: 'ok' }
    })
    const frames = await runTurn({}, session, answering(session, [{ questionId: 'key', freeformText: 'hunter2' }]))
    expect(answer!.answers).toEqual({ key: 'hunter2' })
    expect(JSON.stringify([frames, storedSteps(frames)])).not.toContain('hunter2')
  })

  it.each<[string, (session: AgentSession, id: number) => void]>([
    ['skipped', (session, id) => reply(session, id, { rejected: { reason: 'user' } })],
    ['left empty', (session, id) => reply(session, id, { success: {} })],
    ['answered with another kind of response', (session, id) => pushSessionMessage(session, { interactionResponse: { id, webSearchRequestResponse: { approved: {} } } })],
    ['cut off', session => markSessionClosed(session)],
  ])('reports a question that was %s as cancelled', async (_name, respond) => {
    const session = createEphemeralSession('skip')
    let answer: HarnessQuestionAnswer | undefined
    script(async function* ({ interaction }) {
      answer = await interaction.askQuestion({ requestId: 'r', questions: [COLOR] })
      yield { type: 'text', text: 'moving on' }
    })
    const frames = await runTurn({}, session, frame => frame.interactionQuery && respond(session, frame.interactionQuery.id))
    expect(answer).toEqual({ requestId: 'r', answers: {}, cancelled: true })
    expect(updates(frames, 'toolCallCompleted')).toHaveLength(1)
    expect(textOf(frames)).toBe('moving on')
  })

  it('answers safely without a session', async () => {
    const answers: unknown[] = []
    script(async function* ({ interaction }) {
      answers.push(await interaction.askQuestion({ requestId: 'q', questions: [COLOR] }), await interaction.requestPermission({ requestId: 'p' }))
      yield { type: 'text', text: 'ok' }
    })
    const frames = await runTurn()
    expect(answers).toEqual([{ requestId: 'q', answers: {}, cancelled: true }, expect.objectContaining({ requestId: 'p', decision: 'deny' })])
    expect(frames.some(frame => frame.interactionQuery)).toBe(false)
  })

  it('settles open questions when the user cancels the run', async () => {
    const session = createEphemeralSession('cancel')
    const answers: unknown[] = []
    script(async function* ({ interaction }) {
      await Promise.all([
        interaction.askQuestion({ requestId: 'q', questions: [COLOR] }).then(answer => answers.push(answer.cancelled)),
        interaction.requestPermission({ requestId: 'p' }).then(answer => answers.push(answer.decision)),
      ])
      yield { type: 'text', text: 'too late' }
    })
    const frames = await runTurn({}, session, (frame) => {
      if (frame.interactionQuery)
        pushSessionMessage(session, { conversationAction: { cancelAction: { reason: 'user' } } })
    })
    expect(answers).toEqual([true, 'deny'])
    expect(updates(frames, 'toolCallCompleted')[0].toolCall.askQuestionToolCall.result.rejected).toBeDefined()
    expect(checkpointOf(frames)).toBeUndefined()
  })

  it.each([false, true])('closes a question the transport abandoned (failing: %s)', async (fails) => {
    const session = createEphemeralSession('abandoned')
    const seen: Json[] = []
    script(async function* ({ interaction }) {
      void interaction.askQuestion({ requestId: 'q', questions: [COLOR] })
      await new Promise(resolve => setTimeout(resolve, 60))
      yield { type: 'text', text: 'never mind' }
      if (fails)
        throw new Error('boom')
    })
    const turn = runTurn({}, session, frame => seen.push(frame))
    await (fails ? expect(turn).rejects.toThrow() : turn)
    expect(updates(seen, 'toolCallCompleted')[0].toolCall.askQuestionToolCall.result.rejected).toBeDefined()
  })
})

describe('permissions', () => {
  const CODEX_OPTIONS = [{ id: 'once', label: 'Yes' }, { id: 'session', label: 'Yes, and don\'t ask again' }, { id: 'abort', label: 'No' }]

  it.each<[string, Array<{ id: string, label: string }> | undefined, Json, Partial<HarnessPermissionDecision>]>([
    ['default allow', undefined, { selectedOptionIds: ['option-1'] }, { decision: 'allow' }],
    ['default deny', undefined, { selectedOptionIds: ['option-2'] }, { decision: 'deny' }],
    ['typed objection', undefined, { freeformText: 'use tmp instead' }, { decision: 'deny', message: 'use tmp instead' }],
    ['unknown option', undefined, { selectedOptionIds: ['nope'] }, { decision: 'deny' }],
    ['harness allow', CODEX_OPTIONS, { selectedOptionIds: ['option-1'] }, { decision: 'allow' }],
    ['harness always', CODEX_OPTIONS, { selectedOptionIds: ['option-2'] }, { decision: 'allow', remember: true }],
    ['harness deny', CODEX_OPTIONS, { selectedOptionIds: ['option-3'] }, { decision: 'deny' }],
    ['added deny', [{ id: 'once', label: 'Run' }], { selectedOptionIds: ['option-2'] }, { decision: 'deny' }],
    ['unclear option', [{ id: 'a', label: 'Run' }, { id: 'b', label: 'Skip' }], { selectedOptionIds: ['option-2'] }, { decision: 'deny' }],
  ])('maps %s', async (_name, options, answer, expected) => {
    const session = createEphemeralSession('permission')
    let decision: HarnessPermissionDecision | undefined
    script(async function* ({ interaction }) {
      decision = await interaction.requestPermission({ requestId: 'p', toolName: 'Bash', input: { command: 'rm x' }, reason: 'Needs write access', options })
      yield { type: 'text', text: 'ok' }
    })
    const frames = await runTurn({}, session, answering(session, [{ questionId: 'permission', ...answer }]))
    expect(decision).toMatchObject({ requestId: 'p', ...expected })
    expect(decision!.remember).toBe(expected.remember)
    const { args } = frames.find(frame => frame.interactionQuery)!.interactionQuery.askQuestionInteractionQuery
    expect(args).toMatchObject({ title: 'Allow Bash?', questions: [{ id: 'permission', prompt: 'Needs write access\n\nrm x' }] })
  })
})
