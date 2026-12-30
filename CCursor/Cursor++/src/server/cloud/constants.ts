import type { CloudProviderType } from '../data/defaults'

/** Providers shown in the Cloud Subscriptions panel. Legacy Google/GitHub code stays unreachable. */
export const CLOUD_PROVIDERS: readonly CloudProviderType[] = ['claude-agent', 'chatgpt', 'ollama-cloud']

export const CLOUD_PROVIDER_ENTRY_IDS: Record<CloudProviderType, string> = {
  'claude-agent': 'cloud-claude-agent',
  'chatgpt': 'cloud-chatgpt',
  'google-ai-plan': 'cloud-google-ai-plan',
  'github-copilot': 'cloud-github-copilot',
  'ollama-cloud': 'cloud-ollama-cloud',
}

export const CLOUD_PROVIDER_NAMES: Record<CloudProviderType, string> = {
  'claude-agent': 'Claude Agent (Claude Code)',
  'chatgpt': 'ChatGPT (OpenAI)',
  'google-ai-plan': 'Google AI Ultra',
  'github-copilot': 'GitHub Copilot',
  'ollama-cloud': 'Ollama Cloud',
}

export const CLOUD_PROVIDER_BASE_URLS: Record<CloudProviderType, string> = {
  'claude-agent': '',
  'chatgpt': 'https://api.openai.com/v1',
  'google-ai-plan': 'https://generativelanguage.googleapis.com/v1beta',
  'github-copilot': 'https://api.githubcopilot.com',
  'ollama-cloud': 'https://ollama.com/v1',
}

export const OLLAMA_CLOUD_KEY_URL = 'https://ollama.com/settings/keys'

export function isCloudProviderType(type: string): type is CloudProviderType {
  return (CLOUD_PROVIDERS as readonly string[]).includes(type)
}
