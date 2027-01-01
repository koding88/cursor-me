import type { LLMUsage } from '../../../handlers/llm/types'
import type { JsonObject } from './types'
import { num, obj, str } from '../../../handlers/agent/toolkit/results/shared'

export { num, obj, str }

export function list(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.map(obj) : []
}

/** Tool output as text, from a plain string or a list of content blocks. */
export function contentText(value: unknown): string {
  if (typeof value === 'string')
    return value
  return list(value)
    .map(block => block.type === 'image' ? '[image]' : str(block.text))
    .filter(Boolean)
    .join('\n')
}

/** First usable message in an error of unknown shape. */
export function errorText(value: unknown, fallback: string): string {
  if (typeof value === 'string')
    return value || fallback
  const error = obj(value)
  return str(error.message) || str(obj(error.error).message) || str(error.error) || fallback
}

/** `inputTokens` excludes cached tokens here, as in Anthropic's usage. */
export function toUsage(inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number): LLMUsage {
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    promptTokens: inputTokens + cacheReadTokens + cacheWriteTokens,
  }
}
