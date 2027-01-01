import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { HarnessEvent, HarnessToolEvent } from '../services/harness/harnessStream'
import type { HarnessInteraction, HarnessPermissionRequest, HarnessQuestionRequest, HarnessTransportContext, HarnessTransportRun } from '../services/harness/transport'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { deepseekAdapter } from '../services/harness/adapters/deepseek'
import { resolveHarnessBinary } from '../services/harness/harnessBinary'

/** Runs the installed `dsh` (SDK profile) against a local server that speaks Anthropic Messages SSE. */

type Json = Record<string, any>

// The test setup points HOME at a temp dir; the CLI lives in the user's real runtime root (only its binary is used).
process.env.CCURSOR_HARNESS_RUNTIME_DIR ||= join(userInfo().homedir, '.ccursor', 'harnesses')

interface Reply {
  thinking?: string[]
  text?: string[]
  tools?: Array<{ id: string, name: string, input: Json }>
  /** HTTP error instead of a message. */
  error?: string
  /** Only answers requests whose body passes. */
  when?: (body: string) => boolean
  /** Pause between deltas. */
  delayMs?: number
}

const TOKEN = 'run-token-0123456789'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

let base: string
let root: string
let server: Server
let replies: Reply[] = []
let requests: Array<{ url: string, key: unknown, body: Json }> = []
let workspace: string
let runs: HarnessTransportRun[] = []
let runCount = 0

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor transport+deepseek-')))
  root = join(base, 'deepseek')
  mkdirSync(join(root, 'home'), { recursive: true })
  server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', async () => {
      if (!request.url?.endsWith('/messages')) {
        response.writeHead(404).end()
        return
      }
      requests.push({ url: request.url, key: request.headers['x-api-key'], body: JSON.parse(Buffer.concat(chunks).toString()) })
      const body = JSON.stringify(requests.at(-1)!.body)
      const match = replies.findIndex(reply => reply.when?.(body) ?? true)
      const reply = match < 0 ? { text: ['(no more replies)'] } as Reply : replies.splice(match, 1)[0]
      if (reply.error) {
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: reply.error } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (type: string, data: Json): void => {
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      }
      let index = 0
      const block = async (start: Json, deltas: Json[]): Promise<void> => {
        send('content_block_start', { index, content_block: start })
        for (const delta of deltas) {
          send('content_block_delta', { index, delta })
          await sleep(reply.delayMs ?? 5)
        }
        send('content_block_stop', { index })
        index++
      }
      send('message_start', { message: { id: 'msg', type: 'message', role: 'assistant', model: 'fake', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 4 } } })
      if (reply.thinking)
        await block({ type: 'thinking', thinking: '', signature: '' }, [...reply.thinking.map(thinking => ({ type: 'thinking_delta', thinking })), { type: 'signature_delta', signature: 'sig' }])
      if (reply.text)
        await block({ type: 'text', text: '' }, reply.text.map(text => ({ type: 'text_delta', text })))
      for (const { id, name, input } of reply.tools ?? [])
        await block({ type: 'tool_use', id, name, input: {} }, [{ type: 'input_json_delta', partial_json: JSON.stringify(input) }])
      send('message_delta', { delta: { stop_reason: reply.tools ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 6 } })
      send('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
})

beforeEach(() => {
  workspace = mkdtempSync(join(base, 'ws '))
  replies = []
  requests = []
  runs = []
})

afterEach(() => runs.forEach(run => run.dispose()))

afterAll(async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Options extends Partial<HarnessTransportContext> {
  onEvent?: (event: HarnessEvent) => void
}

interface Outcome {
  events: HarnessEvent[]
  sessionId: string | undefined
  error: string | undefined
  run: HarnessTransportRun
}

const noInteraction: HarnessInteraction = {
  askQuestion: async ({ requestId }) => ({ requestId, answers: {}, cancelled: true }),
  requestPermission: async ({ requestId }) => ({ requestId, decision: 'deny' }),
}

async function turn(prompt: string, { onEvent, ...options }: Options = {}): Promise<Outcome> {
  let sessionId: string | undefined
  const run = await deepseekAdapter.run!({
    runId: `run${++runCount}`,
    root,
    home: join(root, 'home'),
    cwd: workspace,
    prompt,
    instructions: '',
    imagePaths: [],
    resumeId: undefined,
    gatewayUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/harness-gateway/${TOKEN}`,
    token: TOKEN,
    isCancelled: () => false,
    interaction: noInteraction,
    setSessionId: (id) => {
      sessionId = id
    },
    ...options,
  })
  runs.push(run)
  const events: HarnessEvent[] = []
  let error: string | undefined
  try {
    for await (const event of run.events) {
      events.push(event)
      onEvent?.(event)
    }
  }
  catch (thrown) {
    error = (thrown as Error).message
  }
  return { events, sessionId, error, run }
}

const textOf = (events: HarnessEvent[]): string => events.map(event => event.type === 'text' ? event.text : '').join('')
function toolsOf(events: HarnessEvent[], phase: 'start' | 'done'): HarnessToolEvent[] {
  return events.flatMap(event => event.type === 'tool' && event.tool.phase === phase ? [event.tool] : [])
}
const runFiles = (): string[] => existsSync(join(root, 'runs')) ? readdirSync(join(root, 'runs')) : []
/** Command lines of live processes that mention `text`. */
function processes(text: string): string[] {
  return execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8', maxBuffer: 16 << 20 }).split('\n').filter(line => line.includes(text))
}

describe.skipIf(process.platform === 'win32' || !resolveHarnessBinary('deepseek'))('deepseek transport (dsh --profile sdk)', { timeout: 30_000 }, () => {
  it('streams deltas, resumes the session, and delivers instructions as system prompt', async () => {
    writeFileSync(join(workspace, 'AGENTS.md'), 'PROJECT_RULE_MARKER\n')
    replies = [{ thinking: ['Let me ', 'think.'], text: ['Hel', 'lo ', 'there'] }]
    const first = await turn('first question', { instructions: 'RULE_MARKER {{not_a_variable}} "quoted"\n\u2028end' })

    expect(first.error).toBeUndefined()
    expect(first.events).toEqual([
      { type: 'thinking', text: 'Let me ' },
      { type: 'thinking', text: 'think.' },
      { type: 'thinking_done' },
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo ' },
      { type: 'text', text: 'there' },
    ])
    expect(first.run.usage()).toEqual({ inputTokens: 10, outputTokens: 6, cacheReadTokens: 4, cacheWriteTokens: 0, promptTokens: 14 })
    expect(first.sessionId).toMatch(/^ccursor-/)
    expect(requests[0].url).toBe(`/harness-gateway/${TOKEN}/anthropic/v1/messages`)
    expect(requests[0].key).toBe(TOKEN)
    const system = JSON.stringify(requests[0].body.system)
    expect(system).toContain('powered by DeepSeek Harness')
    expect(system).toContain(JSON.stringify('RULE_MARKER {{not_a_variable}} "quoted"\n\u2028end').slice(1, -1))
    expect(JSON.stringify(requests[0].body.messages)).toContain('PROJECT_RULE_MARKER')
    expect(JSON.stringify(requests[0].body.messages)).not.toContain('RULE_MARKER {{')
    const tools = requests[0].body.tools.map((tool: Json) => tool.name)
    expect(tools).toEqual(expect.arrayContaining(['bash', 'edit', 'skill', 'web_fetch', 'ask_user_question']))
    expect(tools).not.toContain('web_search')
    expect(tools).not.toContain('schedule_create')
    expect(runFiles()).toEqual([])

    replies = [{ text: ['again'] }]
    const second = await turn('second question', { resumeId: first.sessionId })
    expect(second.error).toBeUndefined()
    expect(textOf(second.events)).toBe('again')
    expect(second.sessionId).toBe(first.sessionId)
    const history = JSON.stringify(requests[1].body.messages)
    expect(history).toContain('first question')
    expect(history).toContain('Hello there')
    expect(history).toContain('second question')
  })

  it('reports tool cards with inputs, exit codes, diffs and skills', async () => {
    const file = join(workspace, 'a.txt')
    mkdirSync(join(workspace, '.agents', 'skills', 'demo'), { recursive: true })
    writeFileSync(join(workspace, '.agents', 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: Demo skill\n---\nSKILL_BODY\n')
    writeFileSync(file, 'one\ntwo\n')
    replies = [
      { text: ['Working.'], tools: [{ id: 't1', name: 'bash', input: { command: 'echo hi; exit 3', description: 'Fail' } }, { id: 't2', name: 'read', input: { file_path: file } }] },
      { tools: [{ id: 't3', name: 'edit', input: { file_path: file, old_string: 'two', new_string: 'three' } }, { id: 't4', name: 'skill', input: { name: 'demo' } }] },
      { text: ['Done.'] },
    ]
    const { events, error } = await turn('use tools')
    expect(error).toBeUndefined()
    expect(textOf(events)).toBe('Working.\n\nDone.')
    expect(toolsOf(events, 'start').map(tool => [tool.id, tool.name])).toEqual([['t1', 'bash'], ['t2', 'read'], ['t3', 'edit'], ['t4', 'skill']])
    const [bash, read, edit, skill] = toolsOf(events, 'done')
    expect(bash).toMatchObject({ id: 't1', input: { command: 'echo hi; exit 3' }, output: 'hi', exitCode: 3, isError: true })
    expect(read).toMatchObject({ id: 't2', output: 'one\ntwo', isError: false })
    expect(edit).toMatchObject({ id: 't3', isError: false })
    expect(edit.diff).toContain('-two\n+three')
    expect(skill).toMatchObject({ id: 't4', input: { name: 'demo' }, isError: false })
    expect(skill.output).toContain('SKILL_BODY')
    expect(readFileSync(file, 'utf8')).toBe('one\nthree\n')
  })

  it('bridges user questions and returns the answers as the tool result', async () => {
    const asked: HarnessQuestionRequest[] = []
    replies = [
      { tools: [{ id: 'q1', name: 'ask_user_question', input: { questions: [
        { id: 'color', question: 'Which color?', header: 'Color', options: [{ label: 'Red' }, { label: 'Blue', description: 'Calm' }] },
        { id: 'parts', question: 'Which parts?', options: [{ label: 'A' }, { label: 'B' }], multi_select: true },
      ] } }] },
      { text: ['Thanks.'] },
    ]
    const { events, error } = await turn('ask me', {
      interaction: {
        ...noInteraction,
        askQuestion: async (request) => {
          asked.push(request)
          return { requestId: request.requestId, answers: { color: 'Blue', parts: ['A', 'something else'] } }
        },
      },
    })
    expect(error).toBeUndefined()
    expect(asked).toEqual([{
      requestId: expect.any(String),
      toolCallId: 'q1',
      toolName: 'ask_user_question',
      questions: [
        { id: 'color', question: 'Which color?', header: 'Color', options: [{ label: 'Red' }, { label: 'Blue', description: 'Calm' }], multiple: false, allowCustom: true },
        { id: 'parts', question: 'Which parts?', options: [{ label: 'A' }, { label: 'B' }], multiple: true, allowCustom: true },
      ],
    }])
    expect(toolsOf(events, 'start')).toEqual([])
    expect(textOf(events)).toBe('Thanks.')
    expect(JSON.stringify(requests[1].body.messages)).toContain(JSON.stringify(JSON.stringify({ answers: [
      { id: 'color', selected: ['Blue'] },
      { id: 'parts', selected: ['A'], custom: 'something else' },
    ] })).slice(1, -1))
  })

  it('bridges approvals: allow runs the command, deny refuses it', async () => {
    const asked: HarnessPermissionRequest[] = []
    const command = (name: string): Json => ({ command: `echo ran > "${join(workspace, name)}"`, description: 'Write', sandbox_permissions: 'danger-full-access', justification: 'because' })
    replies = [
      { tools: [{ id: 'p1', name: 'bash', input: command('allowed') }, { id: 'p2', name: 'bash', input: command('denied') }] },
      { text: ['ok'] },
    ]
    const { events, error } = await turn('escalate', {
      interaction: {
        ...noInteraction,
        requestPermission: async (request) => {
          asked.push(request)
          return { requestId: request.requestId, decision: asked.length === 1 ? 'allow' : 'deny' }
        },
      },
    })
    expect(error).toBeUndefined()
    expect(asked.map(request => [request.toolName, request.input?.command])).toEqual([['bash', command('allowed').command], ['bash', command('denied').command]])
    expect(asked[0].reason).toContain('because')
    expect(toolsOf(events, 'done').map(tool => [tool.id, tool.isError])).toEqual([['p1', false], ['p2', true]])
    expect(existsSync(join(workspace, 'allowed'))).toBe(true)
    expect(existsSync(join(workspace, 'denied'))).toBe(false)
  })

  it('shows a subagent as one tool and keeps its text out of the chat', async () => {
    const isRoot = (body: string): boolean => body.includes('ROOT_PROMPT')
    replies = [
      { when: isRoot, tools: [{ id: 'a1', name: 'subagent', input: { description: 'Look around', prompt: 'CHILD_TASK' } }] },
      { when: body => !isRoot(body), text: ['CHILD_ANSWER'] },
      { when: isRoot, text: ['Root text.'] },
      { when: isRoot, text: ['Root text.'] },
    ]
    const { events, error } = await turn('ROOT_PROMPT')
    expect(error).toBeUndefined()
    expect(requests.some(request => !isRoot(JSON.stringify(request.body)))).toBe(true)
    expect(toolsOf(events, 'done')).toMatchObject([{ id: 'a1', name: 'subagent', isError: false }])
    expect(textOf(events)).toContain('Root text.')
    expect(textOf(events)).not.toContain('CHILD_ANSWER')
  })

  it('sends attached images natively', async () => {
    const image = join(workspace, 'image-1.png')
    writeFileSync(image, Buffer.from(PNG, 'base64'))
    replies = [{ text: ['seen'] }]
    const { error } = await turn('look', { imagePaths: [image] })
    expect(error).toBeUndefined()
    const blocks = requests[0].body.messages.flatMap((message: Json) => message.content)
    expect(blocks).toContainEqual(expect.objectContaining({ type: 'image', source: expect.objectContaining({ type: 'base64', media_type: 'image/png' }) }))
  })

  it('cancels a running command, kills its processes, and leaves a resumable session', async () => {
    let cancelled = false
    replies = [{ text: ['Waiting.'], tools: [{ id: 's1', name: 'bash', input: { command: 'sleep 98.7654', description: 'Sleep' } }] }]
    const startedAt = Date.now()
    const first = await turn('sleep', {
      isCancelled: () => cancelled,
      onEvent: (event) => {
        if (event.type === 'tool' && event.tool.phase === 'start')
          setTimeout(() => cancelled = true, 300)
      },
    })
    expect(first.error).toBeUndefined()
    expect(Date.now() - startedAt).toBeLessThan(10_000)
    expect(toolsOf(first.events, 'done')).toMatchObject([{ id: 's1', isError: true, output: 'Cancelled' }])
    first.run.dispose()
    first.run.dispose()
    expect(runFiles()).toEqual([])
    expect(processes('sleep 98.7654')).toEqual([])
    expect(processes(join(root, 'runs'))).toEqual([])

    replies = [{ text: ['back'] }]
    const second = await turn('continue', { resumeId: first.sessionId })
    expect(second.error).toBeUndefined()
    expect(textOf(second.events)).toBe('back')
  })

  it('does not start dsh for a turn that is already cancelled or disposed', async () => {
    const { events, error } = await turn('never', { isCancelled: () => true })
    expect([events, error, requests, runFiles()]).toEqual([[], undefined, [], []])
  })

  it('fails with the harness message, without the token', async () => {
    replies = [{ error: `bad request for ${TOKEN}` }]
    const failed = await turn('fail')
    expect(failed.error).toContain('bad request for <token>')

    const stale = await turn('hello', { resumeId: 'ccursor-missing' })
    expect(stale.error).toMatch(/resume failed/i)
    expect(stale.sessionId).toBeUndefined()
    expect(runFiles()).toEqual([])
  })

  it('runs conversations side by side in one runtime root', async () => {
    replies = [{ text: ['x'], delayMs: 200 }, { text: ['x'], delayMs: 200 }, { text: ['x'], delayMs: 200 }]
    const fresh = join(base, 'fresh')
    mkdirSync(join(fresh, 'home'), { recursive: true })
    const all = await Promise.all(['a', 'b', 'c'].map(prompt => turn(prompt, { root: fresh, home: join(fresh, 'home') })))
    expect(all.map(outcome => [outcome.error, textOf(outcome.events)])).toEqual([[undefined, 'x'], [undefined, 'x'], [undefined, 'x']])
    expect(new Set(all.map(outcome => outcome.sessionId)).size).toBe(3)
  })
})
