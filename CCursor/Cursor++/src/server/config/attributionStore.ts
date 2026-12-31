/**
 * BYOK attribution text for Agent commits and pull requests.
 *
 * Enabled/disabled by the client's Attribution switches (sent in requestContext
 * as commitAttributionMessage / prAttributionMessage). This file stores only
 * optional custom text:
 *   ~/.ccursor/attribution.json → { commitText?, prText? }
 * Empty fields fall back to the coding model's display name:
 *   commit → "Co-Authored-By: <model name>"
 *   PR/MR  → "Made with <model name>"
 */
import { join } from 'node:path'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { getCcursorDir } from './paths'

export const ATTRIBUTION_FILE_NAME = 'attribution.json'

export function getAttributionFilePath(): string {
  return join(getCcursorDir(), ATTRIBUTION_FILE_NAME)
}

interface AttributionFile {
  $schemaVersion?: number
  commitText?: string
  prText?: string
}

function readAttributionFile(): AttributionFile {
  const loaded = readJsonOrNull<AttributionFile>(getAttributionFilePath())
  return loaded && typeof loaded === 'object' ? loaded : {}
}

export interface AttributionConfig {
  commitText: string
  prText: string
  defaults: {
    commit: string
    pr: string
  }
}

/** Provider-specific no-reply email used in the default Co-Authored-By trailer (Claude Code style). */
export function defaultAttributionEmail(providerType: string | undefined, apiModel: string | undefined, baseUrl?: string): string {
  const type = (providerType || '').toLowerCase()
  const model = (apiModel || '').toLowerCase()
  if (type === 'claude-agent' || type === 'anthropic' || model.startsWith('claude'))
    return 'noreply@anthropic.com'
  if (type === 'ollama-cloud')
    return 'noreply@ollama.com'
  if (type === 'chatgpt' || model.startsWith('gpt-') || model.startsWith('gpt4') || model.startsWith('o1') || model.startsWith('o3') || model.startsWith('o4'))
    return 'noreply@openai.com'
  if (type === 'gemini' || type === 'google-ai-plan' || model.startsWith('gemini'))
    return 'noreply@google.com'
  if (type === 'github-copilot')
    return 'noreply@github.com'
  if (baseUrl) {
    try {
      const host = new URL(baseUrl).hostname.replace(/^api\./i, '')
      if (host && host !== 'localhost' && host !== '127.0.0.1' && host.includes('.'))
        return `noreply@${host}`
    }
    catch {}
  }
  return 'noreply@localhost'
}

export function getAttributionConfig(): AttributionConfig {
  const loaded = readAttributionFile()
  return {
    commitText: typeof loaded.commitText === 'string' ? loaded.commitText.trim() : '',
    prText: typeof loaded.prText === 'string' ? loaded.prText.trim() : '',
    defaults: {
      commit: 'Co-Authored-By: <model name> <noreply@provider>',
      pr: 'Made with <model name>',
    },
  }
}

export async function setAttributionConfig(input: { commitText?: string, prText?: string }): Promise<void> {
  const commitText = typeof input.commitText === 'string' ? input.commitText.trim() : ''
  const prText = typeof input.prText === 'string' ? input.prText.trim() : ''
  writeJsonAtomic(getAttributionFilePath(), {
    $schemaVersion: 1,
    ...(commitText ? { commitText } : {}),
    ...(prText ? { prText } : {}),
  })
}

/** Effective commit trailer line for a given model display name and provider email. */
export function resolveCommitTrailer(config: AttributionConfig, modelName: string, defaultEmail = 'noreply@localhost'): string {
  const custom = config.commitText.trim()
  if (custom)
    return /^co-authored-by\s*:/i.test(custom) ? custom : `Co-Authored-By: ${custom}`
  return `Co-Authored-By: ${modelName} <${defaultEmail}>`
}

/** Effective PR/MR description line for a given model display name. */
export function resolvePrAttribution(config: AttributionConfig, modelName: string): string {
  return config.prText.trim() || `Made with ${modelName}`
}
