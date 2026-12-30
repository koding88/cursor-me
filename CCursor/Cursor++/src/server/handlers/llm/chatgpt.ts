/**
 * OpenAI ChatGPT token-sharing provider (Responses API).
 * Uses the OAuth access token stored by the ChatGPT sign-in flow plus Codex-compatible session headers.
 */
import { randomUUID } from 'node:crypto'
import type { ProviderEntry } from '../../data/defaults'
import { CLOUD_PROVIDER_BASE_URLS } from '../../cloud/constants'
import { getValidCredential, refreshChatGPTCredential } from '../../cloud/auth'
import { OpenAIResponsesProvider } from './openai-responses'
import type { LLMProvider, LLMStreamEvent, LLMStreamRequest } from './types'

function isUnauthorized(error: unknown): boolean {
  const e = error as any
  return e?.status === 401 || /401|unauthorized/i.test(String(e?.message ?? ''))
}

export class ChatGPTProvider implements LLMProvider {
  readonly name = 'chatgpt'

  constructor(private readonly entry: ProviderEntry) {}

  async *stream(request: LLMStreamRequest): AsyncGenerator<LLMStreamEvent> {
    let cred = await getValidCredential('chatgpt')
    let sessionId = request.conversationId || randomUUID()
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers = {
        ...(this.entry.headers ?? {}),
        'session-id': sessionId,
        'thread-id': sessionId,
        'x-client-request-id': sessionId,
      }
      const provider = new OpenAIResponsesProvider({
        id: '__chatgpt_stream__',
        name: 'ChatGPT',
        type: 'openai-responses',
        baseUrl: CLOUD_PROVIDER_BASE_URLS.chatgpt,
        auth: { kind: 'apiKey', value: cred.accessToken },
        headers,
        models: [],
      }, {
        defaultHeaders: headers,
        compressBody: true,
      })
      let yielded = false
      try {
        for await (const event of provider.stream(request)) {
          yielded = true
          yield event
        }
        return
      }
      catch (error) {
        if (attempt === 0 && !yielded && isUnauthorized(error)) {
          cred = await refreshChatGPTCredential(cred)
          continue
        }
        throw error
      }
    }
  }
}
