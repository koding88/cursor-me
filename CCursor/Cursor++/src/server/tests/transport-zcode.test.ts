/**
 * The ZCode transport against the installed `zcode` CLI and a local Chat Completions gateway whose
 * answers are scripted. Skipped where the CLI is not installed.
 */
import type { HarnessEvent, HarnessToolEvent } from '../services/harness/harnessStream'
import type { HarnessPermissionDecision, HarnessPermissionRequest, HarnessQuestionAnswer, HarnessQuestionRequest, HarnessTransportContext } from '../services/harness/transport'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
import { zcodeAdapter } from '../services/harness/adapters/zcode'
import { resolveHarnessBinary } from '../services/harness/harnessBinary'

type Json = Record<string, any>

interface Reply {
  thinking?: string[]
  text?: string[]
  tool?: { name: string, args: Json }
  /** Respond with this HTTP status instead. */
  status?: number
  /** Never answer. */
  hang?: boolean
}

/** The test setup replaces HOME, and with it the place where the CLI is looked up. */
const realHome = userInfo().homedir
process.env.CCURSOR_BUNDLED_HARNESSES_DIR ??= join(realHome, '.ccursor', 'harnesses')
const suite = process.platform === 'win32' || !resolveHarnessBinary('zcode') ? describe.skip : describe.concurrent

const roots: string[] = []
const cleanups: Array<() => void> = []
afterAll(() => {
  cleanups.forEach(cleanup => cleanup())
  roots.forEach(root => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
})

async function startGateway(script: Reply[]) {
  const requests: Array<{ url: string, auth: string, body: Json, text: string }> = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => raw += chunk)
    req.on('end', () => {
      const body = JSON.parse(raw) as Json
      requests.push({ url: req.url!, auth: req.headers.authorization ?? '', body, text: raw })
      const id = `call_${requests.length}`
      const reply = script.shift() ?? { text: ['done'] }
      if (reply.hang)
        return
      if (reply.status) {
        res.writeHead(reply.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: `upstream boom for ${req.headers.authorization}` } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (delta: Json, finish: string | null = null): void => {
        res.write(`data: ${JSON.stringify({
          id: 'chunk',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'byok',
          choices: [{ index: 0, delta, finish_reason: finish }],
          ...(finish ? { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 40 } } } : {}),
        })}\n\n`)
      }
      for (const delta of reply.thinking ?? [])
        send({ reasoning_content: delta })
      for (const delta of reply.text ?? [])
        send({ content: delta })
      if (reply.tool) {
        send({ tool_calls: [{ index: 0, id, type: 'function', function: { name: reply.tool.name, arguments: '' } }] })
        send({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(reply.tool.args) } }] })
      }
      send({}, reply.tool ? 'tool_calls' : 'stop')
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return { requests, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/harness-gateway/secret` }
}

function workspace() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'zcode-transport-')))
  roots.push(root)
  const cwd = join(root, 'ws')
  const home = join(root, 'home')
  mkdirSync(cwd)
  mkdirSync(home)
  return { root, cwd, home }
}

let runs = 0

interface Options extends Partial<HarnessTransportContext> {
  script: Reply[]
  dirs?: ReturnType<typeof workspace>
  ask?: (request: HarnessQuestionRequest) => Partial<HarnessQuestionAnswer>
  permit?: (request: HarnessPermissionRequest) => Partial<HarnessPermissionDecision> | Promise<Partial<HarnessPermissionDecision>>
  onEvent?: (event: HarnessEvent) => void
}

async function start({ script, dirs = workspace(), ask, permit, onEvent, ...overrides }: Options) {
  const gateway = await startGateway(script)
  const questions: HarnessQuestionRequest[] = []
  const permissions: HarnessPermissionRequest[] = []
  const sessions: string[] = []
  const events: HarnessEvent[] = []
  const runId = `run${++runs}`
  const run = await zcodeAdapter.run!({
    runId,
    ...dirs,
    prompt: 'hi there',
    instructions: '',
    imagePaths: [],
    resumeId: undefined,
    gatewayUrl: gateway.url,
    token: `token-${runId}-abcdef`,
    isCancelled: () => false,
    setSessionId: id => sessions.push(id),
    interaction: {
      askQuestion: async (request) => {
        questions.push(request)
        return { requestId: request.requestId, answers: {}, ...ask?.(request) }
      },
      requestPermission: async (request) => {
        permissions.push(request)
        return { requestId: request.requestId, decision: 'allow', ...await permit?.(request) }
      },
    },
    ...overrides,
  })
  cleanups.push(() => run.dispose())
  const finished = (async () => {
    for await (const event of run.events) {
      events.push(event)
      onEvent?.(event)
    }
  })()
  return { ...dirs, runId, run, gateway, questions, permissions, sessions, events, finished }
}

async function complete(options: Options) {
  const run = await start(options)
  await run.finished
  return run
}

const textOf = (events: HarnessEvent[]): string => events.map(event => event.type === 'text' ? event.text : '').join('')
const toolsOf = (events: HarnessEvent[]): HarnessToolEvent[] => events.flatMap(event => event.type === 'tool' ? [event.tool] : [])
const doneTool = (events: HarnessEvent[], name: string): HarnessToolEvent | undefined => toolsOf(events).find(tool => tool.name === name && tool.phase === 'done')
const lastResult = (body: Json): string => body.messages.filter((message: Json) => message.role === 'tool').at(-1).content

function processesWith(marker: string): string[] {
  return execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter(line => line.includes(marker))
}

async function until(condition: () => boolean, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!condition() && Date.now() < end)
    await new Promise(resolve => setTimeout(resolve, 50))
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
}

suite('zcode transport', { timeout: 30_000 }, () => {
  it('streams thinking, text and tool cards in order, and resumes the session', async () => {
    const dirs = workspace()
    writeFileSync(join(dirs.cwd, 'old.txt'), 'line one\nline two\n')
    const first = await complete({
      dirs,
      instructions: 'RULE-MARKER: be brief',
      script: [
        { thinking: ['let me ', 'look'], text: ['Reading.'], tool: { name: 'Read', args: { file_path: 'old.txt' } } },
        { tool: { name: 'Edit', args: { file_path: 'old.txt', old_string: 'line two', new_string: 'line 2' } } },
        { tool: { name: 'Bash', args: { command: 'echo out; exit 3', description: 'fail' } } },
        { text: ['All ', 'done', '.'] },
      ],
    })

    expect(first.events.slice(0, 4)).toEqual([
      { type: 'thinking', text: 'let me ' },
      { type: 'thinking', text: 'look' },
      { type: 'thinking_done' },
      { type: 'text', text: 'Reading.' },
    ])
    expect(textOf(first.events)).toBe('Reading.\n\nAll done.')
    expect(first.events.filter(event => event.type === 'text').length).toBeGreaterThan(2)
    expect(toolsOf(first.events).map(tool => `${tool.name} ${tool.phase}`)).toEqual(['Read start', 'Read done', 'Edit start', 'Edit done', 'Bash start', 'Bash done'])
    expect(doneTool(first.events, 'Read')).toMatchObject({ input: { file_path: 'old.txt' }, output: expect.stringContaining('line two'), isError: false })
    expect(doneTool(first.events, 'Edit')).toMatchObject({
      diff: '--- old.txt\n+++ old.txt\n@@ -1,2 +1,2 @@\n line one\n-line two\n+line 2',
      before: 'line one\nline two\n',
      isError: false,
    })
    expect(doneTool(first.events, 'Bash')).toMatchObject({ input: { command: 'echo out; exit 3' }, output: expect.stringContaining('out'), exitCode: 3, isError: true })
    expect(first.run.usage()).toEqual({ inputTokens: 240, outputTokens: 40, cacheReadTokens: 160, cacheWriteTokens: 0, promptTokens: 400 })

    const [request] = first.gateway.requests
    expect(request.url).toBe('/harness-gateway/secret/openai/v1/chat/completions')
    expect(request.auth).toBe(`Bearer token-${first.runId}-abcdef`)
    expect(request.body.messages.at(-1).content).toBe('<cursor_context>\nRULE-MARKER: be brief\n</cursor_context>\n\nhi there')

    expect(first.sessions).toEqual([expect.stringMatching(/^sess_/)])
    const second = await complete({ dirs, resumeId: first.sessions[0], prompt: 'and again', script: [{ text: ['again'] }] })
    expect(second.sessions).toEqual(first.sessions)
    expect(textOf(second.events)).toBe('again')
    expect(second.gateway.requests[0].text).toContain('RULE-MARKER')
    expect(second.gateway.requests[0].body.messages.at(-1).content).toBe('and again')

    expect(readdirSync(join(dirs.home, '.zcode', 'v2')).filter(name => name.startsWith('provider_config'))).toEqual([])
    await until(() => processesWith(dirs.cwd).length === 0, 5000)
    expect(filesUnder(dirs.root).filter(path => readFileSync(path).includes(`token-${first.runId}`))).toEqual([])
  })

  it('loads project instructions, skills and memory from the workspace and the isolated home only', async () => {
    const dirs = workspace()
    writeFileSync(join(dirs.cwd, 'AGENTS.md'), 'AGENTS-MARKER')
    mkdirSync(join(dirs.cwd, '.agents', 'skills', 'greet'), { recursive: true })
    writeFileSync(join(dirs.cwd, '.agents', 'skills', 'greet', 'SKILL.md'), '---\nname: greet\ndescription: SKILL-LISTED\n---\nSKILL-BODY')
    const { events, gateway } = await complete({
      dirs,
      script: [{ tool: { name: 'Skill', args: { skill: 'greet' } } }, { text: ['ok'] }],
    })
    const [{ text, body }] = gateway.requests
    expect(text).toContain('AGENTS-MARKER')
    expect(text).toContain('SKILL-LISTED')
    expect(text).toContain(join(dirs.home, '.zcode', 'cli', 'memories'))
    expect(text).not.toContain(join(realHome, '.zcode'))
    expect(body.tools.map((tool: Json) => tool.function.name)).not.toContain('CronCreate')
    expect(doneTool(events, 'Skill')).toMatchObject({ input: { skill: 'greet' }, output: expect.stringContaining('SKILL-BODY'), isError: false })
  })

  it('shows memory writes and recalls them in a later session', async () => {
    const dirs = workspace()
    const first = await complete({ dirs, script: [] })
    const memoryDir = /file-based memory at `([^`]+)`/.exec(first.gateway.requests[0].body.messages[0].content)![1]
    const index = join(memoryDir, 'MEMORY.md')
    const second = await complete({ dirs, script: [{ tool: { name: 'Write', args: { file_path: index, content: '- MEMORY-MARKER' } } }] })
    expect(doneTool(second.events, 'Write')).toMatchObject({ input: { file_path: index }, isError: false })
    const third = await complete({ dirs, script: [] })
    expect(third.gateway.requests[0].text).toContain('MEMORY-MARKER')
  })

  it('asks for permission, and remembers, allows or denies as decided', async () => {
    const touch = (name: string): Reply => ({ tool: { name: 'Bash', args: { command: `touch ${name}`, description: 'touch' } } })
    const order: string[] = []
    const { cwd, events, permissions, gateway } = await complete({
      script: [touch('once'), touch('always'), touch('always'), touch('never'), { text: ['ok'] }],
      onEvent: event => event.type === 'tool' && order.push(`${event.tool.phase} ${event.tool.input?.command}`),
      permit: ({ input }) => {
        order.push(`ask ${input?.command}`)
        return input?.command === 'touch never' ? { decision: 'deny', message: 'use git instead' } : { remember: input?.command === 'touch always' }
      },
    })
    expect(order).toEqual([
      ...['once', 'always'].flatMap(name => [`start touch ${name}`, `ask touch ${name}`, `done touch ${name}`]),
      'start touch always',
      'done touch always',
      'start touch never',
      'ask touch never',
      'done touch never',
    ])
    expect(permissions[0]).toEqual({
      requestId: expect.any(String),
      toolName: 'Bash',
      input: { command: 'touch once', description: 'touch' },
      reason: expect.any(String),
      options: [
        { id: 'allow_once', label: 'Allow once' },
        { id: 'allow_project', label: 'Always allow in this project' },
        { id: 'deny', label: 'Deny' },
      ],
    })
    expect(['once', 'always', 'never'].map(name => existsSync(join(cwd, name)))).toEqual([true, true, false])
    expect(toolsOf(events).at(-1)).toMatchObject({ phase: 'done', isError: true })
    expect(lastResult(gateway.requests[4].body)).toContain('use git instead')
  })

  it('asks once however long the answer takes, also for a subagent', async () => {
    const { cwd, events, permissions } = await complete({
      script: [
        { tool: { name: 'Agent', args: { description: 'sub', prompt: 'do it', subagent_type: 'general-purpose' } } },
        { tool: { name: 'Bash', args: { command: 'touch sub.txt', description: 'touch' } } },
        { text: ['sub report'] },
        { text: ['ok'] },
      ],
      // ZCode repeats an open request every second.
      permit: () => new Promise(resolve => setTimeout(resolve, 1500, {})),
    })
    expect(permissions).toHaveLength(1)
    expect(existsSync(join(cwd, 'sub.txt'))).toBe(true)
    expect(toolsOf(events).map(tool => `${tool.name} ${tool.phase}`)).toEqual(['Agent start', 'Agent done'])
    expect(doneTool(events, 'Agent')!.output).toContain('sub report')
    expect(textOf(events)).toBe('ok')
  })

  it('puts the model\'s questions to the user without a tool card', async () => {
    const ask = (...questions: Json[]): Reply => ({ tool: { name: 'AskUserQuestion', args: { questions } } })
    const question = (text: string, multiSelect = false): Json => ({
      question: text,
      header: 'Pick',
      multiSelect,
      options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta', description: 'second' }],
    })
    const { events, questions, gateway } = await complete({
      script: [ask(question('Which one?'), question('Which ones?', true), question('What else?')), ask(question('Really?')), { text: ['ok'] }],
      ask: ({ questions }) => questions.length > 1 ? { answers: { q1: 'Beta', q2: ['Alpha', 'Beta'], q3: 'my own' } } : { cancelled: true },
    })
    expect(questions).toHaveLength(2)
    expect(questions[0]).toEqual({
      requestId: expect.any(String),
      toolCallId: 'call_1',
      toolName: 'AskUserQuestion',
      questions: [
        { id: 'q1', question: 'Which one?', header: 'Pick', options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta', description: 'second' }], multiple: false, allowCustom: true },
        expect.objectContaining({ id: 'q2', multiple: true }),
        expect.objectContaining({ id: 'q3' }),
      ],
    })
    const answered = lastResult(gateway.requests[1].body)
    expect(answered).toContain('"Which one?"="Beta"')
    expect(answered).toContain('"Which ones?"="Alpha, Beta"')
    expect(answered).toContain('"What else?"="my own"')
    expect(lastResult(gateway.requests[2].body)).toContain('declined')
    expect(toolsOf(events)).toEqual([])
  })

  it('has the user review a plan: feedback first, then approval', async () => {
    const exit = (plan: string): Reply => ({ tool: { name: 'ExitPlanMode', args: { plan } } })
    const replies = ['add tests', 'Approve']
    const { questions, gateway, cwd } = await complete({
      script: [
        { tool: { name: 'EnterPlanMode', args: {} } },
        exit('# Plan A'),
        exit('# Plan B'),
        { tool: { name: 'Bash', args: { command: 'touch built', description: 'build' } } },
        { text: ['ok'] },
      ],
      ask: () => ({ answers: { q1: replies.shift()! } }),
    })
    expect(questions.map(request => request.toolName)).toEqual(['ExitPlanMode', 'ExitPlanMode'])
    expect(questions[0].questions[0]).toMatchObject({ question: expect.stringContaining('# Plan A'), options: [{ label: 'Approve' }, { label: 'Keep planning' }] })
    expect(gateway.requests[2].text).toContain('add tests')
    expect(existsSync(join(cwd, 'built'))).toBe(true)
  })

  it('attaches images', async () => {
    const dirs = workspace()
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const path = join(dirs.root, 'image-1.png')
    writeFileSync(path, Buffer.from(png, 'base64'))
    const { gateway } = await complete({ dirs, imagePaths: [path], script: [] })
    expect(JSON.stringify(gateway.requests[0].body.messages.at(-1))).toContain('data:image/png;base64,')
  })

  it('waits for background work and reports the turn that follows it', async () => {
    const { events } = await complete({
      script: [
        { tool: { name: 'Bash', args: { command: 'sleep 1; echo finished', description: 'job', run_in_background: true } } },
        { text: ['Started.'] },
        { text: ['It finished.'] },
      ],
    })
    expect(textOf(events)).toBe('Started.\n\nIt finished.')
  })

  it('keeps runs that share a home apart', async () => {
    const dirs = workspace()
    const both = await Promise.all(['one', 'two'].map(name => complete({ dirs, prompt: name, script: [{ text: [name] }] })))
    expect(both.map(run => textOf(run.events))).toEqual(['one', 'two'])
    expect(both.map(run => run.gateway.requests.length)).toEqual([1, 1])
    expect(both[0].sessions[0]).not.toBe(both[1].sessions[0])
  })

  it('stops everything on cancel and can still resume', async () => {
    const dirs = workspace()
    // ZCode refuses a plain `sleep`.
    const command = `tail -f ${join(dirs.cwd, 'log')}`
    writeFileSync(join(dirs.cwd, 'log'), '')
    let cancelled = false
    const { events, finished, sessions, run } = await start({
      dirs,
      isCancelled: () => cancelled,
      script: [{ tool: { name: 'Bash', args: { command, description: 'wait' } } }],
    })
    await until(() => processesWith(command).length > 0, 10_000)
    expect(processesWith(command)).not.toEqual([])
    cancelled = true
    await finished
    run.dispose()
    expect(toolsOf(events).at(-1)).toMatchObject({ phase: 'done', output: 'Cancelled', isError: true })
    await until(() => processesWith(dirs.cwd).length === 0, 5000)
    expect(processesWith(dirs.cwd)).toEqual([])

    const next = await complete({ dirs, resumeId: sessions[0], prompt: 'go on', script: [{ text: ['resumed'] }] })
    expect(textOf(next.events)).toBe('resumed')
  })

  it('ends when disposed while the model is silent', async () => {
    const { gateway, finished, run, events } = await start({ script: [{ hang: true }] })
    await until(() => gateway.requests.length > 0, 10_000)
    run.dispose()
    run.dispose()
    await finished
    expect(events).toEqual([])
  })

  it('reports failures without the token', async () => {
    const failed = await start({ script: [{ status: 400 }] })
    await expect(failed.finished).rejects.toThrow('Provider rejected the model request. upstream boom for Bearer <token>')
    const stale = await start({ resumeId: 'sess_00000000-0000-0000-0000-000000000000', script: [] })
    await expect(stale.finished).rejects.toThrow('session not found')
  })
})
