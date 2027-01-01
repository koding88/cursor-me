import type { AddressInfo } from 'node:net'
import type { HarnessEvent, HarnessToolEvent } from '../services/harness/harnessStream'
import type { HarnessPermissionDecision, HarnessPermissionRequest, HarnessQuestionAnswer, HarnessQuestionRequest, HarnessTransportContext, HarnessTransportRun } from '../services/harness/transport'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { opencodeAdapter } from '../services/harness/adapters/opencode'

/**
 * Runs the real opencode CLI against a scripted Chat Completions gateway. Nothing leaves the machine.
 * Skipped where opencode is not installed.
 */
const BIN = [
  join(userInfo().homedir, '.opencode', 'bin', 'opencode'),
  join(userInfo().homedir, '.ccursor', 'harnesses', 'opencode', 'bin', 'opencode'),
  '/opt/homebrew/bin/opencode',
  '/usr/local/bin/opencode',
].find(existsSync)
const TOKEN = 'tok-0123456789abcdef'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Json = Record<string, any>

interface ModelStep {
  thinking?: string[]
  text?: string[]
  tools?: Array<{ id: string, name: string, input: Json }>
  /** Fail the request with this HTTP status. */
  status?: number
  /** Send what there is and leave the response open. */
  hang?: boolean
}

interface Gateway {
  url: string
  requests: Array<{ path: string, auth: string | undefined, body: Json }>
  close: () => void
}

/** Answers the n-th request with the n-th step, or by looking at the request. */
async function startGateway(script: ModelStep[] | ((body: Json, index: number) => ModelStep)): Promise<Gateway> {
  const requests: Gateway['requests'] = []
  const server = createServer((request, response) => {
    let raw = ''
    request.on('data', chunk => raw += chunk)
    request.on('end', () => {
      const body: Json = JSON.parse(raw)
      requests.push({ path: request.url!, auth: request.headers.authorization, body })
      const index = requests.length - 1
      const step = typeof script === 'function' ? script(body, index) : script[index] ?? { text: ['unexpected request'] }
      if (step.status) {
        response.writeHead(step.status, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: `model failure for ${TOKEN}`, type: 'invalid_request_error' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (delta: Json, finish: string | null = null, usage?: Json): void => {
        const chunk = { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'byok', choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) }
        response.write(`data: ${JSON.stringify(chunk)}\n\n`)
      }
      send({ role: 'assistant' })
      step.thinking?.forEach(text => send({ reasoning_content: text }))
      step.text?.forEach(text => send({ content: text }))
      if (step.hang)
        return
      step.tools?.forEach((tool, i) => {
        const args = JSON.stringify(tool.input)
        send({ tool_calls: [{ index: i, id: tool.id, type: 'function', function: { name: tool.name, arguments: args.slice(0, 5) } }] })
        send({ tool_calls: [{ index: i, function: { arguments: args.slice(5) } }] })
      })
      send({}, step.tools ? 'tool_calls' : 'stop', { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25, prompt_tokens_details: { cached_tokens: 8 } })
      response.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/harness-gateway/${TOKEN}`,
    requests,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

let dir: string
let bundled: string
let counter = 0
const savedBundled = process.env.CCURSOR_BUNDLED_HARNESSES_DIR
const cleanups: Array<() => void> = []

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** A directory of its own for a test: opencode runtime plus workspace (a git repository below "user"). */
function sandbox(): { root: string, workspace: string, user: string } {
  const base = join(dir, `t${++counter}`)
  // Brackets and spaces: the path ends up in glob-aware opencode settings.
  const workspace = join(base, 'user', 'my [app]')
  mkdirSync(join(workspace, '.git'), { recursive: true })
  return { root: join(base, 'runtime'), workspace, user: join(base, 'user') }
}

type Overrides = Partial<HarnessTransportContext> & {
  ask?: (request: HarnessQuestionRequest) => Partial<HarnessQuestionAnswer>
  permit?: (request: HarnessPermissionRequest) => Partial<HarnessPermissionDecision>
}

interface Started {
  context: HarnessTransportContext
  run: HarnessTransportRun
  sessions: string[]
  questions: HarnessQuestionRequest[]
  permissions: HarnessPermissionRequest[]
}

async function start(box: ReturnType<typeof sandbox>, gateway: Gateway, { ask, permit, ...overrides }: Overrides = {}): Promise<Started> {
  cleanups.push(gateway.close)
  const sessions: string[] = []
  const questions: HarnessQuestionRequest[] = []
  const permissions: HarnessPermissionRequest[] = []
  const home = join(box.root, 'home')
  mkdirSync(home, { recursive: true })
  const context: HarnessTransportContext = {
    runId: `run${++counter}`,
    root: box.root,
    home,
    cwd: box.workspace,
    prompt: 'PROMPT_MARK',
    instructions: '',
    imagePaths: [],
    resumeId: undefined,
    gatewayUrl: gateway.url,
    token: TOKEN,
    isCancelled: () => false,
    interaction: {
      askQuestion: async (request) => {
        questions.push(request)
        return { requestId: request.requestId, answers: {}, ...(ask?.(request) ?? { cancelled: true }) }
      },
      requestPermission: async (request) => {
        permissions.push(request)
        return { requestId: request.requestId, decision: 'deny', ...permit?.(request) }
      },
    },
    setSessionId: id => sessions.push(id),
    ...overrides,
  }
  const run = await opencodeAdapter.run!(context)
  cleanups.push(run.dispose)
  return { context, run, sessions, questions, permissions }
}

async function collect(run: HarnessTransportRun): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = []
  for await (const event of run.events)
    events.push(event)
  return events
}

function textOf(events: HarnessEvent[]): string {
  return events.flatMap(event => event.type === 'text' ? [event.text] : []).join('')
}

function toolsOf(events: HarnessEvent[], phase: HarnessToolEvent['phase']): HarnessToolEvent[] {
  return events.flatMap(event => event.type === 'tool' && event.tool.phase === phase ? [event.tool] : [])
}

function toolResult(gateway: Gateway, id: string): string {
  return gateway.requests.at(-1)!.body.messages.find((message: Json) => message.tool_call_id === id)?.content
}

function running(pattern: string): string[] {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).trim().split('\n')
  }
  catch {
    return []
  }
}

async function until(condition: () => boolean, ms = 5000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    if (condition())
      return true
  }
  return condition()
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor-transport-opencode-')))
  bundled = join(dir, 'bundled')
  if (BIN) {
    mkdirSync(join(bundled, 'opencode', 'bin'), { recursive: true })
    symlinkSync(BIN, join(bundled, 'opencode', 'bin', 'opencode'))
  }
  process.env.CCURSOR_BUNDLED_HARNESSES_DIR = bundled
})

afterAll(async () => {
  cleanups.forEach(cleanup => cleanup())
  if (savedBundled === undefined)
    delete process.env.CCURSOR_BUNDLED_HARNESSES_DIR
  else
    process.env.CCURSOR_BUNDLED_HARNESSES_DIR = savedBundled
  // opencode may still be closing its database.
  await sleep(300)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe.skipIf(!BIN)('opencode transport', { concurrent: true, timeout: 25_000 }, () => {
  it('streams thinking, text and tools, and brings the workspace guidance to the model', async () => {
    const box = sandbox()
    write(join(box.workspace, 'a.txt'), 'one\ntwo\n')
    write(join(box.workspace, 'AGENTS.md'), 'AGENTS_MARK')
    write(join(box.workspace, '.opencode/skills/demo/SKILL.md'), '---\nname: demo\ndescription: SKILL_MARK\n---\nSKILL_BODY')
    // What a workspace below the user's home would pick up from there.
    write(join(box.user, '.claude/skills/leak/SKILL.md'), '---\nname: leak\ndescription: LEAK_SKILL\n---\nx')
    write(join(box.user, '.opencode/opencode.json'), JSON.stringify({ agents: { leak: { description: 'LEAK_AGENT', mode: 'subagent' } } }))
    write(join(box.user, 'AGENTS.md'), 'LEAK_AGENTS')
    const gateway = await startGateway([
      {
        thinking: ['hm', 'm'],
        text: ['Hel', 'lo'],
        tools: [
          { id: 'call_1', name: 'shell', input: { command: 'echo hi; exit 3' } },
          { id: 'call_2', name: 'edit', input: { path: 'a.txt', oldString: 'one', newString: 'ONE' } },
          { id: 'call_3', name: 'skill', input: { id: 'demo' } },
        ],
      },
      { text: ['done'] },
    ])
    const { run, context, sessions } = await start(box, gateway, { instructions: 'RULES_MARK' })
    const events = await collect(run)

    expect(events.slice(0, 5)).toEqual([
      { type: 'thinking', text: 'hm' },
      { type: 'thinking', text: 'm' },
      { type: 'thinking_done' },
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
    ])
    expect(events.at(-1)).toEqual({ type: 'text', text: '\n\ndone' })
    expect(toolsOf(events, 'start').map(tool => [tool.id, tool.name, tool.input])).toEqual([
      ['call_1', 'shell', { command: 'echo hi; exit 3' }],
      ['call_2', 'edit', { path: 'a.txt', oldString: 'one', newString: 'ONE' }],
      ['call_3', 'skill', { id: 'demo' }],
    ])
    const done = Object.fromEntries(toolsOf(events, 'done').map(tool => [tool.id, tool]))
    expect(done.call_1).toMatchObject({ name: 'shell', isError: true, exitCode: 3, output: expect.stringContaining('hi') })
    expect(done.call_2).toMatchObject({ isError: false, diff: expect.stringContaining('-one\n+ONE') })
    expect(done.call_3).toMatchObject({ isError: false, output: expect.stringContaining('SKILL_BODY') })
    expect(readFileSync(join(box.workspace, 'a.txt'), 'utf8')).toBe('ONE\ntwo\n')

    // Two model calls for two steps: none for a title.
    expect(gateway.requests.map(request => [request.path, request.auth])).toEqual(
      Array.from({ length: 2 }, () => [`/harness-gateway/${TOKEN}/openai/v1/chat/completions`, `Bearer ${TOKEN}`]),
    )
    const [system, user] = gateway.requests[0].body.messages
    expect(user).toEqual({ role: 'user', content: 'PROMPT_MARK' })
    for (const mark of ['RULES_MARK', 'AGENTS_MARK', 'SKILL_MARK'])
      expect(JSON.stringify(system)).toContain(mark)
    expect(JSON.stringify(gateway.requests)).not.toContain('LEAK_')

    expect(sessions).toEqual([expect.stringMatching(/^ses_/)])
    expect(run.usage()).toEqual({ inputTokens: 24, outputTokens: 10, cacheReadTokens: 16, cacheWriteTokens: 0, promptTokens: 40 })
    expect(readdirSync(join(context.root, 'config'))).toEqual([])
  })

  it('delivers events while the model is still answering', async () => {
    const gateway = await startGateway([{ thinking: ['a'], text: ['b'], hang: true }])
    let cancelled = false
    const { run } = await start(sandbox(), gateway, { isCancelled: () => cancelled })
    const events: HarnessEvent[] = []
    for await (const event of run.events) {
      events.push(event)
      cancelled ||= event.type === 'text'
    }
    expect(events).toEqual([{ type: 'thinking', text: 'a' }, { type: 'thinking_done' }, { type: 'text', text: 'b' }])
    expect(gateway.requests).toHaveLength(1)
  })

  it('resumes a session, with its history and the current instructions', async () => {
    const box = sandbox()
    const first = await startGateway([{ text: ['FIRST_ANSWER'] }])
    const { run, sessions } = await start(box, first, { instructions: 'OLD_RULES', prompt: 'FIRST_PROMPT' })
    await collect(run)

    const second = await startGateway([{ text: ['second'] }])
    const resumed = await start(box, second, { instructions: 'NEW_RULES', prompt: 'SECOND_PROMPT', resumeId: sessions[0] })
    expect(textOf(await collect(resumed.run))).toBe('second')
    expect(resumed.sessions).toEqual(sessions)
    const messages = JSON.stringify(second.requests[0].body.messages)
    for (const mark of ['FIRST_PROMPT', 'FIRST_ANSWER', 'SECOND_PROMPT', 'NEW_RULES'])
      expect(messages).toContain(mark)
    expect(second.requests).toHaveLength(1)
  })

  it('splits instructions that exceed opencode\'s entry limit', async () => {
    const gateway = await startGateway([{ text: ['ok'] }])
    const { run } = await start(sandbox(), gateway, { instructions: `HEAD_MARK${'é\n'.repeat(140_000)}TAIL_MARK` })
    expect(textOf(await collect(run))).toBe('ok')
    const system = JSON.stringify(gateway.requests[0].body.messages[0])
    expect(system).toContain('HEAD_MARK')
    expect(system).toContain('TAIL_MARK')
  })

  it('attaches images', async () => {
    const box = sandbox()
    const image = join(box.workspace, 'shot 1.png')
    writeFileSync(image, Buffer.from(PNG, 'base64'))
    const gateway = await startGateway([{ text: ['ok'] }])
    await collect((await start(box, gateway, { imagePaths: [image] })).run)
    expect(gateway.requests[0].body.messages[1].content).toContainEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } })
  })

  const QUESTIONS = {
    questions: [
      { question: 'Which one?', header: 'Pick', options: [{ label: 'A', description: 'first' }, { label: 'B', description: 'second' }] },
      { question: 'Which ones?', header: 'Many', multiple: true, options: [{ label: 'X', description: 'x' }, { label: 'Y', description: 'y' }] },
      { question: 'Name?', header: 'Name', options: [{ label: 'Default', description: 'd' }] },
    ],
  }

  it('asks the user opencode\'s questions and returns the answers', async () => {
    const gateway = await startGateway([{ tools: [{ id: 'call_q', name: 'question', input: QUESTIONS }] }, { text: ['thanks'] }])
    const { run, questions } = await start(sandbox(), gateway, {
      ask: ({ questions: [one, many, name] }) => ({ answers: { [one.id]: 'B', [many.id]: ['X', 'Y'], [name.id]: 'typed' } }),
    })
    const events = await collect(run)
    expect(questions).toEqual([expect.objectContaining({
      toolCallId: 'call_q',
      toolName: 'question',
      questions: [
        expect.objectContaining({ question: 'Which one?', header: 'Pick', multiple: false, allowCustom: true, options: [{ label: 'A', description: 'first' }, { label: 'B', description: 'second' }] }),
        expect.objectContaining({ question: 'Which ones?', multiple: true }),
        expect.objectContaining({ question: 'Name?' }),
      ],
    })])
    expect(toolResult(gateway, 'call_q')).toContain('"Which one?"="B", "Which ones?"="X, Y", "Name?"="typed"')
    expect(events).toEqual([{ type: 'text', text: 'thanks' }])
  })

  it('goes on when the user skips a question', async () => {
    const gateway = await startGateway([{ tools: [{ id: 'call_q', name: 'question', input: QUESTIONS }] }, { text: ['assumed'] }])
    const { run } = await start(sandbox(), gateway, { ask: () => ({ cancelled: true }) })
    expect(textOf(await collect(run))).toBe('assumed')
    expect(toolResult(gateway, 'call_q')).toContain('The user skipped this question')
  })

  const READ_ENV: ModelStep = { tools: [{ id: 'call_r', name: 'read', input: { path: '.env' } }] }

  it('asks for permission, and remembers "always"', async () => {
    const box = sandbox()
    write(join(box.workspace, '.env'), 'KEY=SECRET_MARK')
    const gateway = await startGateway([READ_ENV, { text: ['read'] }])
    const allowed = await start(box, gateway, { permit: () => ({ decision: 'allow', remember: true }) })
    const events = await collect(allowed.run)
    expect(allowed.permissions).toEqual([expect.objectContaining({ toolName: 'read', input: { path: '.env' }, reason: 'read: .env' })])
    expect(toolsOf(events, 'done')).toMatchObject([{ id: 'call_r', isError: false, output: expect.stringContaining('SECRET_MARK') }])

    const again = await start(box, await startGateway([READ_ENV, { text: ['read'] }]))
    expect(toolsOf(await collect(again.run), 'done')).toMatchObject([{ isError: false }])
    expect(again.permissions).toEqual([])
  })

  it('goes on without the tool when permission is denied', async () => {
    const box = sandbox()
    write(join(box.workspace, '.env'), 'KEY=SECRET_MARK')
    const gateway = await startGateway([READ_ENV, { text: ['fine'] }])
    const { run } = await start(box, gateway, { permit: () => ({ decision: 'deny' }) })
    const events = await collect(run)
    expect(toolsOf(events, 'done')).toMatchObject([{ id: 'call_r', isError: true, output: expect.stringContaining('denied') }])
    expect(textOf(events)).toBe('fine')
    expect(JSON.stringify(gateway.requests)).not.toContain('SECRET_MARK')
  })

  it('waits for background subagents and commands, and shows the subagent\'s answer', async () => {
    const userText = (body: Json): string => JSON.stringify(body.messages.filter((message: Json) => message.role === 'user').at(-1))
    const gateway = await startGateway((body, index) => {
      if (index === 0) {
        return { tools: [
          { id: 'call_s', name: 'subagent', input: { agent: 'general', description: 'look', prompt: 'CHILD_PROMPT' } },
          { id: 'call_b', name: 'shell', input: { command: 'sleep 1; echo LATE', background: true } },
        ] }
      }
      if (userText(body).includes('CHILD_PROMPT')) {
        return body.messages.at(-1).role === 'tool'
          ? { text: ['CHILD_ANSWER'] }
          : { tools: [{ id: 'call_c', name: 'shell', input: { command: 'sleep 0.5' } }] }
      }
      return userText(body).includes('LATE') ? { text: ['all done'] } : { text: ['working'] }
    })
    const events = await collect((await start(sandbox(), gateway)).run)
    expect(textOf(events)).toMatch(/^working[\s\S]*all done$/)
    expect(toolsOf(events, 'start').map(tool => tool.id)).toEqual(['call_s', 'call_b'])
    expect(toolsOf(events, 'done').find(tool => tool.id === 'call_s')).toMatchObject({ output: 'CHILD_ANSWER', isError: false })
  })

  it('keeps calls apart when the provider reuses call ids', async () => {
    const step = (command: string): ModelStep => ({ tools: [{ id: 'call_0', name: 'shell', input: { command } }] })
    const events = await collect((await start(sandbox(), await startGateway([step('echo 1'), step('echo 2'), { text: ['ok'] }]))).run)
    const done = toolsOf(events, 'done')
    expect(done.map(tool => tool.input)).toEqual([{ command: 'echo 1' }, { command: 'echo 2' }])
    expect(new Set(done.map(tool => tool.id)).size).toBe(2)
  })

  it('kills opencode and its commands on cancellation, and stays resumable', async () => {
    const box = sandbox()
    const gateway = await startGateway([{ tools: [{ id: 'call_1', name: 'shell', input: { command: 'sleep 47.11' } }] }])
    let cancelled = false
    const { run, context, sessions } = await start(box, gateway, { isCancelled: () => cancelled })
    const finished = collect(run)
    expect(await until(() => running('^sleep 47.11').length > 0, 10_000)).toBe(true)
    const cancelledAt = Date.now()
    cancelled = true
    const events = await finished
    expect(Date.now() - cancelledAt).toBeLessThan(2000)
    expect(toolsOf(events, 'done')).toMatchObject([{ id: 'call_1', isError: true }])
    expect(await until(() => running('^sleep 47.11').length === 0)).toBe(true)
    expect(existsSync(join(context.root, 'config', `opencode-${context.runId}.json`))).toBe(false)

    const next = await startGateway([{ text: ['back'] }])
    expect(textOf(await collect((await start(box, next, { resumeId: sessions[0] })).run))).toBe('back')
    expect(next.requests).toHaveLength(1)
  })

  it('ends when cancelled while a question is open', async () => {
    const gateway = await startGateway([{ tools: [{ id: 'call_q', name: 'question', input: QUESTIONS }] }])
    let cancelled = false
    const { run } = await start(sandbox(), gateway, {
      isCancelled: () => cancelled,
      interaction: {
        askQuestion: () => {
          cancelled = true
          return new Promise(() => {})
        },
        requestPermission: () => new Promise(() => {}),
      },
    })
    expect(await collect(run)).toEqual([])
    expect(gateway.requests).toHaveLength(1)
  })

  it('reports opencode dying in the middle of a turn', async () => {
    // The command's parent is opencode itself, or a shell of its own below it.
    const gateway = await startGateway([{ tools: [{ id: 'call_1', name: 'shell', input: { command: 'sleep 49.33; true' } }] }])
    const { run } = await start(sandbox(), gateway)
    const events: HarnessEvent[] = []
    const finished = (async () => {
      for await (const event of run.events)
        events.push(event)
    })()
    const failure = expect(finished).rejects.toThrow('opencode')
    expect(await until(() => running('^sleep 49.33').length > 0, 10_000)).toBe(true)
    const command = (pid: string, field: string): string => execFileSync('ps', ['-o', `${field}=`, '-p', pid], { encoding: 'utf8' }).trim()
    let [pid] = running('^sleep 49.33')
    while (!command(pid, 'command').includes('serve --stdio'))
      pid = command(pid, 'ppid')
    process.kill(Number(pid), 'SIGKILL')
    await failure
    expect(toolsOf(events, 'done')).toMatchObject([{ id: 'call_1', isError: true }])
    running('^sleep 49.33').forEach(left => process.kill(Number(left), 'SIGKILL'))
  })

  it('shows calls opencode rejects as failed', async () => {
    const gateway = await startGateway([
      { tools: [{ id: 'call_1', name: 'nope', input: {} }, { id: 'call_2', name: 'read', input: { wrong: 1 } }] },
      { text: ['ok'] },
    ])
    const events = await collect((await start(sandbox(), gateway)).run)
    expect(toolsOf(events, 'done').map(tool => [tool.id, tool.name, tool.isError])).toEqual(expect.arrayContaining([['call_1', 'nope', true], ['call_2', 'read', true]]))
    expect(toolsOf(events, 'start')).toHaveLength(2)
    expect(textOf(events)).toBe('ok')
  })

  it('can be disposed at any time, repeatedly', async () => {
    const gateway = await startGateway([{ tools: [{ id: 'call_1', name: 'shell', input: { command: 'sleep 48.22' } }] }])
    const unused = await start(sandbox(), gateway)
    unused.run.dispose()
    expect(await collect(unused.run)).toEqual([])

    const { run } = await start(sandbox(), gateway)
    const finished = collect(run)
    expect(await until(() => running('^sleep 48.22').length > 0, 10_000)).toBe(true)
    run.dispose()
    run.dispose()
    expect(toolsOf(await finished, 'done')).toMatchObject([{ id: 'call_1', isError: true }])
    expect(await until(() => running('^sleep 48.22').length === 0)).toBe(true)
  })

  it('reports a model error once, without the token', async () => {
    const gateway = await startGateway([{ status: 400 }])
    await expect(collect((await start(sandbox(), gateway)).run)).rejects.toThrow(/^model failure for <token>$/)
    expect(gateway.requests).toHaveLength(1)
  })

  it('gives up after a few attempts when the model keeps failing', async () => {
    const gateway = await startGateway(() => ({ status: 500 }))
    await expect(collect((await start(sandbox(), gateway)).run)).rejects.toThrow('model failure')
    expect(gateway.requests).toHaveLength(3)
  })

  it('reports a session that no longer exists', async () => {
    const gateway = await startGateway([])
    const { run } = await start(sandbox(), gateway, { resumeId: 'ses_missing' })
    await expect(collect(run)).rejects.toThrow('Session not found: ses_missing')
    expect(gateway.requests).toHaveLength(0)
  })

  it('starts several chats at once in a new runtime directory', async () => {
    const box = sandbox()
    const answers = await Promise.all(['one', 'two', 'three'].map(async (answer) => {
      const gateway = await startGateway([{ text: [answer] }])
      return textOf(await collect((await start(box, gateway)).run))
    }))
    expect(answers).toEqual(['one', 'two', 'three'])
  })
})
