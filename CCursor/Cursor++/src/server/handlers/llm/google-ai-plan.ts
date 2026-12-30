/**
 * Google AI Ultra plan provider — Gemini Interactions streaming API with per-user quota.
 * Mirrors OpenCode's google-ai-plan integration: OAuth access token as Bearer, no API key,
 * POST /v1beta/interactions:createPerUserQuota.
 */
import { version as APP_VERSION } from '../../../../package.json'
import type { ProviderEntry } from '../../data/defaults'
import { getValidCredential, refreshGoogleCredential } from '../../cloud/auth'
import { createTransformDiagnostics, transformMessages } from './transformMessages'
import { logger } from '../../logger'
import type { LLMContentBlock, LLMMessage, LLMProvider, LLMStreamEvent, LLMStreamRequest } from './types'

const APP_UA = `cursor2plus/${APP_VERSION}`
const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota'

function textOf(content: string | LLMContentBlock[]): string {
  if (typeof content === 'string')
    return content
  return content.filter((b): b is Extract<LLMContentBlock, { type: 'text' }> => b.type === 'text').map(b => b.text).join('\n')
}

function mapThinkingLevel(level?: string): 'minimal' | 'low' | 'medium' | 'high' | undefined {
  switch (level) {
    case 'minimal': return 'minimal'
    case 'low': return 'low'
    case 'medium': return 'medium'
    case 'high':
    case 'xhigh':
    case 'max':
      return 'high'
    default:
      return undefined
  }
}

function buildGoogleInteractionsBody(request: LLMStreamRequest, messages: LLMMessage[]): Record<string, any> {
  const input: any[] = []
  const systemTexts: string[] = []
  for (const message of messages) {
    if (message.role === 'system') {
      const text = textOf(message.content)
      if (text)
        systemTexts.push(text)
      continue
    }
    if (message.role === 'user') {
      const blocks: LLMContentBlock[] = typeof message.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : message.content
      const content: any[] = []
      for (const block of blocks) {
        if (block.type === 'text' && block.text)
          content.push({ type: 'text', text: block.text })
        else if (block.type === 'image')
          content.push({ type: 'image', data: block.data, mime_type: block.mimeType })
      }
      if (content.length > 0)
        input.push({ type: 'user_input', content })
      continue
    }
    if (message.role === 'assistant') {
      const blocks: LLMContentBlock[] = typeof message.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : message.content
      let modelContent: any[] = []
      const flushText = () => {
        if (modelContent.length > 0) {
          input.push({ type: 'model_output', content: modelContent })
          modelContent = []
        }
      }
      for (const block of blocks) {
        if (block.type === 'text' && block.text) {
          modelContent.push({ type: 'text', text: block.text })
        }
        else if (block.type === 'thinking') {
          flushText()
          input.push({
            type: 'thought',
            ...(block.text ? { summary: [{ type: 'text', text: block.text }] } : {}),
            ...(block.signature ? { signature: block.signature } : {}),
          })
        }
        else if (block.type === 'tool_use') {
          flushText()
          input.push({
            type: 'function_call',
            id: block.id,
            name: block.name,
            arguments: block.input ?? {},
            signature: 'skip_thought_signature_validator',
          })
        }
      }
      flushText()
      continue
    }
    if (message.role === 'tool') {
      if (typeof message.content === 'string') {
        input.push({
          type: 'function_result',
          call_id: message.toolCallId || '',
          name: message.toolName || 'tool',
          result: { text: message.content },
          ...(message.isError ? { is_error: true } : {}),
        })
      }
      else {
        for (const block of message.content) {
          if (block.type !== 'tool_result')
            continue
          input.push({
            type: 'function_result',
            call_id: block.toolUseId || message.toolCallId || '',
            name: block.toolName || message.toolName || 'tool',
            result: { text: block.content },
            ...(block.isError || message.isError ? { is_error: true } : {}),
          })
        }
      }
    }
  }

  const tools = (request.tools ?? []).map(tool => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
  }))
  const generationConfig: Record<string, any> = {}
  if (request.maxTokens !== undefined)
    generationConfig.max_output_tokens = request.maxTokens
  let thinkingLevel: string | undefined
  if (request.thinking) {
    thinkingLevel = mapThinkingLevel(request.thinkingLevel)
    if (!thinkingLevel) {
      const budget = request.thinkingBudgetTokens
      thinkingLevel = budget !== undefined
        ? budget < 2048 ? 'low' : budget < 8192 ? 'medium' : 'high'
        : 'medium'
    }
  }
  else if (request.thinkingLevel) {
    thinkingLevel = mapThinkingLevel(request.thinkingLevel)
  }
  if (thinkingLevel)
    generationConfig.thinking_level = thinkingLevel
  generationConfig.thinking_summaries = 'auto'
  if (tools.length > 0)
    generationConfig.tool_choice = 'auto'

  return {
    model: request.model,
    input,
    stream: true,
    store: false,
    ...(systemTexts.length > 0 ? { system_instruction: systemTexts.join('\n\n') } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    generation_config: generationConfig,
  }
}

async function* readSseEvents(response: Response): AsyncGenerator<any> {
  const reader = response.body?.getReader()
  if (!reader)
    return
  const decoder = new TextDecoder()
  let buffer = ''
  const emitBlocks = function* (blocks: string[]): Generator<any> {
    for (const block of blocks) {
      if (!block.trim())
        continue
      const dataLines = block
        .split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart())
      if (dataLines.length === 0)
        continue
      const payload = dataLines.join('\n').trim()
      if (!payload || payload === '[DONE]')
        continue
      try {
        yield JSON.parse(payload)
      }
      catch {
        // Ignore malformed keepalive frames; the stream will fail on EOF if no terminal event arrives.
      }
    }
  }
  while (true) {
    const { done, value } = await reader.read()
    if (done)
      break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    yield * emitBlocks(parts)
  }
  buffer += decoder.decode()
  if (buffer.trim())
    yield * emitBlocks([buffer])
}

function parseErrorMessage(text: string): string {
  try {
    const json = JSON.parse(text)
    return String(json?.error?.message || json?.message || text)
  }
  catch {
    return text
  }
}

export class GoogleAIUltraProvider implements LLMProvider {
  readonly name = 'google-ai-plan'

  constructor(private readonly entry: ProviderEntry) {}

  async *stream(request: LLMStreamRequest): AsyncGenerator<LLMStreamEvent> {
    const diagnostics = createTransformDiagnostics('gemini', request.messages.length)
    const transformed = transformMessages(request.messages, 'gemini', diagnostics, request.model)
    if (diagnostics.idNormalizations > 0 || diagnostics.signedThinkingDowngraded > 0) {
      logger.debug({
        provider: 'google-ai-plan',
        model: request.model,
        ...diagnostics,
      }, '[HISTORY_REPAIR] provider conversation transformed')
    }
    const body = buildGoogleInteractionsBody(request, transformed)
    let cred = await getValidCredential('google-ai-plan')

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cred.accessToken}`,
          'User-Agent': APP_UA,
          'Accept': 'text/event-stream',
        },
        body: JSON.stringify(body),
      })
      if (response.status === 401 && attempt === 0) {
        cred = await refreshGoogleCredential(cred)
        continue
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`Google AI Ultra request failed (HTTP ${response.status}): ${parseErrorMessage(text).slice(0, 400)}`)
      }

      const active = new Map<number, {
        kind: 'thought' | 'model_output' | 'function_call' | string
        id?: string
        name?: string
        args?: string
        signature?: string
        finished?: boolean
      }>()
      let sawToolCalls = false
      let completed = false
      let latestUsage: any

      for await (const event of readSseEvents(response)) {
        switch (event?.event_type) {
          case 'step.start': {
            const step = event.step ?? {}
            const entry = {
              kind: step.type,
              id: step.id as string | undefined,
              name: step.name as string | undefined,
              args: '',
              signature: typeof step.signature === 'string' ? step.signature : undefined,
            }
            active.set(event.index, entry)
            if (step.type === 'thought') {
              for (const part of step.summary ?? []) {
                if (typeof part?.text === 'string' && part.text)
                  yield { type: 'thinking_delta', text: part.text }
              }
            }
            else if (step.type === 'model_output') {
              for (const part of step.content ?? []) {
                if (part?.type === 'text' && typeof part.text === 'string' && part.text)
                  yield { type: 'text_delta', text: part.text }
              }
            }
            else if (step.type === 'function_call') {
              const id = typeof step.id === 'string' && step.id ? step.id : `call_${event.index}`
              const name = typeof step.name === 'string' && step.name ? step.name : 'tool'
              entry.id = id
              entry.name = name
              const initial = step.arguments && typeof step.arguments === 'object' && Object.keys(step.arguments).length > 0
                ? JSON.stringify(step.arguments)
                : ''
              entry.args = initial
              sawToolCalls = true
              yield { type: 'tool_use_start', id, name }
              if (initial)
                yield { type: 'tool_use_delta', id, input: initial }
            }
            break
          }
          case 'step.delta': {
            const entry = active.get(event.index)
            const delta = event.delta ?? {}
            if (!entry)
              break
            if (delta.type === 'text' && entry.kind === 'model_output' && typeof delta.text === 'string')
              yield { type: 'text_delta', text: delta.text }
            else if (delta.type === 'thought_summary' && entry.kind === 'thought') {
              const text = delta.content?.text
              if (typeof text === 'string' && text)
                yield { type: 'thinking_delta', text }
            }
            else if (delta.type === 'thought_signature' && entry.kind === 'thought' && typeof delta.signature === 'string') {
              entry.signature = delta.signature
            }
            else if (delta.type === 'arguments_delta' && entry.kind === 'function_call' && typeof delta.arguments === 'string') {
              entry.args = (entry.args ?? '') + delta.arguments
              if (entry.id)
                yield { type: 'tool_use_delta', id: entry.id, input: delta.arguments }
            }
            break
          }
          case 'step.stop': {
            const entry = active.get(event.index)
            if (!entry)
              break
            if (entry.kind === 'thought') {
              yield { type: 'thinking_done', ...(entry.signature ? { signature: entry.signature } : {}) }
            }
            else if (entry.kind === 'function_call' && entry.id && !entry.finished) {
              entry.finished = true
              yield { type: 'tool_use_done', id: entry.id, ...(entry.args ? { arguments: entry.args } : {}) }
            }
            break
          }
          case 'interaction.status_update': {
            if (event.usage)
              latestUsage = event.usage
            break
          }
          case 'interaction.completed': {
            completed = true
            const interaction = event.interaction ?? {}
            if (event.usage)
              latestUsage = event.usage
            if (interaction.status === 'failed' || interaction.status === 'cancelled') {
              const messages = (interaction.errors ?? [])
                .map((e: any) => (typeof e?.message === 'string' ? e.message.trim() : ''))
                .filter(Boolean)
              throw new Error(`Google AI Ultra interaction ${interaction.status}${messages.length ? `: ${messages.join('; ')}` : ''}`)
            }
            for (const entry of active.values()) {
              if (entry.kind === 'function_call' && entry.id && !entry.finished) {
                entry.finished = true
                yield { type: 'tool_use_done', id: entry.id, ...(entry.args ? { arguments: entry.args } : {}) }
              }
            }
            const usage = interaction.usage ?? latestUsage ?? {}
            const inputTokens = Number(usage.total_input_tokens) || 0
            const outputTokens = Number(usage.total_output_tokens) || 0
            const cacheRead = Number(usage.total_cached_tokens) || 0
            yield {
              type: 'done',
              stopReason: sawToolCalls || interaction.status === 'requires_action'
                ? 'tool_use'
                : interaction.status === 'incomplete'
                  ? 'max_tokens'
                  : 'end_turn',
              usage: {
                inputTokens,
                outputTokens,
                ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
              },
            }
            return
          }
          case 'error': {
            const err = event.error
            const message = typeof err === 'string' ? err : (err?.message || JSON.stringify(err))
            throw new Error(`Google Interactions error: ${message}`)
          }
          default:
            break
        }
      }
      if (!completed)
        throw new Error('Google Interactions stream ended unexpectedly before interaction.completed')
    }
  }
}
