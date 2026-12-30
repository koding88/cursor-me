/**
 * OAuth credentials for cloud subscription providers (~/.ccursor/credentials.json, mode 0600).
 *
 * Tokens never leave the local extension host / BYOK server. The panel only receives sanitized
 * connection status fields (account, expiry, metadata without secrets).
 */
import type { CloudProviderType } from '../data/defaults'
import { chmodSync, existsSync } from 'node:fs'
import { logger } from '../logger'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { getCredentialsFilePath } from './paths'

export interface CloudCredential {
  provider: CloudProviderType
  accessToken: string
  refreshToken?: string
  /** Unix ms expiry; 0/undefined = non-expiring (GitHub device token) */
  expiresAt?: number
  account?: {
    email?: string
    login?: string
    name?: string
  }
  metadata?: Record<string, any>
  updatedAt: number
}

interface CredentialsFile {
  $schemaVersion: number
  credentials: Partial<Record<CloudProviderType, CloudCredential>>
}

export interface CloudCredentialStatus {
  connected: boolean
  account?: CloudCredential['account']
  expiresAt?: number
  updatedAt?: number
  method?: string
}

let cache: CredentialsFile | null = null

function readFile(): CredentialsFile {
  if (!existsSync(getCredentialsFilePath()))
    return { $schemaVersion: 1, credentials: {} }
  const loaded = readJsonOrNull<Partial<CredentialsFile>>(getCredentialsFilePath())
  if (!loaded || typeof loaded !== 'object' || typeof loaded.credentials !== 'object' || !loaded.credentials)
    return { $schemaVersion: 1, credentials: {} }
  return { $schemaVersion: loaded.$schemaVersion ?? 1, credentials: { ...loaded.credentials } }
}

function load(): CredentialsFile {
  if (!cache)
    cache = readFile()
  return cache
}

function persist(): void {
  if (!cache)
    return
  const path = getCredentialsFilePath()
  try {
    writeJsonAtomic(path, cache)
    try {
      chmodSync(path, 0o600)
    }
    catch {
      // best-effort on filesystems without POSIX permissions
    }
  }
  catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[CLOUD] failed to persist credentials')
  }
}

export function getCredential(provider: CloudProviderType): CloudCredential | null {
  return load().credentials[provider] ?? null
}

export function saveCredential(credential: CloudCredential): CloudCredential {
  const saved: CloudCredential = { ...credential, updatedAt: Date.now() }
  const next = load()
  next.credentials[credential.provider] = saved
  cache = next
  persist()
  return saved
}

export function deleteCredential(provider: CloudProviderType): void {
  const next = load()
  if (!next.credentials[provider])
    return
  delete next.credentials[provider]
  cache = next
  persist()
}

export function getCredentialStatuses(): Record<CloudProviderType, CloudCredentialStatus> {
  const credentials = load().credentials
  const out = {} as Record<CloudProviderType, CloudCredentialStatus>
  for (const provider of ['claude-agent', 'chatgpt', 'google-ai-plan', 'github-copilot', 'ollama-cloud'] as CloudProviderType[]) {
    const c = credentials[provider]
    out[provider] = c
      ? {
          connected: true,
          ...(c.account ? { account: c.account } : {}),
          ...(c.expiresAt ? { expiresAt: c.expiresAt } : {}),
          updatedAt: c.updatedAt,
          method: 'oauth',
        }
      : { connected: false }
  }
  return out
}

export function resetCredentialsCacheForTests(): void {
  cache = null
}
