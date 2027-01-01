/**
 * Agent turns run by an external harness (Claude Code, opencode, Codex, DeepSeek Harness, ZCode).
 *
 * The CLI owns the agent loop and its tools; it calls the user's BYOK model through the local harness
 * gateway. This file turns what the CLI reports into the same frames, blobs and checkpoint that
 * conversationRuntime produces, so Cursor renders and stores the turn like any other.
 */
import type { AgentServerMessage } from '../../gen/agent_v1_pb'
import type { GatewayRunConfig } from '../../services/harness/gateway'
import type { HarnessRun } from '../../services/harness/harnessRunner'
import type { InteractionUpdate } from '../../services/harness/harnessInteraction'
import type { HarnessToolEvent } from '../../services/harness/harnessStream'
import type { ToolCard } from '../../services/harness/toolCards'
import type { LLMContentBlock, LLMMessage, LLMStreamEvent, LLMUsage } from '../llm/types'
import type { ParsedRunRequest } from './protocol'
import type { AgentSession } from './session'
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { getHarnessMode } from '../../config/routesStore'
import { clearDraftCheckpoint } from '../../database/checkpoints'
import { SimulatedMsgReason } from '../../gen/agent_v1_pb'
import { logger } from '../../logger'
import { getGatewayUsage, registerGatewayRun, unregisterGatewayRun } from '../../services/harness/gateway'
import { isExternalHarnessMode } from '../../services/harness/harnessBinary'
import { buildHarnessInstructions } from '../../services/harness/harnessInstructions'
import { HarnessInteractionBridge, withInteractions } from '../../services/harness/harnessInteraction'
import { harnessName, startHarnessRun } from '../../services/harness/harnessRunner'
import { getHarnessSession } from '../../services/harness/harnessSessions'
import { getLocalServerBaseUrl } from '../../services/harness/localServerUrl'
import { buildToolCard } from '../../services/harness/toolCards'
import { makeProviderError } from '../errors'
import { resolveProviderRuntime } from '../llm'
import { cacheBlob } from './blobStore'
import { emitFinalCheckpoint } from './checkpointManager'
import { estimateMessagesTokens } from './compactionStrategy'
import { sendAndCacheBlob } from './historyManager'
import { buildMessages, workspaceUris } from './protocol'
import { isSessionCancelled } from './session'
import { heartbeat, interactionQuery, kvMessage, toolCallCompleted, toolCallStarted, translateStream, userMessageAppended } from './stream'
import { ActiveTurnTracker, createCurrentTurnUserMessageBlob } from './turnTracker'
import { addUsage, emptyUsageTotals, estimateContextTokens } from './usage'
import { isAgentRunAbortedError } from './wait'

export { isExternalHarnessMode }

function isDirectory(path: string | undefined): path is string {
  try {
    return !!path && statSync(path).isDirectory()
  }
  catch {
    return false
  }
}

function resolveCwd(parsed: ParsedRunRequest): string {
  return [parsed.env.workspacePaths?.[0], parsed.env.projectFolder].find(isDirectory) ?? homedir()
}

/** What to send the harness, or null when there is nothing to ask it. */
function resolvePrompt(parsed: ParsedRunRequest, hasStoredSession: boolean): string | null {
  if (parsed.userText.trim())
    return parsed.userText
  if (parsed.isExecutePlan)
    return parsed.executePlanContent || 'Continue.'
  if (parsed.selectedImages.length > 0)
    return 'See the attached image.'
  return hasStoredSession ? 'Continue from where you left off.' : null
}

function gatewayConfig(parsed: ParsedRunRequest): GatewayRunConfig {
  return {
    modelId: parsed.modelId,
    conversationId: parsed.conversationId,
    thinking: parsed.clientThinking,
    thinkingLevel: parsed.clientThinkingLevel as GatewayRunConfig['thinkingLevel'],
    thinkingBudgetTokens: parsed.clientThinkingBudget,
  }
}

function turnUsage(token: string, run: HarnessRun): LLMUsage {
  const { total } = getGatewayUsage(token)
  const promptTokens = total.inputTokens + total.cacheReadTokens + total.cacheWriteTokens
  if (promptTokens + total.outputTokens === 0)
    return run.usage() ?? { inputTokens: 0, outputTokens: 0 }
  return {
    inputTokens: total.inputTokens,
    outputTokens: total.outputTokens,
    cacheReadTokens: total.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens,
    promptTokens,
  }
}

/**
 * A model served by the claude-agent provider keeps a CLI process per conversation, keyed by this run's
 * token. No later turn can reuse it, so it has to go with the run.
 */
async function stopInnerAgentSession(token: string): Promise<void> {
  try {
    const provider = await import('../llm/claude-agent') as { stopClaudeAgentSession?: (key: string) => unknown }
    await provider.stopClaudeAgentSession?.(`harness-gateway:${token}`)
  }
  catch (error) {
    logger.warn({ error: (error as Error).name }, '[HARNESS] could not stop the inner agent session')
  }
}

export async function* handleExternalHarnessRun(
  parsed: ParsedRunRequest,
  session: AgentSession | null,
): AsyncIterable<AgentServerMessage> {
  const mode = getHarnessMode()
  if (!isExternalHarnessMode(mode))
    throw new Error(`Harness mode "${mode}" is not an external harness`)
  const isCancelled = (): boolean => session !== null && isSessionCancelled(session)
  if (isCancelled())
    return

  const { conversationId } = parsed
  const route = resolveProviderRuntime(parsed.modelId)
  const contextTokenLimit = parsed.contextTokenLimit ?? route.contextTokenLimit
  const cwd = resolveCwd(parsed)
  const hasStoredSession = getHarnessSession(mode, conversationId) !== undefined
  const prompt = resolvePrompt(parsed, hasStoredSession)

  const blobIds: string[] = []
  let turnBlobIds = [...parsed.historyTurnBlobIds]
  let blobCounter = 0
  let activeTurn: ActiveTurnTracker | null = null
  const sendBlob = (blob: { blobId: string, blobData: string }): AgentServerMessage => {
    cacheBlob(blob.blobId, blob.blobData)
    return kvMessage(++blobCounter, blob.blobId, blob.blobData)
  }

  yield heartbeat()

  const fallbackMessageId = parsed.isBackgroundTaskCompletion ? `background-completion-${Date.now()}` : `turn-${Date.now()}`
  if (parsed.isBackgroundTaskCompletion) {
    const completion = parsed.backgroundTaskCompletions[0]
    yield userMessageAppended({
      text: parsed.userText,
      messageId: fallbackMessageId,
      mode: parsed.mode,
      simulatedMsgReason: SimulatedMsgReason.BACKGROUND_TASK_COMPLETION,
      simulatedMessageMetadata: completion
        ? { ...(completion.title ? { title: completion.title } : {}), ...(completion.taskId ? { taskId: completion.taskId } : {}) }
        : undefined,
    })
  }

  if (parsed.isResume) {
    const resumed = turnBlobIds.length > 0 ? ActiveTurnTracker.fromTurnBlobId(turnBlobIds.at(-1)!) : null
    if (resumed) {
      activeTurn = resumed
      turnBlobIds = turnBlobIds.slice(0, -1)
    }
  }
  else {
    const { blob, messageId } = createCurrentTurnUserMessageBlob({ parsed, fallbackMessageId })
    activeTurn = new ActiveTurnTracker(blob.blobId, [], messageId, parsed.dynamicToolCount)
    yield sendBlob(blob)
  }

  const messages: LLMMessage[] = []
  const usageTotals = emptyUsageTotals()
  let contextTokens = parsed.historyTokenDetails?.usedTokens ?? 0
  let assistantBlocks: LLMContentBlock[] = []

  if (prompt !== null) {
    const userContent = buildMessages(parsed, route.promptProfile)[2].content
    messages.push({ role: 'user', content: userContent })
    yield* sendAndCacheBlob(kvMessage, ++blobCounter, { role: 'user', content: userContent }, blobIds)
  }

  // ── Run the harness ──

  // Text and thinking not yet written to the turn; flushed before each tool call to keep their order.
  let pendingThinking = ''
  let pendingText = ''
  let thinkingText = ''
  let answerText = ''
  const flushTurnText = (): AgentServerMessage[] => {
    const blobs = [activeTurn?.addThinking(pendingThinking), activeTurn?.addAssistantText(pendingText)]
    pendingThinking = ''
    pendingText = ''
    return blobs.filter(blob => !!blob).map(sendBlob)
  }

  const modelCallIdOf = (callId: string): string => `${conversationId}-0-${callId.slice(-4)}`
  const startedFrames = (callId: string, { toolType, args }: Omit<ToolCard, 'result'>): AgentServerMessage[] =>
    [...flushTurnText(), toolCallStarted(callId, toolType, args, modelCallIdOf(callId))]
  const completedFrames = (callId: string, { toolType, args, result }: ToolCard): AgentServerMessage[] => {
    const frame = toolCallCompleted(callId, toolType, args, result, modelCallIdOf(callId))
    const update = frame.message.case === 'interactionUpdate' ? frame.message.value.message : undefined
    const toolCall = update?.case === 'toolCallCompleted' ? update.value.toolCall : undefined
    // Text that arrived while the tool ran precedes its result.
    return [
      ...flushTurnText(),
      ...(activeTurn && toolCall ? [sendBlob(activeTurn.addCompletedToolCall(toolCall))] : []),
      frame,
    ]
  }

  const toolFrames = (tool: HarnessToolEvent): AgentServerMessage[] => {
    const card = buildToolCard(tool, harnessName(mode), cwd)
    return tool.phase === 'start' ? startedFrames(tool.id, card) : completedFrames(tool.id, card)
  }
  const interactionFrames = (update: InteractionUpdate): AgentServerMessage[] => {
    const { callId, args } = update
    return update.type === 'ask'
      ? [
          ...startedFrames(callId, { toolType: 'askQuestionToolCall', args }),
          interactionQuery(update.interactionId, 'askQuestionInteractionQuery', { args, toolCallId: callId }),
        ]
      : completedFrames(callId, { toolType: 'askQuestionToolCall', args, result: update.result })
  }

  const token = randomBytes(24).toString('hex')
  let run: HarnessRun | undefined
  let cancelled = false
  const interaction = new HarnessInteractionBridge(session)
  /** Builds the card frames of the tool_use_done event being translated. */
  let cardFrames: (() => AgentServerMessage[]) | undefined
  /** The harness does not know a card interrupted its text, so the paragraph break is added here. */
  let breakText = false

  async function* modelEvents(): AsyncGenerator<LLMStreamEvent> {
    if (run) {
      for await (const event of withInteractions(run.events, interaction)) {
        switch (event.type) {
          case 'text':
            yield { type: 'text_delta', text: breakText && answerText && !/\n$/.test(answerText) && !event.text.startsWith('\n') ? `\n\n${event.text}` : event.text }
            breakText = false
            break
          case 'thinking':
            yield { type: 'thinking_delta', text: event.text }
            break
          case 'thinking_done':
            yield { type: 'thinking_done' }
            break
          case 'tool':
            // translateStream renders nothing for tool_use_done itself; the hook below adds the card.
            cardFrames = () => toolFrames(event.tool)
            yield { type: 'tool_use_done', id: event.tool.id }
            break
          case 'ask':
          case 'answered':
            breakText = true
            cardFrames = () => interactionFrames(event)
            yield { type: 'thinking_done' }
            yield { type: 'tool_use_done', id: event.callId }
            break
        }
      }
    }
    cancelled = isCancelled()
    if (!cancelled)
      yield { type: 'done', stopReason: 'end_turn', usage: run ? turnUsage(token, run) : { inputTokens: 0, outputTokens: 0 } }
  }

  try {
    if (prompt !== null) {
      registerGatewayRun(token, gatewayConfig(parsed))
      run = startHarnessRun({
        mode,
        conversationId,
        prompt,
        instructions: buildHarnessInstructions(parsed, { hasStoredSession }),
        cwd,
        images: parsed.selectedImages,
        gatewayUrl: `${getLocalServerBaseUrl()}/harness-gateway/${token}`,
        token,
        isCancelled,
        interaction,
      })
    }

    yield* translateStream(modelEvents(), '1', (event) => {
      switch (event.type) {
        case 'text_delta':
          pendingText += event.text
          answerText += event.text
          break
        case 'thinking_delta':
          // Thinking after text belongs to a later step.
          if (pendingText) {
            const frames = flushTurnText()
            pendingThinking = event.text
            thinkingText += event.text
            return frames
          }
          pendingThinking += event.text
          thinkingText += event.text
          break
        case 'tool_use_done':
          return cardFrames?.()
        case 'done': {
          Object.assign(usageTotals, addUsage(usageTotals, event.usage))
          // Context size is what the last model call saw; the turn's total counts the history once per call.
          const { last } = getGatewayUsage(token)
          if (last)
            contextTokens = estimateContextTokens(last)
          break
        }
      }
    })
  }
  catch (error) {
    if (isAgentRunAbortedError(error) || isCancelled())
      return
    logger.error({ conversationId, mode, error: (error as Error).name }, '[HARNESS] turn failed')
    clearDraftCheckpoint(conversationId).catch(() => {})
    throw makeProviderError(error, { conversationId, modelId: parsed.modelId, round: '0' })
  }
  finally {
    interaction.close()
    run?.dispose()
    // If the client left mid-stream the generator is still parked at a yield, with its timers running.
    run?.events.return().catch(() => {})
    unregisterGatewayRun(token)
    if (run)
      void stopInnerAgentSession(token)
  }

  // Like conversationRuntime: an interrupted turn is not committed.
  if (cancelled)
    return

  // ── Store the turn ──

  for (const frame of flushTurnText())
    yield frame
  assistantBlocks = [
    ...(thinkingText ? [{ type: 'thinking' as const, text: thinkingText, signature: '' }] : []),
    ...(answerText ? [{ type: 'text' as const, text: answerText }] : []),
  ]
  if (assistantBlocks.length > 0) {
    messages.push({ role: 'assistant', content: assistantBlocks })
    yield* sendAndCacheBlob(kvMessage, ++blobCounter, { role: 'assistant', content: assistantBlocks }, blobIds)
  }

  const turnBlob = activeTurn?.materializeTurnBlob()
  if (turnBlob)
    yield sendBlob(turnBlob)

  yield emitFinalCheckpoint({
    conversationId,
    allBlobIds: [...parsed.historyBlobIds, ...blobIds],
    turnBlobIds: turnBlob ? [...turnBlobIds, turnBlob.blobId] : turnBlobIds,
    summaryArchiveIds: [...parsed.historySummaryArchiveIds],
    usedTokensEstimate: Math.max(contextTokens, estimateMessagesTokens(messages)),
    contextTokenLimit,
    mode: parsed.mode,
    lastAssistantContent: assistantBlocks,
    usageTotals,
    workspaceUris: workspaceUris(parsed),
    modelName: route.model,
    readPaths: [],
    gitRepos: parsed.gitRepos?.map(repo => ({ path: repo.path, branchName: repo.branchName })),
    legacyWireBlobIds: parsed.legacyWireBlobIds,
  })

  // Keeps the stream open until the client has acknowledged the last blobs (see conversationRuntime).
  yield heartbeat()
}
