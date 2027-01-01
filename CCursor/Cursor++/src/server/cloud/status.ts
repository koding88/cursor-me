import type { CloudCredentialStatus } from '../config/credentialsStore'
import type { CloudProviderType, ProviderEntry } from '../data/defaults'
import type { ClaudeAuthStatus } from './claudeAgent'
import type { QuotaSnapshot } from './quota'
import { getCredentialStatuses } from '../config/credentialsStore'
import { loadProviders } from '../config/providersStore'
import { CLAUDE_AGENT_ENTRY_ID, getClaudeAgentStatus } from './claudeAgent'

/**
 * Whether Claude Agent is active in Cursor++.
 *
 * Claude Agent has no saved credential: its login lives in the `claude` CLI, which
 * disconnecting from Cursor++ does not touch. The provider entry in providers.json
 * is therefore the record of whether the user has Claude Agent connected here.
 */
export function hasClaudeAgentEntry(providers: readonly Pick<ProviderEntry, 'id' | 'type'>[]): boolean {
  return providers.some(p => p.id === CLAUDE_AGENT_ENTRY_ID || p.type === 'claude-agent')
}

/** Cloud subscription statuses shown in the panel/settings state. */
export function getCloudStatuses(
  providers: readonly Pick<ProviderEntry, 'id' | 'type'>[] = loadProviders().providers,
  claudeStatus: ClaudeAuthStatus = getClaudeAgentStatus(),
): Record<CloudProviderType, CloudCredentialStatus> {
  const statuses = getCredentialStatuses()
  statuses['claude-agent'] = {
    ...claudeStatus,
    connected: claudeStatus.connected && hasClaudeAgentEntry(providers),
  }
  return statuses
}

/** Clear quota snapshots for subscriptions that are not connected in Cursor++. */
export function maskDisconnectedQuota(
  snapshot: QuotaSnapshot,
  statuses: Record<CloudProviderType, CloudCredentialStatus>,
): QuotaSnapshot {
  const providers = { ...snapshot.providers }
  for (const key of ['claude-agent', 'chatgpt', 'ollama-cloud'] as const) {
    if (!statuses[key]?.connected && providers[key]?.connected)
      providers[key] = { connected: false, windows: [], updatedAt: snapshot.updatedAt }
  }
  return { ...snapshot, providers }
}
