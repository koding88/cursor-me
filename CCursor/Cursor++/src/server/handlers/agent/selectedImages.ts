/**
 * Second half of reading the user's image attachments: fetches the bytes that parseSelectedImages
 * (protocol/selectedImages.ts) found only references to.
 */
import type { AgentServerMessage } from '../../gen/agent_v1_pb'
import type { ParsedRunRequest } from './protocol/types'
import type { AgentSession } from './session'
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { logger } from '../../logger'
import { sniffImageMime, toImageBlock } from '../llm/imageData'
import { fetchPartBytes } from './requestContextParts'

const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024

/** Reads an attachment from disk, only if it really is an image. */
async function readImageFile(path: string): Promise<Uint8Array | null> {
  if (!isAbsolute(path))
    return null
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_FILE_BYTES)
      return null
    const bytes = await readFile(path)
    return sniffImageMime(bytes) ? bytes : null
  }
  catch {
    return null
  }
}

/** Resolves the references left by parseSelectedImages into parsed.selectedImages, keeping attachment order. */
export async function* resolvePendingImages(
  parsed: ParsedRunRequest,
  session: AgentSession | null,
  allocateBlobId: () => number,
): AsyncGenerator<AgentServerMessage, void, void> {
  const pending = parsed.pendingSelectedImages ?? []
  if (pending.length === 0)
    return
  parsed.pendingSelectedImages = []

  let resolved = 0
  // Positions ascend, so everything before `position` is already in place except the ones that failed.
  let missing = 0
  for (const image of pending) {
    let bytes = image.blobId
      ? yield* fetchPartBytes({ session, blobId: image.blobId, allocateBlobId }, 'selectedImage')
      : null
    const source = bytes ? 'blob' : 'path'
    if (!bytes && image.path)
      bytes = await readImageFile(image.path)
    // File bytes identify themselves; the declared type is only needed for formats we cannot sniff.
    const block = bytes ? toImageBlock(bytes, sniffImageMime(bytes) ?? image.mimeType) : null
    if (!block) {
      missing++
      logger.warn({ hasBlobId: !!image.blobId, hasPath: !!image.path }, '[SESSION] skipping image: attachment could not be resolved')
      continue
    }
    parsed.selectedImages.splice(image.position - missing, 0, { mimeType: block.mimeType, data: block.data })
    resolved++
    logger.debug({ source, mimeType: block.mimeType }, '[SESSION] resolved image attachment')
  }
  if (resolved > 0)
    logger.info({ count: parsed.selectedImages.length, resolved, mimeTypes: parsed.selectedImages.map(i => i.mimeType) }, '[SESSION] extracted user images')
}
