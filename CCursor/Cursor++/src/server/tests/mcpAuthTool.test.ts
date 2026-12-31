import type { AgentServerMessage } from '../gen/agent_v1_pb'
import type { LLMMessage, LLMToolResultBlock } from '../handlers/llm/types'
import { expect, it } from 'vitest'
import { createEphemeralSession, pushSessionMessage } from '../handlers/agent/session'
import { runToolCall } from '../handlers/agent/toolRuntime'
import { resolveToolCall } from '../handlers/agent/tools'
import { anthropicStateStrategy } from '../handlers/llm/stateStrategy'

function createTestRoundContext() {
  const pendingToolResults: LLMToolResultBlock[] = []
  return {
    pendingToolResults,
    createToolResult: anthropicStateStrategy.createToolResult.bind(anthropicStateStrategy),
    recordToolResult(messages: LLMMessage[], result: LLMToolResultBlock) {
      anthropicStateStrategy.addToolResult(messages, pendingToolResults, result)
    },
  }
}

function interactionQueryId(frame: AgentServerMessage): { id: number, queryCase: string, args: Record<string, unknown> } | null {
  if (frame.message.case !== 'interactionQuery')
    return null
  const value = frame.message.value as unknown as { id: number, query: { case: string, value: { args?: Record<string, unknown> } } }
  return { id: value.id, queryCase: value.query.case, args: value.query.value.args ?? {} }
}

function completedTool(frame: AgentServerMessage): { case: string, resultCase?: string, value?: Record<string, unknown> } | null {
  if (frame.message.case !== 'interactionUpdate')
    return null
  const update = frame.message.value as unknown as { message: { case: string, value: { toolCall?: { tool: { case: string, value: Record<string, unknown> } } } } }
  if (update.message.case !== 'toolCallCompleted')
    return null
  const tool = update.message.value.toolCall?.tool
  if (!tool || tool.case !== 'mcpAuthToolCall')
    return null
  const result = tool.value.result as { result?: { case?: string, value?: Record<string, unknown> } } | undefined
  return { case: tool.case, resultCase: result?.result?.case, value: result?.result?.value }
}

it('routes CallDynamicTool mcp_auth to the MCP auth tool type', () => {
  const resolved = resolveToolCall('CallDynamicTool', {
    namespace: 'user-example-mcp',
    toolName: 'mcp_auth',
    arguments: {},
  })
  expect(resolved.cursorToolType).toBe('mcpAuthToolCall')
  expect(resolved.sanitizedInput.serverIdentifier).toBe('user-example-mcp')
})

it('asks the client for MCP auth and returns the approved server identifier', async () => {
  const session = createEphemeralSession('mcp-auth-approved')
  const messages: LLMMessage[] = []
  const roundContext = createTestRoundContext()
  const iterator = runToolCall({
    toolCall: {
      callId: 'call-mcp-auth',
      name: 'CallDynamicTool',
      input: { namespace: 'user-example-mcp', toolName: 'mcp_auth', arguments: {} },
    },
    availableMcpTools: [],
    conversationId: 'conv-mcp-auth',
    currentModelId: 'claude-sonnet-4',
    round: 0,
    session,
    roundContext,
    messages,
    allocateExecMessageId: () => 10,
    allocateInteractionId: () => 77,
    supportsMcpAuth: true,
  })

  const started = await iterator.next()
  expect(started.done).toBe(false)
  if (started.done)
    throw new Error('unexpected done')
  expect(started.value.message.case).toBe('interactionUpdate')

  const query = await iterator.next()
  expect(query.done).toBe(false)
  if (query.done)
    throw new Error('unexpected done')
  const parsedQuery = interactionQueryId(query.value)
  expect(parsedQuery).not.toBeNull()
  expect(parsedQuery?.id).toBe(77)
  expect(parsedQuery?.queryCase).toBe('mcpAuthRequestQuery')
  expect(parsedQuery?.args).toMatchObject({ serverIdentifier: 'user-example-mcp', toolCallId: 'call-mcp-auth' })

  pushSessionMessage(session, {
    interactionResponse: {
      id: 77,
      mcpAuthRequestResponse: { approved: {} },
    },
  })
  const done = await iterator.next()
  expect(done.done).toBe(false)
  if (done.done)
    throw new Error('unexpected done')
  const completed = completedTool(done.value)
  expect(completed).not.toBeNull()
  expect(completed?.case).toBe('mcpAuthToolCall')
  expect(completed?.resultCase).toBe('success')
  expect(completed?.value).toMatchObject({ serverIdentifier: 'user-example-mcp' })
  expect(roundContext.pendingToolResults.length).toBe(1)
})

it('returns a rejected result when the client skips or times out MCP auth', async () => {
  const session = createEphemeralSession('mcp-auth-rejected')
  const messages: LLMMessage[] = []
  const roundContext = createTestRoundContext()
  const iterator = runToolCall({
    toolCall: {
      callId: 'call-mcp-auth-reject',
      name: 'CallDynamicTool',
      input: { namespace: 'user-example-mcp', toolName: 'mcp_auth', arguments: {} },
    },
    availableMcpTools: [],
    conversationId: 'conv-mcp-auth-reject',
    currentModelId: 'claude-sonnet-4',
    round: 0,
    session,
    roundContext,
    messages,
    allocateExecMessageId: () => 11,
    allocateInteractionId: () => 78,
    supportsMcpAuth: true,
  })

  await iterator.next()
  await iterator.next()
  pushSessionMessage(session, {
    interactionResponse: {
      id: 78,
      mcpAuthRequestResponse: { rejected: { reason: 'MCP authentication timed out' } },
    },
  })
  const done = await iterator.next()
  if (done.done)
    throw new Error('unexpected done')
  const completed = completedTool(done.value)
  expect(completed?.resultCase).toBe('rejected')
  expect(completed?.value).toMatchObject({ reason: 'MCP authentication timed out' })
})

it('does not hang when no interactive session is available', async () => {
  const messages: LLMMessage[] = []
  const roundContext = createTestRoundContext()
  const iterator = runToolCall({
    toolCall: {
      callId: 'call-mcp-auth-nosession',
      name: 'CallDynamicTool',
      input: { namespace: 'user-example-mcp', toolName: 'mcp_auth', arguments: {} },
    },
    availableMcpTools: [],
    conversationId: 'conv-mcp-auth-nosession',
    currentModelId: 'claude-sonnet-4',
    round: 0,
    session: null,
    roundContext,
    messages,
    allocateExecMessageId: () => 12,
    allocateInteractionId: () => 79,
    supportsMcpAuth: true,
  })

  await iterator.next()
  const done = await iterator.next()
  if (done.done)
    throw new Error('unexpected done')
  const completed = completedTool(done.value)
  expect(completed?.resultCase).toBe('error')
  expect(completed?.value).toMatchObject({ error: 'missing MCP auth response' })
})
