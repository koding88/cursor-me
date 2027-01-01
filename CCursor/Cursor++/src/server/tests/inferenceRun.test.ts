import type { MessageInitShape } from '@bufbuild/protobuf'
import type { RunInferenceServerMessage } from '../gen/aiserver_v1_pb'
import type { LLMStreamEvent } from '../handlers/llm/types'
import { create, toBinary } from '@bufbuild/protobuf'
import { afterEach, describe, expect, it } from 'vitest'
import { RunInferenceClientMessageSchema } from '../gen/aiserver_v1_pb'
import { closeInferenceStream, openInferenceStream } from '../handlers/agent/inferenceSession'
import { appendMessage } from '../handlers/agent/session'
import { runInferenceSSE } from '../services/harness/inferenceRun'

/**
 * Route B RunInferenceSSE orchestrator: client frames in via BidiAppend, server frames out in order,
 * with cancel/finishRun handled. Provider streaming is injected so no network is touched.
 */

function enc(message: MessageInitShape<typeof RunInferenceClientMessageSchema>['message']): Uint8Array {
  return toBinary(RunInferenceClientMessageSchema, create(RunInferenceClientMessageSchema, { message }))
}

const open: string[] = []
afterEach(() => {
  for (const id of open.splice(0))
    closeInferenceStream(id)
})

async function drain(gen: AsyncGenerator<RunInferenceServerMessage>): Promise<RunInferenceServerMessage[]> {
  const out: RunInferenceServerMessage[] = []
  for await (const m of gen)
    out.push(m)
  return out
}

describe('runInferenceSSE', () => {
  it('answers runRequest with runReady then streams an invocation and ends', async () => {
    const requestId = 'run-1'
    open.push(requestId)
    openInferenceStream(requestId)

    const events: LLMStreamEvent[] = [
      { type: 'text_delta', text: 'hi' },
      { type: 'done', usage: { inputTokens: 3, outputTokens: 2 }, stopReason: 'end_turn' },
    ]
    const gen = runInferenceSSE(requestId, {
      async* streamModel() {
        for (const e of events)
          yield e
      },
    })

    appendMessage(requestId, enc({ case: 'runRequest', value: { conversationId: 'c', requestedModel: { modelId: 'claude-sonnet-4' } } }), 0)
    appendMessage(requestId, enc({ case: 'invokeModel', value: { invocationId: 'inv-1', request: { requestedModel: { modelId: 'claude-sonnet-4' } } } }), 1)
    appendMessage(requestId, enc({ case: 'finishRun', value: { aborted: false, turnCompleted: true } }), 2)

    const msgs = await drain(gen)
    const cases = msgs.map(m => m.message.case)
    expect(cases[0]).toBe('runReady')
    expect(cases).toContain('invocationResponse')
    expect(cases).toContain('invocationEnd')
    const runReady = msgs[0]!.message.value as any
    expect(runReady.promptModelMetadata?.vendor).toBe('anthropic')
    // Non-Agent turns (Plan/Ask/Debug) fail with mode-config-unavailable without these rows.
    expect(runReady.promptModelMetadata?.agentModeConfigs.map((row: any) => row.modeId))
      .toEqual(['agent', 'chat', 'plan', 'debug', 'triage', 'multitask'])
    expect(runReady.promptModelMetadata?.askQuestionConfig?.toolName).toBe('AskQuestion')
    expect(runReady.acceptsClientHeartbeat).toBe(true)
    expect(runReady.acceptsDeltaInvocations).toBe(false)
    expect(runReady.requestCompression).toBeUndefined()
    // invocationEnd for inv-1 is the last invocation signal before close
    const end = msgs.find(m => m.message.case === 'invocationEnd')!
    expect((end.message.value as any).invocationId).toBe('inv-1')
  })

  it('aborts the in-flight invocation on cancelInvocation and does not emit invocationEnd for it', async () => {
    const requestId = 'run-2'
    open.push(requestId)
    openInferenceStream(requestId)

    let aborted = false
    const gen = runInferenceSSE(requestId, {
      async* streamModel(_invoke, signal) {
        yield { type: 'text_delta', text: 'partial' } as LLMStreamEvent
        // Wait until aborted, then stop without a done event.
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          signal.addEventListener('abort', () => {
            aborted = true
            resolve()
          })
        })
      },
    })

    appendMessage(requestId, enc({ case: 'runRequest', value: { requestedModel: { modelId: 'claude-sonnet-4' } } }), 0)
    appendMessage(requestId, enc({ case: 'invokeModel', value: { invocationId: 'inv-2', request: { requestedModel: { modelId: 'claude-sonnet-4' } } } }), 1)
    // cancel shortly after
    setTimeout(() => appendMessage(requestId, enc({ case: 'cancelInvocation', value: { invocationId: 'inv-2' } }), 2), 20)
    setTimeout(() => appendMessage(requestId, enc({ case: 'finishRun', value: { aborted: true } }), 3), 40)

    const msgs = await drain(gen)
    expect(aborted).toBe(true)
    const ends = msgs.filter(m => m.message.case === 'invocationEnd')
    expect(ends).toHaveLength(0)
  })
})
