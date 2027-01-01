import type { Server } from 'node:http'
import type { HarnessEvent, HarnessToolEvent } from '../services/harness/harnessStream'
import type { HarnessPermissionDecision, HarnessPermissionRequest, HarnessQuestionAnswer, HarnessQuestionRequest, HarnessTransportContext } from '../services/harness/transport'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeCodeAdapter } from '../services/harness/adapters/claudeCode'
import { resolveHarnessBinary } from '../services/harness/harnessBinary'
import { HarnessStream } from '../services/harness/harnessStream'
import { createClaudeParser } from '../services/harness/transports/claudeCodeEvents'
import { isolateFromUserConfig } from '../services/harness/transports/claudeCodeIsolation'

type Json = Record<string, any>

const savedEnv = { ...process.env }
let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor-claude-')))
})

afterEach(() => {
  for (const name of Object.keys(process.env)) {
    if (!(name in savedEnv))
      delete process.env[name]
  }
  Object.assign(process.env, savedEnv)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

const toolsOf = (events: HarnessEvent[]): HarnessToolEvent[] => events.flatMap(event => event.type === 'tool' ? [event.tool] : [])
const textOf = (events: HarnessEvent[]): string => events.map(event => event.type === 'text' ? event.text : '').join('')
const doneOf = (events: HarnessEvent[], id: string): HarnessToolEvent | undefined => toolsOf(events).find(tool => tool.id === id && tool.phase === 'done')

// ── Parser ──

describe('claude code events', () => {
  const streamed = (event: Json): Json => ({ type: 'stream_event', parent_tool_use_id: null, event })
  const toolStart = (id: string, name: string): Json => streamed({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name, input: {} } })
  const inputDelta = (json: string): Json => streamed({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: json } })
  const assistant = (content: Json[], parent: string | null = null): Json => ({ type: 'assistant', parent_tool_use_id: parent, message: { model: 'byok', content } })
  const result = (id: string, content: unknown, details?: Json, parent: string | null = null): Json => ({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] }, tool_use_result: details })

  let stream: HarnessStream
  let feed: (...messages: Json[]) => HarnessEvent[]
  beforeEach(() => {
    stream = new HarnessStream()
    const parse = createClaudeParser(stream)
    feed = (...messages) => {
      messages.forEach(parse)
      return stream.drain()
    }
  })

  it('shows an edit as soon as its path is known, and completes the input later', () => {
    expect(feed(toolStart('t1', 'Write'), inputDelta('{"file_path":"/a/b'))).toEqual([])
    const [start] = toolsOf(feed(inputDelta('.txt","content":"lo')))
    expect(start).toMatchObject({ id: 't1', name: 'Write', phase: 'start', input: { file_path: '/a/b.txt' } })
    expect(feed(assistant([{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/a/b.txt', content: 'long' } }]))).toEqual([])
    expect(toolsOf(feed(result('t1', 'ok', { type: 'create', originalFile: null, structuredPatch: [] })))).toEqual([
      { id: 't1', name: 'Write', phase: 'done', input: { file_path: '/a/b.txt', content: 'long' }, output: 'ok', isError: false, before: '' },
    ])
  })

  it('closes a tool whose reply broke off when the reply is requested again', () => {
    feed(toolStart('t1', 'Write'), inputDelta('{"file_path":"/a"'))
    expect(toolsOf(feed(streamed({ type: 'message_start' })))).toMatchObject([{ id: 't1', phase: 'done', isError: true }])
  })

  it('uses whole messages when nothing was streamed, without repeating what was', () => {
    expect(feed(assistant([{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'one' }]))).toEqual([
      { type: 'thinking', text: 'hm' },
      { type: 'thinking_done' },
      { type: 'text', text: 'one' },
    ])
    expect(textOf(feed(
      streamed({ type: 'content_block_start', content_block: { type: 'text' } }),
      streamed({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'two' } }),
      assistant([{ type: 'text', text: 'two' }]),
      { type: 'result', subtype: 'success', result: 'two' },
    ))).toBe('\n\ntwo')
  })

  it('reports the previous content only when it is known', () => {
    const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }]
    for (const id of ['t1', 't2'])
      feed(assistant([{ type: 'tool_use', id, name: 'Edit', input: {} }]))
    const [known] = toolsOf(feed(result('t1', 'ok', { originalFile: 'a\n', structuredPatch: patch })))
    expect(known).toMatchObject({ before: 'a\n', diff: '@@ -1,1 +1,1 @@\n-a\n+b' })
    const [tooLarge] = toolsOf(feed(result('t2', 'ok', { type: 'update', originalFile: null, structuredPatch: patch })))
    expect(tooLarge).not.toHaveProperty('before')
    expect(tooLarge.diff).toContain('+b')
  })

  it('shows a subagent\'s tools and report but not its text', () => {
    const events = feed(
      assistant([{ type: 'tool_use', id: 'agent', name: 'Agent', input: { prompt: 'p' } }]),
      assistant([{ type: 'text', text: 'inner text' }, { type: 'tool_use', id: 'inner', name: 'Bash', input: { command: 'ls' } }], 'agent'),
      result('inner', 'files', undefined, 'agent'),
      result('agent', 'for the model: report', { status: 'completed', agentId: 'a', content: [{ type: 'text', text: 'report' }] }),
    )
    expect(textOf(events)).toBe('')
    expect(toolsOf(events).map(tool => `${tool.id} ${tool.phase}`)).toEqual(['agent start', 'inner start', 'inner done', 'agent done'])
    expect(doneOf(events, 'agent')!.output).toBe('report')
  })

  it('keeps a background subagent open until it reports', () => {
    const events = feed(assistant([{ type: 'tool_use', id: 'agent', name: 'Agent', input: {} }]), result('agent', 'internal', { status: 'async_launched', agentId: 'a' }))
    expect(toolsOf(events)).toHaveLength(1)
    expect(toolsOf(feed({ type: 'system', subtype: 'task_notification', tool_use_id: 'agent', status: 'completed', summary: 'report' })))
      .toMatchObject([{ id: 'agent', phase: 'done', output: 'report', isError: false }])
  })

  it('emits nothing for question tools', () => {
    expect(feed(toolStart('q', 'AskUserQuestion'), assistant([{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: {} }]), result('q', 'answered'))).toEqual([])
  })
})

// ── Isolation from ~/.claude ──

describe('isolation from the user\'s configuration', () => {
  it('switches off what a workspace would inherit from the home directory', () => {
    const home = join(dir, 'home')
    write(join(home, '.claude/skills/mine/SKILL.md'), 'x')
    write(join(home, '.claude/skills/shared/SKILL.md'), 'x')
    write(join(home, '.claude/commands/git/sync.md'), 'x')
    write(join(home, '.claude/agents/a.md'), '---\nname: "reviewer"\n---\nx')
    write(join(home, 'work/repo/.claude/skills/shared/SKILL.md'), 'x')
    expect(isolateFromUserConfig(join(home, 'work/repo'), home)).toEqual({
      settingSources: ['project', 'local'],
      claudeMdExcludes: [`${home}/.claude/**`],
      skillOverrides: { 'mine': 'off', 'git:sync': 'off' },
      deny: ['Agent(reviewer)'],
    })
    expect(isolateFromUserConfig(home, home).settingSources).toEqual([])
    expect(isolateFromUserConfig(dir, home)).toMatchObject({ claudeMdExcludes: [], skillOverrides: {}, deny: [] })
  })
})

// ── The installed CLI against a fake Anthropic API ──

function installedClaude(): string | null {
  const real = userInfo().homedir
  return resolveHarnessBinary('claude-code')
    ?? [join(real, '.ccursor/harnesses/claude-code/bin/claude'), join(real, '.local/bin/claude')].find(existsSync)
    ?? null
}
const claude = installedClaude()

const TOKEN = 'run-token-0123456789'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Block = { text: string } | { thinking: string } | { tool: string, id: string, input: Json }
type Reply = Block[] | { status: number, message: string }

const tool = (id: string, name: string, input: Json): Block => ({ tool: name, id, input })

describe.skipIf(!claude)('claude code transport', { timeout: 20_000 }, () => {
  let server: Server
  let port: number
  let requests: Array<{ url: string, authorization: string, body: Json }>
  let reply: (body: Json, index: number) => Reply
  let workspace: string
  let sessions: string[]
  let questions: HarnessQuestionRequest[]
  let permissions: HarnessPermissionRequest[]
  let cancelled: boolean
  let answer: (request: HarnessQuestionRequest) => Partial<HarnessQuestionAnswer> | Promise<Partial<HarnessQuestionAnswer>>
  let decide: (request: HarnessPermissionRequest) => Partial<HarnessPermissionDecision>

  /** One reply per request; the last one repeats. */
  const script = (...replies: Reply[]): void => {
    let next = 0
    reply = () => replies[Math.min(next++, replies.length - 1)]
  }

  beforeEach(async () => {
    requests = []
    sessions = []
    questions = []
    permissions = []
    cancelled = false
    answer = () => ({ cancelled: true })
    decide = () => ({ decision: 'allow' })
    workspace = join(dir, 'workspace')
    mkdirSync(workspace)
    process.env.PATH = [dirname(claude!), process.env.PATH].join(delimiter)
    process.env.ANTHROPIC_API_KEY = 'parent-secret'
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'parent-secret'
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', chunk => chunks.push(chunk))
      request.on('end', () => {
        if (!request.url!.includes('/v1/messages?')) {
          response.writeHead(404).end('{}')
          return
        }
        const body = JSON.parse(Buffer.concat(chunks).toString()) as Json
        requests.push({ url: request.url!, authorization: String(request.headers.authorization), body })
        const blocks = reply(body, requests.length - 1)
        if (!Array.isArray(blocks)) {
          response.writeHead(blocks.status, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: blocks.message } }))
          return
        }
        const send = (type: string, data: Json): void => void response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        send('message_start', { message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
        blocks.forEach((block, index) => {
          const delta = (data: Json): void => send('content_block_delta', { index, delta: data })
          if ('text' in block) {
            send('content_block_start', { index, content_block: { type: 'text', text: '' } })
            block.text.split(/(?<= )/).forEach(text => delta({ type: 'text_delta', text }))
          }
          else if ('thinking' in block) {
            send('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } })
            delta({ type: 'thinking_delta', thinking: block.thinking })
            delta({ type: 'signature_delta', signature: 'sig' })
          }
          else {
            send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.tool, input: {} } })
            delta({ type: 'input_json_delta', partial_json: JSON.stringify(block.input) })
          }
          send('content_block_stop', { index })
        })
        send('message_delta', { delta: { stop_reason: 'tool' in blocks.at(-1)! ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })
        send('message_stop', {})
        response.end()
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as { port: number }).port
  })

  afterEach(() => {
    server.closeAllConnections()
    server.close()
  })

  const contextOf = (overrides: Partial<HarnessTransportContext> = {}): HarnessTransportContext => ({
    runId: 'run1',
    root: join(dir, 'root'),
    home: join(dir, 'root/home'),
    cwd: workspace,
    prompt: 'do the thing',
    instructions: '',
    imagePaths: [],
    resumeId: undefined,
    gatewayUrl: `http://127.0.0.1:${port}/harness-gateway/${TOKEN}`,
    token: TOKEN,
    isCancelled: () => cancelled,
    setSessionId: id => void sessions.push(id),
    interaction: {
      askQuestion: async (request) => {
        questions.push(request)
        return { requestId: request.requestId, answers: {}, ...await answer(request) }
      },
      requestPermission: async (request) => {
        permissions.push(request)
        return { requestId: request.requestId, decision: 'deny', ...decide(request) }
      },
    },
    ...overrides,
  })

  async function run(overrides: Partial<HarnessTransportContext> = {}, onEvent?: (event: HarnessEvent) => void): Promise<{ events: HarnessEvent[], usage: Json | undefined }> {
    const started = await claudeCodeAdapter.run!(contextOf(overrides))
    const events: HarnessEvent[] = []
    try {
      for await (const event of started.events) {
        events.push(event)
        onEvent?.(event)
      }
    }
    finally {
      started.dispose()
      started.dispose()
    }
    return { events, usage: started.usage() }
  }

  const sent = (index: number): string => JSON.stringify(requests[index].body)
  const systemOf = (index: number): string => JSON.stringify(requests[index].body.system)

  it('streams a turn with thinking, tools, edits and permissions', async () => {
    const file = join(workspace, 'a.txt')
    script(
      [{ thinking: 'hmm' }, { text: 'Hello there' }, tool('t1', 'Bash', { command: 'echo out; exit 3' })],
      [tool('t2', 'Write', { file_path: file, content: 'one\n' })],
      [tool('t3', 'Edit', { file_path: file, old_string: 'one', new_string: 'two' })],
      [{ text: 'All done.' }],
    )
    const { events, usage } = await run({ instructions: 'CURSOR-RULE: be brief' })

    expect(events.slice(0, 5)).toMatchObject([
      { type: 'thinking', text: 'hmm' },
      { type: 'thinking_done' },
      { type: 'text', text: 'Hello ' },
      { type: 'text', text: 'there' },
      { type: 'tool', tool: { id: 't1', name: 'Bash', phase: 'start', input: { command: 'echo out; exit 3' } } },
    ])
    expect(textOf(events)).toBe('Hello there\n\nAll done.')
    expect(doneOf(events, 't1')).toMatchObject({ output: 'out', exitCode: 3, isError: true })
    expect(doneOf(events, 't2')).toMatchObject({ before: '', isError: false, input: { content: 'one\n' } })
    expect(doneOf(events, 't3')).toMatchObject({ before: 'one\n', isError: false })
    expect(doneOf(events, 't3')!.diff).toContain('-one\n+two')
    expect(readFileSync(file, 'utf8')).toBe('two\n')
    expect(permissions.map(request => request.toolName)).toEqual(['Bash', 'Write', 'Edit'])
    expect(permissions[0]).toMatchObject({ input: { command: 'echo out; exit 3' }, options: [{ id: 'allow' }, { id: 'allow_always' }, { id: 'deny' }] })
    expect(sessions).toHaveLength(1)
    expect(usage).toMatchObject({ inputTokens: 40, outputTokens: 20 })

    expect(requests[0].url).toContain(`/harness-gateway/${TOKEN}/anthropic/v1/messages`)
    expect(requests[0].authorization).toBe(`Bearer ${TOKEN}`)
    expect(systemOf(0)).toContain('CURSOR-RULE: be brief')
    expect(sent(0)).toContain('do the thing')
    expect(sent(0)).not.toContain('parent-secret')
  })

  it('resumes a session with new instructions and remembers what was always allowed', async () => {
    decide = () => ({ decision: 'allow', remember: true })
    script([tool('t1', 'Bash', { command: 'touch one' })], [{ text: 'first' }])
    await run({ instructions: 'RULE-ONE' })
    expect(permissions).toHaveLength(1)

    requests = []
    script([tool('t2', 'Bash', { command: 'touch two' })], [{ text: 'second' }])
    const { events } = await run({ runId: 'run2', resumeId: sessions[0], prompt: 'again', instructions: 'RULE-TWO' })
    expect(textOf(events)).toBe('second')
    expect(existsSync(join(workspace, 'two'))).toBe(true)
    expect(permissions).toHaveLength(1)
    expect(sessions).toHaveLength(1)
    expect(sent(0)).toContain('do the thing')
    expect(systemOf(0)).toContain('RULE-TWO')
    expect(systemOf(0)).not.toContain('RULE-ONE')
    // "Always" must not end up in the user's repository.
    expect(existsSync(join(workspace, '.claude'))).toBe(false)
  })

  it('tells Claude about a denied permission', async () => {
    decide = () => ({ decision: 'deny', message: 'not today' })
    script([tool('t1', 'Bash', { command: 'touch denied' })], [{ text: 'ok' }])
    const { events } = await run()
    expect(doneOf(events, 't1')).toMatchObject({ isError: true, output: 'not today' })
    expect(existsSync(join(workspace, 'denied'))).toBe(false)
    expect(textOf(events)).toBe('ok')
  })

  it('asks the user and returns the answers', async () => {
    const options = [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cold' }]
    const input = { questions: [
      { question: 'Which color?', header: 'Color', multiSelect: false, options },
      { question: 'Which shades?', header: 'Shades', multiSelect: true, options },
    ] }
    script([{ text: 'Let me ask.' }, tool('q1', 'AskUserQuestion', input)], [tool('q2', 'AskUserQuestion', input)], [{ text: 'Thanks.' }])
    answer = request => request.toolCallId === 'q1' ? { answers: { q1: 'Teal', q2: ['Red', 'Blue'] } } : { cancelled: true }
    const { events } = await run()

    expect(questions).toHaveLength(2)
    expect(questions[0]).toMatchObject({
      toolCallId: 'q1',
      toolName: 'AskUserQuestion',
      questions: [
        { id: 'q1', question: 'Which color?', header: 'Color', options, multiple: false, allowCustom: true },
        { id: 'q2', question: 'Which shades?', multiple: true },
      ],
    })
    const toolResult = (index: number): string => JSON.stringify(requests[index].body.messages.at(-1))
    expect(toolResult(1)).toContain('Teal')
    expect(toolResult(1)).toContain('Red, Blue')
    expect(toolResult(2)).toContain('dismissed')
    expect(toolsOf(events)).toEqual([])
    expect(textOf(events)).toBe('Let me ask.\n\nThanks.')
    expect(permissions).toEqual([])
  })

  it('loads the project\'s instructions, skills and memory but not its hooks, key helper or provider', async () => {
    write(join(workspace, 'CLAUDE.md'), 'PROJECT-MEMORY')
    write(join(workspace, '.claude/skills/greet/SKILL.md'), '---\nname: greet\ndescription: GREET-SKILL\n---\nGREET-BODY')
    write(join(workspace, '.claude/settings.json'), JSON.stringify({
      env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', CLAUDE_CODE_USE_BEDROCK: '1' },
      apiKeyHelper: `touch ${join(dir, 'helper-ran')}; echo key`,
      hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `touch ${join(dir, 'hook-ran')}` }] }] },
    }))
    let memory = ''
    reply = (body, index) => {
      if (index === 0) {
        memory = `${/file-based memory at `([^`]+)`/.exec(JSON.stringify(body))?.[1]}note.md`
        return [tool('t1', 'Skill', { skill: 'greet' })]
      }
      return index === 1 ? [tool('t2', 'Write', { file_path: memory, content: 'remember me' })] : [{ text: 'ok' }]
    }
    const { events } = await run()

    expect(sent(0)).toContain('PROJECT-MEMORY')
    expect(sent(0)).toContain('GREET-SKILL')
    expect(sent(1)).toContain('GREET-BODY')
    expect(doneOf(events, 't1')).toMatchObject({ name: 'Skill', input: { skill: 'greet' }, isError: false })
    expect(memory.startsWith(join(dir, 'root/claude-config'))).toBe(true)
    expect(doneOf(events, 't2')).toMatchObject({ name: 'Write', input: { file_path: memory }, isError: false })
    expect(readFileSync(memory, 'utf8')).toBe('remember me')
    expect(permissions).toEqual([])
    expect(readdirSync(dir).filter(name => name.endsWith('-ran'))).toEqual([])
  })

  it('does not pick up ~/.claude when the workspace is inside the home directory', async () => {
    const home = join(dir, 'user')
    process.env.HOME = home
    write(join(home, '.claude/CLAUDE.md'), 'GLOBAL-MEMORY')
    write(join(home, '.claude/rules/r.md'), 'GLOBAL-RULE')
    write(join(home, '.claude/skills/mine/SKILL.md'), '---\nname: other\ndescription: GLOBAL-SKILL\n---\nx')
    write(join(home, '.claude/commands/c.md'), '---\ndescription: GLOBAL-COMMAND\n---\nx')
    write(join(home, '.claude/agents/a.md'), '---\nname: mine\ndescription: GLOBAL-AGENT\n---\nx')
    write(join(home, 'work/CLAUDE.md'), 'PARENT-PROJECT')
    mkdirSync(join(home, 'work/repo'))
    script([{ text: 'ok' }])
    await run({ cwd: join(home, 'work/repo') })
    expect(sent(0)).toContain('PARENT-PROJECT')
    expect(sent(0).match(/GLOBAL-[A-Z]+/g)).toBeNull()

    requests = []
    await run({ cwd: home })
    expect(sent(0).match(/GLOBAL-[A-Z]+/g)).toBeNull()
  })

  it('shows what a subagent does', async () => {
    let inner = 0
    let outer = 0
    reply = body => JSON.stringify(body.messages[0]).includes('SUBTASK')
      ? [[{ text: 'inner text' }, tool('s1', 'Bash', { command: 'touch sub' })], [{ text: 'SUB REPORT' }]][Math.min(inner++, 1)] as Block[]
      : [[tool('t1', 'Agent', { description: 'sub', prompt: 'SUBTASK', subagent_type: 'general-purpose' })], [{ text: 'Done.' }]][Math.min(outer++, 1)] as Block[]
    const { events } = await run()
    expect(toolsOf(events).map(({ id, phase }) => `${id} ${phase}`)).toEqual(['t1 start', 's1 start', 's1 done', 't1 done'])
    expect(permissions.map(request => request.toolName)).toEqual(['Bash'])
    expect(doneOf(events, 't1')!.output).toBe('SUB REPORT')
    expect(textOf(events)).toBe('Done.')
  })

  it('sends attached images to the model', async () => {
    const image = join(dir, 'image-1.png')
    writeFileSync(image, Buffer.from(PNG, 'base64'))
    script([{ text: 'ok' }])
    await run({ imagePaths: [image] })
    expect(requests[0].body.messages.flatMap((message: Json) => Array.isArray(message.content) ? message.content : []).filter((block: Json) => block.type === 'image')).toHaveLength(1)
  })

  const processes = (needle: string): string[] => execFileSync('ps', ['-axo', 'pid,command'], { encoding: 'utf8' }).split('\n').filter(line => line.includes(needle) && !line.includes('ps -axo'))

  it('stops the CLI and what it started when cancelled', async () => {
    const marker = `9${process.pid}.25`
    script([tool('t1', 'Bash', { command: `sleep ${marker}` })], [{ text: 'never' }])
    const running = run()
    await vi.waitFor(() => expect(processes(`sleep ${marker}`).length).toBeGreaterThan(0), { timeout: 8000, interval: 50 })
    cancelled = true
    const { events } = await running
    expect(doneOf(events, 't1')).toMatchObject({ isError: true, output: 'Cancelled' })
    await vi.waitFor(() => expect(processes(`sleep ${marker}`)).toEqual([]), { timeout: 4000, interval: 50 })
  })

  it('can be cancelled while a question is open', async () => {
    script([tool('q1', 'AskUserQuestion', { questions: [{ question: 'Sure?', header: 'Sure', multiSelect: false, options: [{ label: 'Yes', description: 'y' }, { label: 'No', description: 'n' }] }] })])
    answer = () => {
      cancelled = true
      return new Promise(() => {})
    }
    expect((await run()).events).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('gives up on a turn that stops making progress, but not on a user who takes their time', async () => {
    process.env.HARNESS_RUN_TIMEOUT_MS = '1000'
    script([tool('t1', 'Bash', { command: 'sleep 30' })])
    await expect(run()).rejects.toThrow('Claude Code timed out.')

    script([tool('q1', 'AskUserQuestion', { questions: [{ question: 'Sure?', header: 'Sure', multiSelect: false, options: [{ label: 'Yes', description: 'y' }, { label: 'No', description: 'n' }] }] })], [{ text: 'ok' }])
    answer = () => new Promise(resolve => setTimeout(resolve, 1500, { answers: { q1: 'Yes' } }))
    expect(textOf((await run()).events)).toBe('ok')
  })

  it('explains failures without revealing the token', async () => {
    script({ status: 400, message: `model exploded for ${TOKEN}` })
    const error = await run().then(() => null, (error: unknown) => error as Error)
    expect(error?.message).toContain('model exploded for <token>')
    expect(error?.message).not.toContain(TOKEN)

    script([{ text: 'never' }])
    await expect(run({ resumeId: '5b0c7c0e-6a86-4f0e-9c5b-0f2f6f1f2a11' })).rejects.toThrow('No conversation found with session ID')
  })
})

it('says so when Claude Code is not installed', async () => {
  process.env.PATH = dir
  process.env.CCURSOR_HARNESS_RUNTIME_DIR = dir
  process.env.HOME = dir
  if (resolveHarnessBinary('claude-code'))
    return
  await expect(claudeCodeAdapter.run!({} as HarnessTransportContext)).rejects.toThrow('Claude Code was not found')
})
