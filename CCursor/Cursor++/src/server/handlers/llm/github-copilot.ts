/**
 * GitHub Copilot provider: one subscription token routed per model to Copilot's
 * Anthropic Messages, OpenAI Responses, or OpenAI Chat Completions endpoints.
 */
import { randomUUID } from 'node:crypto'
import { version as APP_VERSION } from '../../../../package.json'
import type { CustomProviderType, ProviderEntry } from '../../data/defaults'
import { CLOUD_PROVIDER_BASE_URLS } from '../../cloud/constants'
import { getValidCredential } from '../../cloud/auth'
import { resolveModelProtocol } from '../models/mapper'
import { AnthropicProvider } from './anthropic'
import { OpenAIChatProvider } from './openai-chat'
import { OpenAIResponsesProvider } from './openai-responses'
import type { LLMMessage, LLMProvider, LLMStreamEvent, LLMStreamRequest } from './types'

const APP_UA = `Cursor++/${APP_VERSION}`

function hasImageContent(messages: LLMMessage[]): boolean {
  for (const message of messages) {
    if (!Array.isArray(message.content))
      continue
    for (const block of message.content) {
      if (block.type === 'image')
        return true
    }
  }
  return false
}

function buildSynthesizedEntry(entry: ProviderEntry, protocol: CustomProviderType, token: string, root: string, request: LLMStreamRequest): ProviderEntry {
  const headers: Record<string, string> = {
    ...(entry.headers ?? {}),
    'User-Agent': APP_UA,
    'Openai-Intent': 'conversation-edits',
    'X-GitHub-Api-Version': '2026-08-01',
    'X-Interaction-Type': 'conversation-agent',
    'X-Interaction-Id': request.conversationId || randomUUID(),
    'x-initiator': 'agent',
    ...(hasImageContent(request.messages) ? { 'Copilot-Vision-Request': 'true' } : {}),
  }
  const openAIProtocol = protocol === 'anthropic' ? 'anthropic' : protocol
  return {
    id: `__copilot_${openAIProtocol}__`,
    name: 'GitHub Copilot',
    type: openAIProtocol,
    baseUrl: root,
    auth: openAIProtocol === 'anthropic'
      ? { kind: 'token', value: token }
      : { kind: 'apiKey', value: token },
    headers: protocol === 'anthropic' ? { ...headers, Authorization: `Bearer ${token}` } : headers,
    models: [],
  }
}

export class GitHubCopilotProvider implements LLMProvider {
  readonly name = 'github-copilot'

  constructor(private readonly entry: ProviderEntry) {}

  async *stream(request: LLMStreamRequest): AsyncGenerator<LLMStreamEvent> {
    const cred = await getValidCredential('github-copilot')
    const model = this.entry.models.find(m => m.apiModel === request.model)
    const protocol: CustomProviderType = model
      ? resolveModelProtocol(this.entry, model)
      : 'openai-chat'
    const root = (typeof cred.metadata?.apiEndpoint === 'string' && cred.metadata.apiEndpoint
      ? cred.metadata.apiEndpoint
      : CLOUD_PROVIDER_BASE_URLS['github-copilot']).replace(/\/+$/, '')
    const synth = buildSynthesizedEntry(this.entry, protocol, cred.accessToken, root, request)
    const provider: LLMProvider = protocol === 'anthropic'
      ? new AnthropicProvider(synth)
      : protocol === 'openai-responses'
        ? new OpenAIResponsesProvider(synth)
        : new OpenAIChatProvider(synth)
    for await (const event of provider.stream(request))
      yield event
  }
}
