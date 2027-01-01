/**
 * Images attached to the user's message (SelectedContext.selectedImages).
 *
 * SelectedImage carries its bytes in one of four ways:
 *   data / blobIdWithData — inline; read here, synchronously.
 *   blobId                — bytes stay in the client's blob store; fetched later with getBlobArgs.
 *   promptUploadRef       — bytes were uploaded to Cursor's own storage. The ref is only an upload id,
 *                           so the local file (SelectedImage.path) is the only copy reachable here.
 */
import type { ParsedRunRequest, PendingSelectedImage } from './types'
import { logger } from '../../../logger'
import { toImageBlock } from '../../llm/imageData'
import { toBytes } from './shared'

type SelectedImages = ParsedRunRequest['selectedImages']

/**
 * Splits the attachments into images with inline bytes and references to resolve later.
 * Accepts both the protobuf-es oneof shape and the flattened JSON shape Cursor sends.
 */
export function parseSelectedImages(raw: Array<Record<string, unknown>>): { images: SelectedImages, pending: PendingSelectedImage[] } {
  const images: SelectedImages = []
  const pending: PendingSelectedImage[] = []
  for (const img of raw) {
    const oneof = img.dataOrBlobId as { case?: string, value?: unknown } | undefined
    const field = (name: string): unknown => img[name] ?? (oneof?.case === name ? oneof.value : undefined)
    const withData = field('blobIdWithData') as { blobId?: unknown, data?: unknown } | undefined
    const declaredMime = typeof img.mimeType === 'string' ? img.mimeType : undefined

    const block = toImageBlock(withData?.data, declaredMime) ?? toImageBlock(field('data'), declaredMime)
    if (block) {
      images.push({ mimeType: block.mimeType, data: block.data })
      continue
    }

    const blobId = toBytes(field('blobId')) ?? toBytes(withData?.blobId)
    const path = typeof img.path === 'string' && img.path ? img.path : undefined
    if (!blobId && !path) {
      logger.warn({ uuid: img.uuid, case: oneof?.case, keys: Object.keys(img) }, '[SESSION] skipping image: no inline data, blob or local path')
      continue
    }
    pending.push({
      position: images.length + pending.length,
      ...(declaredMime ? { mimeType: declaredMime } : {}),
      ...(blobId ? { blobId } : {}),
      ...(path ? { path } : {}),
    })
  }
  return { images, pending }
}
