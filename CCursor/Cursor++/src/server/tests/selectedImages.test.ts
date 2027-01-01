import type { AgentServerMessage } from '../gen/agent_v1_pb'
import type { ParsedRunRequest } from '../handlers/agent/protocol'
import type { AgentSession } from '../handlers/agent/session'
import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handleRunRequest } from '../handlers/agent/agentOrchestrator'
import { buildMessages, parseRunRequest } from '../handlers/agent/protocol'
import { resolvePendingImages } from '../handlers/agent/selectedImages'
import { createEphemeralSession, pushSessionMessage } from '../handlers/agent/session'
import { useTempAgentDatabase } from './helpers'

const captured = vi.hoisted(() => [] as ParsedRunRequest[])
vi.mock('../handlers/agent/conversationRuntime', () => ({

  async* handleConversationRun(parsed: ParsedRunRequest) {
    captured.push(parsed)
  },
}))

/** SelectedContext.selectedImages references: blobId (client blob store) and promptUploadRef / path (local file). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const PNG_BASE64 = PNG.toString('base64')
const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4])
const BLOB_ID = Buffer.alloc(32, 7)

useTempAgentDatabase()

let dir: string
let pngPath: string
beforeEach(() => {
  captured.length = 0
  dir = mkdtempSync(join(tmpdir(), 'ccursor-images-'))
  pngPath = join(dir, 'ref2.png')
  writeFileSync(pngPath, PNG)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function runRequest(selectedImages: Array<Record<string, unknown>>, text = 'look'): Record<string, unknown> {
  return {
    runRequest: {
      conversationId: 'conv-selected-images',
      action: { userMessageAction: { userMessage: { text, mode: 'AGENT_MODE_AGENT', selectedContext: { selectedImages } }, requestContext: {} } },
      modelDetails: { modelId: 'claude-sonnet-4' },
    },
  }
}

/** Drains the run while answering getBlobArgs the way the client does; returns the blob ids it asked for. */
async function drain(frames: AsyncIterable<AgentServerMessage>, session: AgentSession, blobs: (id: string) => Record<string, unknown>): Promise<string[]> {
  const asked: string[] = []
  for await (const frame of frames) {
    if (frame.message.case !== 'kvServerMessage' || frame.message.value.message.case !== 'getBlobArgs')
      continue
    const id = Buffer.from(frame.message.value.message.value.blobId).toString('base64')
    asked.push(id)
    pushSessionMessage(session, { kvClientMessage: { id: frame.message.value.id, getBlobResult: blobs(id) } })
  }
  return asked
}

async function resolve(images: Array<Record<string, unknown>>, blobs: (id: string) => Record<string, unknown> = () => ({})): Promise<{ parsed: ParsedRunRequest, asked: string[] }> {
  const parsed = parseRunRequest(runRequest(images))
  const session = createEphemeralSession('selected-images')
  let id = 1
  return { parsed, asked: await drain(resolvePendingImages(parsed, session, () => id++), session, blobs) }
}

it.each([
  ['protobuf oneof', { dataOrBlobId: { case: 'blobId', value: new Uint8Array(BLOB_ID) } }],
  ['flattened JSON', { blobId: BLOB_ID.toString('base64') }],
  ['blobIdWithData without data', { blobIdWithData: { blobId: BLOB_ID.toString('base64') } }],
])('fetches blobId images from the client (%s)', async (_name, ref) => {
  const { parsed, asked } = await resolve([{ uuid: 'a', mimeType: 'image/png', ...ref }], () => ({ blobData: PNG_BASE64 }))
  expect(asked).toEqual([BLOB_ID.toString('base64')])
  expect(parsed.selectedImages).toEqual([{ mimeType: 'image/png', data: PNG_BASE64 }])
})

it.each([
  ['protobuf oneof', { dataOrBlobId: { case: 'promptUploadRef', value: { uploadId: 'up-1' } } }],
  ['flattened JSON', { promptUploadRef: { uploadId: 'up-1' } }],
  ['path only', {}],
])('reads the local file when only an upload ref or a path is sent (%s)', async (_name, ref) => {
  const { parsed, asked } = await resolve([{ uuid: 'a', path: pngPath, mimeType: '', ...ref }])
  expect(asked).toEqual([])
  expect(parsed.selectedImages).toEqual([{ mimeType: 'image/png', data: PNG_BASE64 }])
})

it('falls back to the local file when the client no longer has the blob', async () => {
  const { parsed } = await resolve([{ path: pngPath, blobId: BLOB_ID.toString('base64') }], () => ({ error: { message: 'not found' } }))
  expect(parsed.selectedImages).toEqual([{ mimeType: 'image/png', data: PNG_BASE64 }])
})

it('never reads files that are not images, and skips what cannot be resolved', async () => {
  const secret = join(dir, 'secret.png')
  writeFileSync(secret, 'API_KEY=hunter2')
  const { parsed } = await resolve([
    { path: secret, mimeType: 'image/png' },
    { path: join(dir, 'missing.png') },
    { path: 'relative.png' },
    { path: dir },
    { promptUploadRef: { uploadId: 'up-1' } },
  ])
  expect(parsed.selectedImages).toEqual([])
})

it('keeps attachment order across inline, fetched, failed and local images', async () => {
  const { parsed } = await resolve([
    { promptUploadRef: { uploadId: 'unresolvable' } },
    { blobId: Buffer.alloc(32, 1).toString('base64') },
    { mimeType: 'image/gif', data: PNG_BASE64 },
    { path: join(dir, 'missing.png') },
    { path: pngPath },
    { mimeType: 'image/webp', data: PNG_BASE64 },
  ], () => ({ blobData: JPEG.toString('base64') }))
  expect(parsed.selectedImages.map(image => image.mimeType)).toEqual(['image/jpeg', 'image/gif', 'image/png', 'image/webp'])
})

it('defaults an empty mimeType instead of sending it to the provider', () => {
  expect(parseRunRequest(runRequest([{ mimeType: '', data: JPEG.toString('base64') }])).selectedImages[0]!.mimeType).toBe('image/jpeg')
})

it('handleRunRequest resolves references before the turn runs, even without text', async () => {
  const session = createEphemeralSession('selected-images')
  await drain(handleRunRequest(runRequest([{ blobId: BLOB_ID.toString('base64') }], ''), session), session, () => ({ blobData: PNG_BASE64 }))
  expect(captured).toHaveLength(1)
  expect(captured[0]!.selectedImages).toEqual([{ mimeType: 'image/png', data: PNG_BASE64 }])
  expect(buildMessages(captured[0]!)[2].content).toContainEqual({ type: 'image', mimeType: 'image/png', data: PNG_BASE64 })
})
