/**
 * Route B RunInferenceSSE orchestrator.
 *
 * Consumes RunInferenceClientMessage frames (via inferenceSession) and produces the
 * RunInferenceServerMessage stream the harness expects:
 *   - runRequest  → runReady (resolvedModel + mandatory promptModelMetadata, acceptsClientHeartbeat,
 *                   no requestCompression, no acceptsDeltaInvocations)
 *   - invokeModel → provider stream translated to invocationResponse frames (in order), then invocationEnd
 *   - cancelInvocation → abort that invocation's AbortController (no success invocationEnd)
 *   - finishRun   → abort all remaining invocations, drain, close the stream
 *   - clientHeartbeat / agentEvent / … → ignored
 *
 * Invocations run sequentially through a single ordered output queue so the harness never sees
 * frames from different invocations interleaved. Provider streaming is injected (streamModel) so the
 * translator stays testable and the real wiring lives in the InferenceService handler.
 */
import type {
  InferenceRequestedModel,
  InferenceStreamResponse,
  RunInferenceInvokeModel,
  RunInferenceServerMessage,
} from '../../gen/aiserver_v1_pb'
import type { LLMStreamEvent } from '../../handlers/llm/types'
import { create } from '@bufbuild/protobuf'
import {
  RunInferenceAgentModeConfigSchema,
  RunInferenceAskQuestionConfigSchema,
  RunInferenceInvocationEndSchema,
  RunInferenceInvocationErrorSchema,
  RunInferenceInvocationResponseSchema,
  RunInferencePromptModelMetadataSchema,
  RunInferenceRunReadySchema,
  RunInferenceServerMessageSchema,
} from '../../gen/aiserver_v1_pb'
import { nextInferenceClientMessage } from '../../handlers/agent/inferenceSession'
import { logger } from '../../logger'
import { buildInvocationFrames, buildPromptModelMetadata, toLLMMessages } from './inferenceTranslate'

export interface InferenceRunDeps {
  /** Stream model output for one invokeModel. Must respect the abort signal. */
  streamModel: (invoke: RunInferenceInvokeModel, signal: AbortSignal) => AsyncIterable<LLMStreamEvent>
}

/** Minimal single-consumer async queue with close semantics. */
class AsyncQueue<T> {
  private readonly items: T[] = []
  private resolve: ((v: IteratorResult<T>) => void) | null = null
  private closed = false

  push(item: T): void {
    if (this.closed)
      return
    if (this.resolve) {
      const r = this.resolve
      this.resolve = null
      r({ value: item, done: false })
      return
    }
    this.items.push(item)
  }

  close(): void {
    this.closed = true
    if (this.resolve) {
      const r = this.resolve
      this.resolve = null
      r({ value: undefined as unknown as T, done: true })
    }
  }

  next(): Promise<IteratorResult<T>> {
    if (this.items.length > 0)
      return Promise.resolve({ value: this.items.shift()!, done: false })
    if (this.closed)
      return Promise.resolve({ value: undefined as unknown as T, done: true })
    return new Promise((resolve) => {
      this.resolve = resolve
    })
  }
}

function serverMessage(message: RunInferenceServerMessage['message']): RunInferenceServerMessage {
  return create(RunInferenceServerMessageSchema, { message })
}

export async function* runInferenceSSE(
  requestId: string,
  deps: InferenceRunDeps,
): AsyncGenerator<RunInferenceServerMessage> {
  const out = new AsyncQueue<RunInferenceServerMessage>()
  const invocations = new Map<string, { abort: AbortController, done: Promise<void> }>()

  const streamOneInvocation = async (invoke: RunInferenceInvokeModel, signal: AbortSignal): Promise<void> => {
    const invocationId = invoke.invocationId
    const request = invoke.request
    const modelId = request?.requestedModel?.modelId || request?.modelId || ''
    const meta = buildPromptModelMetadata(modelId)
    // Normalize the request so a model error surfaces early and consistently.
    if (request)
      void toLLMMessages(request)

    const events: LLMStreamEvent[] = []
    try {
      for await (const ev of deps.streamModel(invoke, signal)) {
        if (signal.aborted)
          break
        events.push(ev)
      }
    }
    catch (e) {
      logger.warn({ requestId, invocationId, error: (e as Error).message }, '[INFERENCE] provider stream error')
      if (!signal.aborted) {
        out.push(serverMessage({
          case: 'invocationEnd',
          value: create(RunInferenceInvocationEndSchema, {
            invocationId,
            error: create(RunInferenceInvocationErrorSchema, { code: 1, message: (e as Error).message }),
          }),
        }))
      }
      return
    }

    if (signal.aborted) {
      // Cancelled: do not emit a success invocationEnd; the client already moved on.
      logger.info({ requestId, invocationId }, '[INFERENCE] invocation aborted, no invocationEnd')
      return
    }

    for (const frame of buildInvocationFrames(invocationId, events, { model: modelId, maxTokens: meta.agentTokenLimit })) {
      out.push(serverMessage({ case: 'invocationResponse', value: create(RunInferenceInvocationResponseSchema, { invocationId, response: frame as InferenceStreamResponse }) }))
    }
    out.push(serverMessage({ case: 'invocationEnd', value: create(RunInferenceInvocationEndSchema, { invocationId }) }))
  }

  // The harness names the model once, in runRequest, and strips it from every invokeModel request.
  let runModel: InferenceRequestedModel | undefined

  const reader = (async () => {
    for (;;) {
      const msg = await nextInferenceClientMessage(requestId)
      if (!msg)
        break
      switch (msg.message.case) {
        case 'runRequest': {
          const requestedModel = msg.message.value.requestedModel
          runModel = requestedModel
          const modelId = requestedModel?.modelId ?? ''
          const meta = buildPromptModelMetadata(modelId)
          out.push(serverMessage({
            case: 'runReady',
            value: create(RunInferenceRunReadySchema, {
              ...(requestedModel ? { resolvedModel: requestedModel } : {}),
              promptModelMetadata: create(RunInferencePromptModelMetadataSchema, {
                vendor: meta.vendor,
                promptVersion: meta.promptVersion,
                agentTokenLimit: meta.agentTokenLimit,
                agentModeConfigs: meta.agentModeConfigs.map(row =>
                  create(RunInferenceAgentModeConfigSchema, {
                    modeId: row.modeId,
                    enableAskQuestionTool: row.enableAskQuestionTool,
                  }),
                ),
                useNewPlanModePrompts: meta.useNewPlanModePrompts,
                askQuestionConfig: create(RunInferenceAskQuestionConfigSchema, meta.askQuestionConfig),
              }),
              acceptsClientHeartbeat: true,
              acceptsDeltaInvocations: false,
              supportsSelfSummary: false,
            }),
          }))
          break
        }
        case 'invokeModel': {
          const invoke = msg.message.value
          if (invoke.request && !invoke.request.requestedModel?.modelId && !invoke.request.modelId && runModel)
            invoke.request.requestedModel = runModel
          const abort = new AbortController()
          const done = streamOneInvocation(invoke, abort.signal)
            .catch(e => logger.warn({ requestId, error: (e as Error).message }, '[INFERENCE] invocation task failed'))
            .finally(() => invocations.delete(invoke.invocationId))
          invocations.set(invoke.invocationId, { abort, done })
          break
        }
        case 'cancelInvocation': {
          invocations.get(msg.message.value.invocationId)?.abort.abort()
          break
        }
        case 'finishRun': {
          // aborted=true → the turn was interrupted: abandon in-flight work. Otherwise let the
          // remaining invocations finish and flush their frames before closing the stream.
          if (msg.message.value.aborted) {
            for (const inv of invocations.values())
              inv.abort.abort()
          }
          await Promise.allSettled([...invocations.values()].map(x => x.done))
          out.close()
          return
        }
        default:
          // clientHeartbeat / agentEvent / runRequestLog / resolveSubagentModels / timings: ignore
          break
      }
    }
    // Client stream ended without finishRun: drain running invocations, then close.
    await Promise.allSettled([...invocations.values()].map(x => x.done))
    out.close()
  })()

  try {
    for (;;) {
      const item = await out.next()
      if (item.done)
        return
      yield item.value
    }
  }
  finally {
    for (const inv of invocations.values())
      inv.abort.abort()
    await reader.catch(() => {})
  }
}
