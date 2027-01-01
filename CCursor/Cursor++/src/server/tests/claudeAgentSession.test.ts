import type { LLMMessage, LLMStreamEvent, LLMStreamRequest } from '../handlers/llm/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGatewayInstructions, buildSystemPrompt, ClaudeAgentProvider, claudeResultError, resetClaudeAgentSessionsForTests, stopClaudeAgentSession } from '../handlers/llm/claude-agent'

/** One fake Claude Code process: `prompts` is what it was sent, `emit` is what it prints. */
interface FakeQuery {
  options: any
  prompts: any[]
  closed: boolean
  emit: (...messages: any[]) => void
}

const fake = vi.hoisted(() => ({ queries: [] as any[] }))

vi.mock('../cloud/claudeAgent', async importOriginal => ({
  ...await importOriginal<typeof import('../cloud/claudeAgent')>(),
  findClaudeExecutable: () => '/fake/claude',
}))

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt, options }: { prompt: AsyncIterable<any>, options: any }) => {
    const backlog: any[] = []
    let wake = (): void => {}
    const state: FakeQuery = {
      options,
      prompts: [],
      closed: false,
      emit: (...messages) => {
        backlog.push(...messages)
        wake()
      },
    }
    fake.queries.push(state)
    void (async () => {
      for await (const message of prompt)
        state.prompts.push(message.message.content)
    })()
    return {
      initializationResult: async () => ({}),
      close: () => {
        state.closed = true
        wake()
      },
      async* [Symbol.asyncIterator]() {
        while (!state.closed) {
          if (backlog.length > 0) {
            yield backlog.shift()
          }
          else {
            await new Promise<void>((resolve) => {
              wake = resolve
            })
          }
        }
      },
    }
  },
}))

const queries = fake.queries as FakeQuery[]
const KEY = 'harness-gateway:run'
const TOOLS = [{ name: 'write', description: 'Write', inputSchema: { type: 'object' } }]
const USER: LLMMessage = { role: 'user', content: 'go' }

function textReply(text: string): any[] {
  return [
    { type: 'assistant', parent_tool_use_id: null, uuid: text, message: { id: text, content: [{ type: 'text', text }] } },
    { type: 'result', subtype: 'success', usage: {} },
  ]
}
function toolReply(id: string): any[] {
  return [
    { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: `m-${id}` } } },
    { type: 'assistant', parent_tool_use_id: null, message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'mcp__cursor__write', input: {} }] } },
    { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_stop' } },
  ]
}
function toolHistory(id: string): LLMMessage[] {
  return [
    USER,
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'write', input: {} }] },
    { role: 'tool', toolCallId: id, toolName: 'write', content: 'ok' },
  ]
}

const provider = new ClaudeAgentProvider({} as any)

function start(request: Partial<LLMStreamRequest> = {}): AsyncGenerator<LLMStreamEvent> {
  return provider.stream({ model: 'opus', messages: [USER], conversationId: KEY, origin: 'gateway', ...request })
}

async function collect(stream: AsyncIterable<LLMStreamEvent>): Promise<LLMStreamEvent[]> {
  const events: LLMStreamEvent[] = []
  for await (const event of stream)
    events.push(event)
  return events
}

const textOf = (events: LLMStreamEvent[]): string => events.flatMap(e => e.type === 'text_delta' ? [e.text] : []).join('')
function started(count: number): Promise<void> {
  return vi.waitFor(() => {
    expect(queries).toHaveLength(count)
    expect(queries[count - 1].prompts.length).toBeGreaterThan(0)
  })
}

beforeEach(() => {
  queries.length = 0
})

afterEach(() => {
  resetClaudeAgentSessionsForTests()
})

describe('claude-agent system prompt', () => {
  const messages: LLMMessage[] = [{ role: 'system', content: 'You are running in Codex.' }, USER]

  it('keeps gateway system prompt to the first-party preset', () => {
    const prompt = buildSystemPrompt({ messages, origin: 'gateway' }) as { append?: string }
    expect(prompt).toMatchObject({ type: 'preset', preset: 'claude_code' })
    expect(prompt.append).toBeUndefined()
  })

  it('delivers gateway harness instructions in user content', async () => {
    expect(buildGatewayInstructions(messages)).toContain('You are running in Codex.')
    expect(buildGatewayInstructions(messages)).toContain('<harness_system_instructions>')
    expect(buildGatewayInstructions(messages)).toContain('external agent harness')
    expect(buildGatewayInstructions(messages)).not.toMatch(/Claude Code|Cursor\+\+/)
    const stream = start({ messages })
    const next = stream.next()
    await started(1)
    const blocks = queries[0].prompts[0]
    expect(JSON.stringify(blocks)).toContain('You are running in Codex.')
    expect(JSON.stringify(blocks)).toContain('external agent harness')
    queries[0].emit(...textReply('ok'))
    await next
    await collect(stream)
  })

  it('attributes other requests to Cursor++', () => {
    const { append } = buildSystemPrompt({ messages }) as { append: string }
    expect(append).toContain('running inside Cursor++')
    expect(append).not.toContain('Claude Code')
  })
})

describe('claude-agent result errors', () => {
  it('keeps the HTTP status of an API failure', () => {
    const error = claudeResultError('API Error: 400 Third-party apps now draw from your extra usage, not your plan limits.')
    expect(error).toMatchObject({ status: 400 })
    expect(error.message).toContain('draw from your extra usage')
  })

  it('leaves other failures alone', () => {
    expect(claudeResultError('API Error: 529 Overloaded')).toMatchObject({ status: 529, message: 'API Error: 529 Overloaded' })
    const plain = claudeResultError('Please run /login')
    expect(plain.message).toBe('Run `claude auth login` in a terminal')
    expect(plain).not.toHaveProperty('status')
  })
})

describe('claude-agent gateway sessions', () => {
  it('continues the same session with tool results', async () => {
    const first = collect(start({ tools: TOOLS }))
    await started(1)
    queries[0].emit(...toolReply('t1'))
    expect((await first).at(-1)).toMatchObject({ type: 'done', stopReason: 'tool_use' })

    const second = collect(start({ tools: TOOLS, messages: toolHistory('t1') }))
    queries[0].emit(...textReply('finished'))
    expect(textOf(await second)).toBe('finished')
    expect(queries).toHaveLength(1)
    expect(queries[0].closed).toBe(false)
  })

  it('answers unrelated requests in their own session while the main one is busy or waiting', async () => {
    const main = collect(start({ tools: TOOLS }))
    await started(1)
    const title = collect(start({ messages: [{ role: 'user', content: 'title?' }] }))
    await started(2)
    queries[1].emit(...textReply('a title'))
    expect(textOf(await title)).toBe('a title')
    expect(queries.map(q => q.closed)).toEqual([false, true])

    queries[0].emit(...toolReply('t1'))
    await main
    const agent = collect(start({ tools: TOOLS, messages: [{ role: 'user', content: 'sub-agent' }] }))
    await started(3)
    queries[2].emit(...textReply('sub'))
    expect(textOf(await agent)).toBe('sub')

    const resumed = collect(start({ tools: TOOLS, messages: toolHistory('t1') }))
    queries[0].emit(...textReply('main done'))
    expect(textOf(await resumed)).toBe('main done')
    expect(queries).toHaveLength(3)
  })

  it('stops every session of a run, and only that run', async () => {
    const main = collect(start({ tools: TOOLS })).catch((error: Error) => error)
    await started(1)
    const side = collect(start()).catch((error: Error) => error)
    await started(2)
    void collect(start({ conversationId: 'harness-gateway:other' })).catch(() => {})
    await started(3)
    stopClaudeAgentSession(KEY)
    expect(await main).toBeInstanceOf(Error)
    expect(await side).toBeInstanceOf(Error)
    expect(queries.map(q => q.closed)).toEqual([true, true, false])
    expect(() => stopClaudeAgentSession(KEY)).not.toThrow()
  })

  it('stops the session when the client leaves mid-turn', async () => {
    const stream = start()
    const next = stream.next()
    await started(1)
    queries[0].emit({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } } })
    await next
    await stream.return(undefined)
    expect(queries[0].closed).toBe(true)
  })
})
