// language: TypeScript, file: src/server/handlers/llm/ollama-cloud.ts, target: Cursor++ BYOK server (Node)
/**
 * Ollama Cloud provider — OpenAI-compatible Chat Completions at https://ollama.com/v1,
 * authenticated with the API key saved by the Ollama Cloud connect flow.
 */
import type { ProviderEntry } from '../../data/defaults'
import { version as APP_VERSION } from '../../../../package.json'
import { CLOUD_PROVIDER_BASE_URLS } from '../../cloud/constants'
import { getValidCredential } from '../../cloud/auth'
import { OpenAIChatProvider } from './openai-chat'
import type { LLMProvider, LLMStreamEvent, LLMStreamRequest } from './types'

const APP_UA = `Cursor++/${APP_VERSION}`

export class OllamaCloudProvider implements LLMProvider {
  readonly name = 'ollama-cloud'

  constructor(private readonly entry: ProviderEntry) {}

  async *stream(request: LLMStreamRequest): AsyncGenerator<LLMStreamEvent> {
    const cred = await getValidCredential('ollama-cloud')
    const provider = new OpenAIChatProvider({
      id: '__ollama_cloud_stream__',
      name: 'Ollama Cloud',
      type: 'openai-chat',
      baseUrl: CLOUD_PROVIDER_BASE_URLS['ollama-cloud'],
      auth: { kind: 'apiKey', value: cred.accessToken },
      headers: {
        ...(this.entry.headers ?? {}),
        'User-Agent': APP_UA,
      },
      models: [],
    })
    for await (const event of provider.stream(request))
      yield event
  }
}
