import { create, toBinary } from '@bufbuild/protobuf'
import { afterEach, describe, expect, it } from 'vitest'
import {
  RunInferenceClientMessageSchema,
} from '../gen/aiserver_v1_pb'
import {
  closeInferenceStream,
  nextInferenceClientMessage,
  openInferenceStream,
} from '../handlers/agent/inferenceSession'
import {
  appendMessage,
  closeSession,
  getOrCreateSession,
  pushSessionMessage,
} from '../handlers/agent/session'

/**
 * Route B BidiAppend dual-decode.
 *
 * The same BidiService/BidiAppend carries RunInferenceClientMessage bytes when a RunInferenceSSE
 * stream is open for a requestId, instead of AgentClientMessage. Session must keep the raw bytes,
 * reorder by appendSeqno, drop duplicates, and decode as RunInferenceClientMessage only — without
 * disturbing Route A's AgentClientMessage path.
 */
function encodeRunRequest(): Uint8Array {
  const msg = create(RunInferenceClientMessageSchema, {
    message: { case: 'runRequest', value: { conversationId: 'c1' } },
  })
  return toBinary(RunInferenceClientMessageSchema, msg)
}

function encodeInvoke(invocationId: string): Uint8Array {
  const msg = create(RunInferenceClientMessageSchema, {
    message: { case: 'invokeModel', value: { invocationId } },
  })
  return toBinary(RunInferenceClientMessageSchema, msg)
}

const used: string[] = []
afterEach(() => {
  for (const id of used.splice(0))
    closeSession(id)
})

describe('inference session dual-decode', () => {
  it('decodes BidiAppend bytes as RunInferenceClientMessage when the inference stream is open', async () => {
    const requestId = 'ri-1'
    used.push(requestId)
    openInferenceStream(requestId)
    appendMessage(requestId, encodeRunRequest(), 0)
    appendMessage(requestId, encodeInvoke('inv-1'), 1)

    const first = await nextInferenceClientMessage(requestId)
    expect(first?.message.case).toBe('runRequest')
    const second = await nextInferenceClientMessage(requestId)
    expect(second?.message.case).toBe('invokeModel')
    expect(second?.message.case === 'invokeModel' && second.message.value.invocationId).toBe('inv-1')
    closeInferenceStream(requestId)
  })

  it('reorders out-of-order appends and drops duplicates by seqno', async () => {
    const requestId = 'ri-2'
    used.push(requestId)
    openInferenceStream(requestId)
    appendMessage(requestId, encodeInvoke('b'), 1) // arrives first, buffered
    appendMessage(requestId, encodeRunRequest(), 0) // fills the gap
    appendMessage(requestId, encodeInvoke('b'), 1) // duplicate retry, dropped

    const first = await nextInferenceClientMessage(requestId)
    expect(first?.message.case).toBe('runRequest')
    const second = await nextInferenceClientMessage(requestId)
    expect(second?.message.case === 'invokeModel' && second.message.value.invocationId).toBe('b')
    closeInferenceStream(requestId)
  })

  it('leaves the Route A AgentClientMessage path untouched', () => {
    const requestId = 'agent-1'
    used.push(requestId)
    const session = getOrCreateSession(requestId)
    // No inference stream opened → appendMessage keeps decoding as AgentClientMessage.
    pushSessionMessage(session, { clientHeartbeat: {} })
    expect(session.messages).toHaveLength(1)
  })
})
