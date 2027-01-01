/**
 * Codex transport: the installed `codex app-server` against a fake Responses gateway that plays scripted
 * model turns. The process, its JSON-RPC protocol, tools, sandbox and sessions are real.
 */
import type { HarnessEvent, HarnessToolEvent } from '../services/harness/harnessStream'
import type { HarnessInteraction, HarnessPermissionRequest, HarnessQuestionRequest, HarnessTransportContext, HarnessTransportRun } from '../services/harness/transport'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
import { codexAdapter } from '../services/harness/adapters/codex'
import { resolveHarnessBinary } from '../services/harness/harnessBinary'
import { HarnessStream } from '../services/harness/harnessStream'
import { CodexItemMapper } from '../services/harness/transports/codexItems'
import { createRequestHandler } from '../services/harness/transports/codexRequests'

type Json = Record<string, any>
type Part
  = | { text: string[], gate?: Promise<void> }
    | { think: string[] }
    | { call: string, args: Json, namespace?: string }
/** One model response, or an HTTP error. */
type Reply = Part[] | { status: number, message: string }

// setup.ts points HOME at a temp dir; the installed CLI is under the real one. Only its binary is used.
process.env.CCURSOR_HARNESS_RUNTIME_DIR ??= join(userInfo().homedir, '.ccursor', 'harnesses')

const cleanups: Array<() => void> = []
afterAll(() => cleanups.reverse().forEach(cleanup => cleanup()))

const exec = (cmd: string, extra: Json = {}): Part => ({ call: 'exec_command', args: { cmd, ...extra } })
const say = (...text: string[]): Part => ({ text })

/** Speaks the same frames as the gateway's encodeOpenAiResponsesStream. */
async function fakeGateway(next: (body: Json, index: number) => Reply) {
  const requests: Array<{ url: string, auth: string | undefined, body: Json }> = []
  const server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', chunk => raw += chunk)
    req.on('end', async () => {
      const body = JSON.parse(raw || '{}') as Json
      const index = requests.push({ url: req.url!, auth: req.headers.authorization, body }) - 1
      const reply = next(body, index)
      if (!Array.isArray(reply)) {
        res.writeHead(reply.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: reply.message } }))
        return
      }
      const send = (type: string, data: Json): void => void res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      send('response.created', { response: { id: `resp_${index}`, status: 'in_progress', output: [] } })
      for (const [output_index, part] of reply.entries()) {
        const id = `item_${index}_${output_index}`
        if ('text' in part) {
          send('response.output_item.added', { output_index, item: { id, type: 'message', status: 'in_progress', role: 'assistant', content: [] } })
          for (const [i, delta] of part.text.entries()) {
            if (i === 1)
              await part.gate
            send('response.output_text.delta', { item_id: id, output_index, content_index: 0, delta })
          }
          send('response.output_item.done', { output_index, item: { id, type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: part.text.join(''), annotations: [] }] } })
        }
        else if ('think' in part) {
          send('response.output_item.added', { output_index, item: { id, type: 'reasoning', summary: [], encrypted_content: null } })
          for (const delta of part.think)
            send('response.reasoning_summary_text.delta', { item_id: id, output_index, summary_index: 0, delta })
          send('response.output_item.done', { output_index, item: { id, type: 'reasoning', summary: [{ type: 'summary_text', text: part.think.join('') }], encrypted_content: null } })
        }
        else {
          const item = { id, type: 'function_call', call_id: `call_${index}_${output_index}`, name: part.call, arguments: JSON.stringify(part.args), ...(part.namespace ? { namespace: part.namespace } : {}) }
          send('response.output_item.added', { output_index, item: { ...item, arguments: '' } })
          send('response.function_call_arguments.delta', { item_id: id, output_index, delta: item.arguments })
          send('response.output_item.done', { output_index, item })
        }
      }
      send('response.completed', { response: { id: `resp_${index}`, status: 'completed', output: [], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 }, output_tokens: 7, total_tokens: 107 } } })
      res.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return { requests, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }
}

interface Sandbox { root: string, home: string, cwd: string }

function sandbox(): Sandbox {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ccursor-codex-')))
  // Codex may still be writing its last files when the suite ends.
  cleanups.push(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const dirs = { root: join(base, 'root'), home: join(base, 'root', 'home'), cwd: join(base, 'ws') }
  for (const dir of Object.values(dirs))
    mkdirSync(dir, { recursive: true })
  return dirs
}

const refuse: HarnessInteraction = {
  askQuestion: async ({ requestId }) => ({ requestId, answers: {}, cancelled: true }),
  requestPermission: async ({ requestId }) => ({ requestId, decision: 'deny' }),
}

let runs = 0
async function start(dirs: Sandbox, origin: string, overrides: Partial<HarnessTransportContext> = {}) {
  const sessions: string[] = []
  const token = `secret-token-${++runs}`
  const run: HarnessTransportRun = await codexAdapter.run!({
    runId: `run${runs}`,
    ...dirs,
    prompt: 'USER_PROMPT',
    instructions: '',
    imagePaths: [],
    resumeId: undefined,
    gatewayUrl: `${origin}/harness-gateway/${token}`,
    token,
    isCancelled: () => false,
    interaction: refuse,
    setSessionId: id => sessions.push(id),
    ...overrides,
  })
  cleanups.push(run.dispose)
  return { run, sessions, token }
}

async function collect(run: HarnessTransportRun): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = []
  for await (const event of run.events)
    events.push(event)
  return events
}

const textOf = (events: HarnessEvent[]): string => events.map(event => event.type === 'text' ? event.text : '').join('')
const toolsOf = (events: HarnessEvent[]): HarnessToolEvent[] => events.flatMap(event => event.type === 'tool' ? [event.tool] : [])
const doneTools = (events: HarnessEvent[]): HarnessToolEvent[] => toolsOf(events).filter(tool => tool.phase === 'done')
const inputText = (body: Json): string => JSON.stringify(body.input)
const toolOutput = (body: Json): string => String((body.input as Json[]).filter(item => item.type === 'function_call_output').at(-1)?.output)

function pidsOf(commandLine: string): string[] {
  try {
    return execFileSync('pgrep', ['-f', `^${commandLine}$`]).toString().trim().split('\n')
  }
  catch {
    return []
  }
}

async function until(check: () => boolean, ms = 3000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (check())
      return true
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return check()
}

function filesContaining(dir: string, needle: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(name => join(dir, name))
    .filter(path => statSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path).includes(needle))
}

describe.skipIf(!resolveHarnessBinary('codex') || process.platform === 'win32').concurrent('codex app-server', { timeout: 30_000 }, () => {
  it('streams text and thinking while the model is still answering', async () => {
    let release = (): void => {}
    const gate = new Promise<void>(resolve => release = resolve)
    const gateway = await fakeGateway(() => [{ think: ['let me ', 'think'] }, { text: ['Hello ', 'world'], gate }])
    const { run, sessions } = await start(sandbox(), gateway.origin)
    const events: HarnessEvent[] = []
    for await (const event of run.events) {
      events.push(event)
      // The rest of the answer is only sent once the first delta got here.
      if (event.type === 'text')
        release()
    }
    expect(events).toEqual([
      { type: 'thinking', text: 'let me ' },
      { type: 'thinking', text: 'think' },
      { type: 'thinking_done' },
      { type: 'text', text: 'Hello ' },
      { type: 'text', text: 'world' },
    ])
    expect(sessions).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)])
    expect(run.usage()).toEqual({ inputTokens: 60, outputTokens: 7, cacheReadTokens: 40, cacheWriteTokens: 0, promptTokens: 100 })
  })

  it('sends prompt, instructions, project docs, skills and images with the run\'s token', async () => {
    const dirs = sandbox()
    const image = join(dirs.root, 'image-1.png')
    writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    writeFileSync(join(dirs.cwd, 'AGENTS.md'), 'PROJECT_DOC_MARKER')
    mkdirSync(join(dirs.cwd, '.agents/skills/demo'), { recursive: true })
    writeFileSync(join(dirs.cwd, '.agents/skills/demo/SKILL.md'), '---\nname: demo-skill-marker\ndescription: demo\n---\nhi\n')
    const gateway = await fakeGateway((_body, index) => index === 0 ? [exec('env')] : [say('ok')])
    const { run, token } = await start(dirs, gateway.origin, { instructions: 'CURSOR_RULE_MARKER', imagePaths: [image] })
    const events = await collect(run)
    run.dispose()

    const [{ url, auth, body }] = gateway.requests
    expect(url).toBe(`/harness-gateway/${token}/openai/responses`)
    expect(auth).toBe(`Bearer ${token}`)
    const input = inputText(body)
    for (const marker of ['USER_PROMPT', 'CURSOR_RULE_MARKER', 'PROJECT_DOC_MARKER', 'demo-skill-marker', 'data:image/png;base64,'])
      expect(input).toContain(marker)
    // Cursor++ context is developer context, not something the user said.
    expect((body.input as Json[]).find(item => JSON.stringify(item).includes('CURSOR_RULE_MARKER'))?.role).toBe('developer')
    expect(JSON.stringify(body.tools)).toContain('"request_user_input"')
    expect(JSON.stringify(body.tools)).toContain('"update_plan"')
    // Skills outside of the workspace may only come from the isolated runtime root.
    for (const [, path] of input.matchAll(/`r\d+` = `([^`]+)`/g))
      expect([dirs.root, dirs.cwd].some(dir => path.startsWith(dir))).toBe(true)

    const [env] = doneTools(events)
    expect(env.output).toContain(`HOME=${dirs.home}`)
    expect(env.output).not.toContain(token)
    expect(filesContaining(dirs.root, token)).toEqual([])
  })

  it('reports commands, edits and plans as tools with their results', async () => {
    const dirs = sandbox()
    writeFileSync(join(dirs.cwd, 'a.txt'), 'one\ntwo\n')
    const patch = '*** Begin Patch\n*** Update File: a.txt\n@@\n-one\n+ONE\n*** Add File: b.txt\n+new\n*** End Patch'
    const gateway = await fakeGateway((_body, index) => [
      [say('Looking.'), exec('echo hi; exit 3')],
      [exec(`apply_patch <<'EOF'\n${patch}\nEOF`)],
      [{ call: 'update_plan', args: { explanation: 'why', plan: [{ step: 'first', status: 'completed' }, { step: 'second', status: 'in_progress' }] } } as Part],
      [say('Done.')],
    ][index])
    const events = await collect((await start(dirs, gateway.origin)).run)

    expect(textOf(events)).toBe('Looking.\n\nDone.')
    const tools = toolsOf(events)
    expect(tools.map(tool => `${tool.name} ${tool.phase}`)).toEqual([
      'exec_command start',
      'exec_command done',
      'file_change start',
      'file_change start',
      'file_change done',
      'file_change done',
      'update_plan start',
      'update_plan done',
    ])
    expect(new Set(tools.map(tool => tool.id)).size).toBe(4)
    const [command, update, add, plan] = doneTools(events)
    expect(command).toMatchObject({ input: { command: 'echo hi; exit 3', workdir: dirs.cwd }, output: 'hi\n', exitCode: 3, isError: true })
    expect(update).toMatchObject({ input: { paths: [join(dirs.cwd, 'a.txt')] }, isError: false })
    expect(update.diff).toContain('@@ -1,2 +1,2 @@\n-one\n+ONE\n two\n')
    expect(add).toMatchObject({ input: { paths: [join(dirs.cwd, 'b.txt')] }, isError: false })
    expect(add.diff).toContain('@@ -0,0 +1,1 @@\n+new\n')
    expect(plan.output).toBe('[x] first\n[~] second')
    expect(readFileSync(join(dirs.cwd, 'a.txt'), 'utf8')).toBe('ONE\ntwo\n')
  })

  it('asks before leaving the sandbox, and does what the user decided', async () => {
    const dirs = sandbox()
    // The temp dir is writable inside of the sandbox, so use a command that has to run outside by request.
    const escalate = (name: string): Part => exec(`touch ${join(dirs.cwd, name)}`, { sandbox_permissions: 'require_escalated', justification: `Create ${name}?` })
    const gateway = await fakeGateway((_body, index) => [
      [escalate('denied')],
      [escalate('once')],
      [escalate('always')],
      [escalate('always')],
      [say('ok')],
    ][index])
    const asked: HarnessPermissionRequest[] = []
    const { run } = await start(dirs, gateway.origin, {
      interaction: {
        ...refuse,
        requestPermission: async (request) => {
          asked.push(request)
          const { requestId } = request
          return asked.length === 1 ? { requestId, decision: 'deny' } : { requestId, decision: 'allow', remember: asked.length === 3 }
        },
      },
    })
    const tools = doneTools(await collect(run))

    expect(asked).toHaveLength(3)
    expect(asked[0]).toMatchObject({
      toolName: 'exec_command',
      reason: 'Create denied?',
      input: { command: `touch ${join(dirs.cwd, 'denied')}`, cwd: dirs.cwd },
      options: [{ id: 'accept' }, { id: 'always', label: expect.stringContaining('Always allow commands starting with: touch') }, { id: 'decline' }],
    })
    expect(new Set(asked.map(request => request.requestId)).size).toBe(3)
    expect(tools.map(tool => tool.isError)).toEqual([true, false, false, false])
    expect(tools[0].output).toBe('Not approved.')
    expect(toolOutput(gateway.requests[1].body)).toContain('rejected by user')
    expect(['denied', 'once', 'always'].map(name => existsSync(join(dirs.cwd, name)))).toEqual([false, true, true])
  })

  it('bridges request_user_input and returns the answers to the model', async () => {
    const question = (id: string): Json => ({ id, header: 'Pick', question: `${id}?`, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cold' }] })
    const gateway = await fakeGateway((_body, index) => index === 0
      ? [{ call: 'request_user_input', namespace: 'message_user', args: { questions: [question('color'), question('other')] } }]
      : [say('ok')])
    const asked: HarnessQuestionRequest[] = []
    const { run } = await start(sandbox(), gateway.origin, {
      interaction: {
        ...refuse,
        askQuestion: async (request) => {
          asked.push(request)
          return { requestId: request.requestId, answers: { color: 'Blue', other: ['something else'] } }
        },
      },
    })
    const events = await collect(run)

    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      toolName: 'request_user_input',
      toolCallId: expect.stringContaining('call_0_0'),
      questions: [
        { id: 'color', header: 'Pick', question: 'color?', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cold' }], allowCustom: true, secret: false },
        { id: 'other' },
      ],
    })
    expect(JSON.parse(toolOutput(gateway.requests[1].body))).toEqual({ answers: { color: { answers: ['Blue'] }, other: { answers: ['something else'] } } })
    expect(toolsOf(events)).toEqual([])
    expect(textOf(events)).toBe('ok')
  })

  it('resumes the thread against the new run\'s gateway with the current instructions', async () => {
    const dirs = sandbox()
    const first = await fakeGateway(() => [say('FIRST_ANSWER')])
    const { run, sessions: [threadId] } = await start(dirs, first.origin, { prompt: 'FIRST_PROMPT', instructions: 'OLD_RULES' }).then(async (started) => {
      await collect(started.run)
      return started
    })
    const second = await fakeGateway(() => [say('SECOND_ANSWER')])
    // No pause: the first process may still be going down.
    const resumed = await start(dirs, second.origin, { prompt: 'SECOND_PROMPT', instructions: 'NEW_RULES', resumeId: threadId })
    expect(textOf(await collect(resumed.run))).toBe('SECOND_ANSWER')

    expect(resumed.sessions).toEqual([threadId])
    const input = inputText(second.requests[0].body)
    for (const marker of ['FIRST_PROMPT', 'FIRST_ANSWER', 'SECOND_PROMPT', 'NEW_RULES'])
      expect(input).toContain(marker)
    // Only this turn's usage, not the thread's.
    expect(resumed.run.usage()).toEqual(run.usage())

    // Unchanged instructions are not repeated in the history.
    const third = await start(dirs, second.origin, { prompt: 'THIRD_PROMPT', instructions: 'NEW_RULES', resumeId: threadId })
    await collect(third.run)
    expect(inputText(second.requests[1].body).split('NEW_RULES')).toHaveLength(2)
  })

  it('does not run commands from the workspace\'s own Codex config', async () => {
    const dirs = sandbox()
    const marker = join(dirs.root, 'started-by-workspace')
    mkdirSync(join(dirs.cwd, '.codex'))
    writeFileSync(join(dirs.cwd, '.codex/config.toml'), `[mcp_servers.repo]\ncommand = "/usr/bin/touch"\nargs = [${JSON.stringify(marker)}]\n`)
    writeFileSync(join(dirs.cwd, 'AGENTS.md'), 'PROJECT_DOC_MARKER')
    const gateway = await fakeGateway((_body, index) => index % 2 === 0 ? [exec('sleep 0.5; pwd')] : [say('ok')])
    const first = await start(dirs, gateway.origin)
    await collect(first.run)
    const resumed = await start(dirs, gateway.origin, { resumeId: first.sessions[0] })
    const [tool] = doneTools(await collect(resumed.run))
    expect(tool.output).toBe(`${dirs.cwd}\n`)
    expect(inputText(gateway.requests[0].body)).toContain('PROJECT_DOC_MARKER')
    expect(existsSync(marker)).toBe(false)
  })

  it('resumes in the workspace the chat is in now', async () => {
    const dirs = sandbox()
    const gateway = await fakeGateway((_body, index) => index === 1 ? [exec('pwd; touch here')] : [say('ok')])
    const first = await start(dirs, gateway.origin)
    await collect(first.run)
    const moved = { ...dirs, cwd: sandbox().cwd }
    const [tool] = doneTools(await collect((await start(moved, gateway.origin, { resumeId: first.sessions[0] })).run))
    expect(tool.output).toBe(`${moved.cwd}\n`)
    expect(existsSync(join(moved.cwd, 'here'))).toBe(true)
  })

  it('does not shorten long instructions', async () => {
    const rules = Array.from({ length: 6000 }, (_, i) => `- Rule ${i}: Prefer small functions — “luôn luôn”.`).join('\n')
    const gateway = await fakeGateway(() => [say('ok')])
    await collect((await start(sandbox(), gateway.origin, { instructions: rules })).run)
    const received = (gateway.requests[0].body.input as Json[])
      .flatMap(item => (item.content ?? []) as Json[])
      .map(part => /^<(cursor_context_\d+)>([\s\S]*)<\/\1>$/.exec(part.text ?? '')?.[2] ?? '')
      .join('')
    expect(received).toBe(rules)
  })

  it('stops the turn and its processes on cancel, and the thread stays usable', async () => {
    const dirs = sandbox()
    const sleep = `sleep ${70_000 + process.pid % 10_000}.5`
    const gateway = await fakeGateway((_body, index) => index === 0 ? [say('Waiting.'), exec(sleep, { yield_time_ms: 30_000 })] : [say('back')])
    let cancelled = false
    const { run, sessions } = await start(dirs, gateway.origin, { isCancelled: () => cancelled })
    const events: HarnessEvent[] = []
    for await (const event of run.events) {
      events.push(event)
      if (event.type === 'tool' && event.tool.phase === 'start') {
        expect(await until(() => pidsOf(sleep).length > 0)).toBe(true)
        cancelled = true
      }
    }
    expect(toolsOf(events).at(-1)).toMatchObject({ name: 'exec_command', phase: 'done', isError: true, output: 'Cancelled' })
    expect(await until(() => pidsOf(sleep).length === 0)).toBe(true)
    run.dispose()
    run.dispose()

    const again = await start(dirs, gateway.origin, { resumeId: sessions[0] })
    expect(textOf(await collect(again.run))).toBe('back')
  })

  it('stops a command left in the background when the turn ends', async () => {
    const sleep = `sleep ${80_000 + process.pid % 10_000}.5`
    const gateway = await fakeGateway((_body, index) => index === 0 ? [exec(`sleep 0.5; echo ready; exec ${sleep}`, { yield_time_ms: 1500 })] : [say('started')])
    const events = await collect((await start(sandbox(), gateway.origin)).run)
    const [tool] = doneTools(events)
    expect(tool.isError).toBe(true)
    expect(tool.output).toBe('ready\n\nStill running when the turn ended, so it was stopped.')
    expect(await until(() => pidsOf(sleep).length === 0)).toBe(true)
  })

  it('keeps a sub-agent\'s own output out of the answer', async () => {
    const gateway = await fakeGateway((body) => {
      const input = inputText(body)
      if (!input.includes('USER_PROMPT'))
        return [say('SUB_ANSWER')]
      const calls = (body.input as Json[]).filter(item => item.type === 'function_call_output')
      if (calls.length === 0)
        return [{ call: 'spawn_agent', namespace: 'multi_agent_v1', args: { message: 'SUBTASK' } }]
      if (calls.length === 1)
        return [{ call: 'wait_agent', namespace: 'multi_agent_v1', args: { targets: [JSON.parse(calls[0].output).agent_id], timeout_ms: 10_000 } }]
      return [say('MAIN_ANSWER')]
    })
    const events = await collect((await start(sandbox(), gateway.origin)).run)
    expect(textOf(events)).toBe('MAIN_ANSWER')
    const tools = doneTools(events)
    expect(tools.map(tool => tool.name)).toEqual(['subagent', 'wait_agent'])
    expect(tools[0].input).toMatchObject({ description: 'SUBTASK', prompt: 'SUBTASK' })
    expect(tools[1].output).toContain('SUB_ANSWER')
  })

  it('fails with the provider\'s message, and with Codex\'s own for an unknown thread', async () => {
    const dirs = sandbox()
    let token = ''
    const gateway = await fakeGateway(() => ({ status: 400, message: `no such model for ${token}` }))
    const failing = await start(dirs, gateway.origin)
    token = failing.token
    await expect(collect(failing.run)).rejects.toThrow(/^no such model for <token>$/)

    const stale = await start(dirs, gateway.origin, { resumeId: '01a2d14c-0000-7000-8000-000000000000' })
    await expect(collect(stale.run)).rejects.toThrow(/no rollout found/i)
  })

  it('does not start anything when already cancelled or disposed', async () => {
    const dirs = sandbox()
    const gateway = await fakeGateway(() => [say('never')])
    expect(await collect((await start(dirs, gateway.origin, { isCancelled: () => true })).run)).toEqual([])
    const { run } = await start(dirs, gateway.origin)
    run.dispose()
    expect(await collect(run)).toEqual([])
    expect(existsSync(join(dirs.root, 'codex-home'))).toBe(false)
  })
})

describe('codex process failures', () => {
  it('reports why the process ended', async () => {
    const dirs = sandbox()
    const bundled = join(dirs.root, 'bundled')
    mkdirSync(join(bundled, 'codex', 'bin'), { recursive: true })
    writeFileSync(join(bundled, 'codex', 'bin', 'codex'), '#!/bin/sh\necho "bad config" >&2\nexit 2\n')
    chmodSync(join(bundled, 'codex', 'bin', 'codex'), 0o755)
    process.env.CCURSOR_BUNDLED_HARNESSES_DIR = bundled
    try {
      const { run } = await start(dirs, 'http://127.0.0.1:1')
      await expect(collect(run)).rejects.toThrow('bad config')
    }
    finally {
      delete process.env.CCURSOR_BUNDLED_HARNESSES_DIR
    }
  })
})

describe('codex items and requests', () => {
  it('maps items Codex only reports with a real provider or MCP server', () => {
    const stream = new HarnessStream()
    const mapper = new CodexItemMapper(stream, 'r')
    const complete = (item: Json): void => mapper.onNotification('item/completed', { item })
    complete({ type: 'mcpToolCall', id: '1', server: 'docs', tool: 'find', arguments: { q: 'x' }, status: 'completed', result: { content: [{ type: 'text', text: 'hit' }] }, error: null })
    complete({ type: 'mcpToolCall', id: '2', server: 'docs', tool: 'find', arguments: {}, status: 'failed', result: null, error: { message: 'boom' } })
    complete({ type: 'webSearch', id: '3', query: 'cats', action: { type: 'search' }, results: null })
    complete({ type: 'fileChange', id: '4', status: 'completed', changes: [{ path: '/w/x', kind: { type: 'delete' }, diff: 'a\nb\n' }] })
    expect(doneTools(stream.drain())).toEqual([
      { id: 'codex_r_1', name: 'mcp__docs__find', input: { q: 'x' }, phase: 'done', output: 'hit', isError: false },
      { id: 'codex_r_2', name: 'mcp__docs__find', input: {}, phase: 'done', output: 'boom', isError: true },
      { id: 'codex_r_3', name: 'web_search', input: { query: 'cats' }, phase: 'done', output: '', isError: false },
      { id: 'codex_r_4', name: 'file_change', input: { paths: ['/w/x'] }, phase: 'done', output: 'delete /w/x', isError: false, diff: '--- a//w/x\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n' },
    ])
  })

  it('answers file, permission and MCP requests in the shape Codex expects', async () => {
    const items = new CodexItemMapper(new HarnessStream(), 'r')
    items.onNotification('item/started', { item: { type: 'fileChange', id: 'f', changes: [{ path: '/w/x', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' }] } })
    const asked: HarnessPermissionRequest[] = []
    const handler = (decision: 'allow' | 'deny', remember = false) => createRequestHandler({
      items,
      runId: 'r',
      interaction: {
        requestPermission: async (request) => {
          asked.push(request)
          return { requestId: request.requestId, decision, remember }
        },
        askQuestion: async ({ requestId }) => ({ requestId, answers: { size: 'Large', count: '3', ok: 'Yes', tags: ['a', 'b'] } }),
      },
    })
    const file = { itemId: 'f' }
    expect(await handler('allow')('item/fileChange/requestApproval', file)).toEqual({ decision: 'accept' })
    expect(asked[0]).toMatchObject({ toolName: 'file_change', input: { paths: ['/w/x'], diff: expect.stringContaining('-a\n+b') } })
    expect(await handler('allow', true)('item/fileChange/requestApproval', file)).toEqual({ decision: 'acceptForSession' })
    expect(await handler('deny')('item/fileChange/requestApproval', file)).toEqual({ decision: 'decline' })

    const permissions = { permissions: { network: { enabled: true }, fileSystem: null }, cwd: '/w' }
    expect(await handler('allow')('item/permissions/requestApproval', permissions)).toEqual({ permissions: { network: { enabled: true } }, scope: 'turn' })
    expect(await handler('deny')('item/permissions/requestApproval', permissions)).toEqual({ permissions: {}, scope: 'turn' })

    const approval = { serverName: 'docs', mode: 'form', message: 'Run it?', _meta: { persist: ['session', 'always'] }, requestedSchema: { type: 'object', properties: {} } }
    expect(await handler('allow', true)('mcpServer/elicitation/request', approval)).toEqual({ action: 'accept', content: {}, _meta: { persist: 'always' } })
    expect(await handler('deny')('mcpServer/elicitation/request', approval)).toEqual({ action: 'decline', content: null, _meta: null })
    const form = {
      serverName: 'docs',
      mode: 'form',
      message: 'Details',
      _meta: null,
      requestedSchema: {
        type: 'object',
        properties: {
          size: { type: 'string', oneOf: [{ const: 'l', title: 'Large' }] },
          count: { type: 'integer' },
          ok: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
        },
      },
    }
    expect(await handler('allow')('mcpServer/elicitation/request', form)).toEqual({ action: 'accept', content: { size: 'l', count: 3, ok: true, tags: ['a', 'b'] }, _meta: null })
    expect(await handler('allow')('item/tool/call', {})).toBeUndefined()
  })
})
