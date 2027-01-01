/**
 * Route B provider streaming: turn one RunInferenceInvokeModel into an LLMStreamEvent stream.
 *
 * The harness has already built the full system prompt, tools and history, so we translate its
 * InferenceStreamRequest directly to the provider (messages + tools) rather than re-running
 * Cursor++'s own prompt builder. Cancellation is cooperative: runInferenceSSE stops consuming when
 * the AbortController fires.
 */
import type { RunInferenceInvokeModel } from '../../gen/aiserver_v1_pb'
import type { LLMStreamEvent, LLMStreamRequest } from '../../handlers/llm/types'
import { resolveProviderRuntime } from '../../handlers/llm'
import { logger } from '../../logger'
import { toLLMMessages, toLLMTools } from './inferenceTranslate'

export async function* streamModelForInvocation(
  invoke: RunInferenceInvokeModel,
  signal: AbortSignal,
): AsyncIterable<LLMStreamEvent> {
  const request = invoke.request
  const modelId = request?.requestedModel?.modelId || request?.modelId || ''
  const runtime = resolveProviderRuntime(modelId)

  const messages = request ? toLLMMessages(request) : []
  const tools = request ? toLLMTools(request) : []

  const streamRequest: LLMStreamRequest = {
    model: runtime.model,
    messages,
    ...(tools.length > 0 ? { tools } : {}),
    maxTokens: runtime.maxOutputTokens,
    thinking: runtime.thinking,
    ...(request?.conversationId ? { conversationId: request.conversationId } : {}),
  }

  const images = messages.reduce((count, message) =>
    count + (Array.isArray(message.content) ? message.content.filter(block => block.type === 'image').length : 0), 0)
  logger.info({ modelId, model: runtime.model, messages: messages.length, images, tools: tools.length }, '[INFERENCE] provider stream start')

  for await (const ev of runtime.provider.stream(streamRequest)) {
    if (signal.aborted)
      return
    yield ev
  }
}
