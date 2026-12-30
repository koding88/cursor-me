/**
 * Optional zstd request compression for ChatGPT token-sharing endpoints.
 * OpenAI rejects uncompressed bodies over ~1 MiB on this route and decodes zstd.
 */
import * as zlib from 'node:zlib'

const COMPRESS_THRESHOLD_BYTES = 128 * 1024

export function createZstdFetch(baseFetch: typeof fetch): typeof fetch {
  const compress = (zlib as any).zstdCompressSync as ((buf: Buffer) => Buffer) | undefined
  if (typeof compress !== 'function')
    return baseFetch
  return (async (input: any, init?: any) => {
    if (init && typeof init.body === 'string' && init.body.length >= COMPRESS_THRESHOLD_BYTES) {
      try {
        const headers = new Headers(init.headers)
        if (!headers.has('content-encoding')) {
          const compressed = compress(Buffer.from(init.body, 'utf-8'))
          headers.set('content-encoding', 'zstd')
          headers.delete('content-length')
          return baseFetch(input, { ...init, headers, body: compressed })
        }
      }
      catch {
        // Fall back to the uncompressed body.
      }
    }
    return baseFetch(input, init)
  }) as typeof fetch
}
