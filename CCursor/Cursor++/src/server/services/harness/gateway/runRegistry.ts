/**
 * Per-turn gateway runs, keyed by the random token embedded in the harness's base URL.
 *
 * The harness runner registers a token before launching the CLI, reads usage once the process has
 * exited, then unregisters it (which also drops the recorded usage).
 */
import type { LLMUsage } from '../../../handlers/llm/types'
import type { GatewayRunConfig, GatewayUsageSnapshot, GatewayUsageTotals } from './types'

interface GatewayRun {
  config: GatewayRunConfig
  last: LLMUsage | null
  total: GatewayUsageTotals
}

const runs = new Map<string, GatewayRun>()

function emptyTotals(): GatewayUsageTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 0 }
}

export function registerGatewayRun(token: string, config: GatewayRunConfig): void {
  if (!token)
    throw new Error('Harness gateway token must not be empty')
  runs.set(token, { config: { ...config }, last: null, total: emptyTotals() })
}

export function unregisterGatewayRun(token: string): void {
  runs.delete(token)
}

export function getGatewayRun(token: string): GatewayRunConfig | undefined {
  return runs.get(token)?.config
}

/** No-op for unknown tokens: a request can still be finishing after its run was unregistered. */
export function recordGatewayUsage(token: string, usage: LLMUsage): void {
  const run = runs.get(token)
  if (!run)
    return
  run.last = { ...usage }
  run.total.inputTokens += usage.inputTokens
  run.total.outputTokens += usage.outputTokens
  run.total.cacheReadTokens += usage.cacheReadTokens ?? 0
  run.total.cacheWriteTokens += usage.cacheWriteTokens ?? 0
  run.total.calls += 1
}

/** Snapshot copy; zeros for unknown tokens. */
export function getGatewayUsage(token: string): GatewayUsageSnapshot {
  const run = runs.get(token)
  return {
    last: run?.last ? { ...run.last } : null,
    total: run ? { ...run.total } : emptyTotals(),
  }
}

export function resetGatewayForTests(): void {
  runs.clear()
}
