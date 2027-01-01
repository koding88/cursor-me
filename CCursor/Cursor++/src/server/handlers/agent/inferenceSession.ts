/**
 * Route B inference session — client→server frame plumbing.
 *
 * In SSE-downgrade mode the harness sends RunInferenceClientMessage via BidiService/BidiAppend
 * and receives RunInferenceServerMessage via InferenceService/RunInferenceSSE, correlated by
 * requestId. This module owns the client→server side: it registers the requestId as an inference
 * stream (so session.appendMessage routes raw bytes here), decodes each reordered/deduplicated
 * frame as RunInferenceClientMessage, and exposes them as an ordered async stream the
 * InferenceService translator consumes.
 */
import type { RunInferenceClientMessage } from '../../gen/aiserver_v1_pb';
import { fromBinary } from '@bufbuild/protobuf';
import { RunInferenceClientMessageSchema } from '../../gen/aiserver_v1_pb';
import { logger } from '../../logger';
import { clearInferenceAppendBuffer, registerInferenceStream, unregisterInferenceStream } from './session';

interface InferenceStreamState {
    /** Decoded, in-order client messages waiting to be consumed. */
    queue: RunInferenceClientMessage[];
    /** Resolver for a consumer awaiting the next message. */
    waiter: ((msg: RunInferenceClientMessage | null) => void) | null;
    closed: boolean;
}

const streams = new Map<string, InferenceStreamState>();

function sink(requestId: string, bytes: Uint8Array): void {
    const state = streams.get(requestId);
    if (!state || state.closed)
        return;
    let msg: RunInferenceClientMessage;
    try {
        msg = fromBinary(RunInferenceClientMessageSchema, bytes);
    }
    catch (e) {
        logger.warn({ requestId, bytes: bytes.length, error: (e as Error).message }, '[INFERENCE] client frame decode failed');
        return;
    }
    logger.info({ requestId, case: msg.message.case }, '[INFERENCE] client frame');
    if (state.waiter) {
        const resolve = state.waiter;
        state.waiter = null;
        resolve(msg);
        return;
    }
    state.queue.push(msg);
}

/** Open the inference client stream for a requestId (called when RunInferenceSSE starts). */
export function openInferenceStream(requestId: string): void {
    if (!streams.has(requestId))
        streams.set(requestId, { queue: [], waiter: null, closed: false });
    registerInferenceStream(requestId, sink);
}

/**
 * Await the next client message, or null once the stream is closed and drained.
 * Resolves immediately from the queue when one is buffered.
 */
export function nextInferenceClientMessage(requestId: string): Promise<RunInferenceClientMessage | null> {
    const state = streams.get(requestId);
    if (!state)
        return Promise.resolve(null);
    if (state.queue.length > 0)
        return Promise.resolve(state.queue.shift()!);
    if (state.closed)
        return Promise.resolve(null);
    return new Promise((resolve) => {
        state.waiter = resolve;
    });
}

/** Close and tear down the inference client stream, releasing any pending waiter. */
export function closeInferenceStream(requestId: string): void {
    unregisterInferenceStream(requestId);
    clearInferenceAppendBuffer(requestId);
    const state = streams.get(requestId);
    if (!state)
        return;
    state.closed = true;
    if (state.waiter) {
        const resolve = state.waiter;
        state.waiter = null;
        resolve(null);
    }
    streams.delete(requestId);
}
