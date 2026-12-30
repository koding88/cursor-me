/** DPoP (RFC 9449) ES256 proofs for Google OAuth token endpoints. */
import { randomBytes } from 'node:crypto'

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const

export interface DPoPKey {
  kty: 'EC'
  crv: 'P-256'
  x: string
  y: string
  d: string
}

export async function generateDPoPKey(): Promise<DPoPKey> {
  const subtle = globalThis.crypto.subtle
  const pair = await subtle.generateKey(ALGORITHM, true, ['sign', 'verify'])
  const jwk = await subtle.exportKey('jwk', pair.privateKey) as Record<string, unknown>
  return {
    kty: 'EC',
    crv: 'P-256',
    x: String(jwk.x),
    y: String(jwk.y),
    d: String(jwk.d),
  }
}

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export async function dpopProof(input: {
  key: DPoPKey
  url: string
  jti: string
  iat: number
  nonce?: string
}): Promise<string> {
  const subtle = globalThis.crypto.subtle
  const url = new URL(input.url)
  const jwk = { kty: input.key.kty, crv: input.key.crv, x: input.key.x, y: input.key.y }
  const claims = {
    jti: input.jti,
    htm: 'POST',
    htu: `${url.origin}${url.pathname}`,
    iat: input.iat,
    ...(input.nonce ? { nonce: input.nonce } : {}),
  }
  const signing = `${b64url({ typ: 'dpop+jwt', alg: 'ES256', jwk })}.${b64url(claims)}`
  const signer = await subtle.importKey('jwk', input.key as unknown as JsonWebKey, ALGORITHM, false, ['sign'])
  const signature = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signer,
    new TextEncoder().encode(signing),
  )
  return `${signing}.${Buffer.from(signature).toString('base64url')}`
}

export function randomJti(): string {
  return randomBytes(24).toString('base64url')
}
