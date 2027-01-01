/**
 * Image payload normalization shared by every path that turns client bytes into an image block.
 *
 * LLMContentBlock images hold bare base64 (the codecs add the `data:` prefix themselves), but Cursor
 * sends bytes, bare base64 and data URLs depending on the path.
 */
import type { LLMContentBlock } from './types'
import { Buffer } from 'node:buffer'

export type ImageBlock = Extract<LLMContentBlock, { type: 'image' }>

const DEFAULT_IMAGE_MIME = 'image/png'
const BASE64 = /^[A-Z0-9+/]+={0,2}$/i

/** Image type from the file signature, or undefined when the bytes are not an image models accept. */
export function sniffImageMime(bytes: Uint8Array): string | undefined {
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  if (head.startsWith('\x89PNG'))
    return 'image/png'
  if (head.startsWith('\xFF\xD8\xFF'))
    return 'image/jpeg'
  if (head.startsWith('GIF8'))
    return 'image/gif'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP')
    return 'image/webp'
  return undefined
}

function imageMime(value: string | undefined): string | undefined {
  const mime = value?.trim().toLowerCase()
  if (!mime?.startsWith('image/'))
    return undefined
  return mime === 'image/jpg' ? 'image/jpeg' : mime
}

/**
 * Bytes / base64 / data URL → image block. Returns null for anything that carries no usable image
 * bytes (empty, remote URL, malformed base64) so the caller can log it and leave the model a note.
 */
export function toImageBlock(data: unknown, declaredMime?: string): ImageBlock | null {
  let base64: string
  let urlMime: string | undefined
  if (data instanceof Uint8Array) {
    base64 = Buffer.from(data).toString('base64')
  }
  else if (typeof data === 'string') {
    let payload = data.trim()
    if (/^data:/i.test(payload)) {
      const comma = payload.indexOf(',')
      const [mime, ...params] = payload.slice('data:'.length, Math.max(comma, 0)).split(';')
      if (comma < 0 || !params.some(param => param.trim().toLowerCase() === 'base64'))
        return null
      urlMime = mime
      payload = payload.slice(comma + 1)
    }
    // Accept wrapped and URL-safe base64; providers only take the standard alphabet.
    base64 = payload.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  }
  else {
    return null
  }
  if (!BASE64.test(base64))
    return null
  const mimeType = imageMime(urlMime)
    ?? imageMime(declaredMime)
    ?? sniffImageMime(Buffer.from(base64.slice(0, 16), 'base64'))
    ?? DEFAULT_IMAGE_MIME
  return { type: 'image', mimeType, data: base64 }
}
