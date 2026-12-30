/**
 * Local text-to-speech for Settings → Voice previews (and any AiService.TextToSpeech call).
 * Uses the macOS `say` command to synthesize a WAV file; no official Cursor backend needed.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ErrorDetails_Error } from '../../gen/aiserver_v1_shared_pb'
import { makeByokConnectError } from '../errors'
import { logger } from '../../logger'

const execFileAsync = promisify(execFile)
const MAX_TEXT_LENGTH = 5000

interface SayVoice {
  name: string
  locale: string
}

let cachedVoices: SayVoice[] | null = null

async function listMacVoices(): Promise<SayVoice[]> {
  if (cachedVoices)
    return cachedVoices
  const { stdout } = await execFileAsync('say', ['-v', '?'], { timeout: 5000 })
  const voices: SayVoice[] = []
  for (const line of stdout.split('\n')) {
    const beforeHash = (line.includes('#') ? line.slice(0, line.indexOf('#')) : line).trim()
    if (!beforeHash)
      continue
    const parts = beforeHash.split(/\s+/)
    const locale = parts.pop() ?? ''
    const name = parts.join(' ').trim()
    if (name && /^[a-z]{2}[_-][A-Za-z]{2}$/.test(locale))
      voices.push({ name, locale })
  }
  cachedVoices = voices
  return voices
}

export function pickSayVoice(voices: SayVoice[], voiceId: string | undefined, language: string | undefined): string | undefined {
  if (!voiceId?.trim() || voices.length === 0)
    return undefined
  const lang = (language ?? '').trim().toLowerCase()
  let pool = voices
  if (lang && lang !== 'auto') {
    const prefix = lang.split(/[-_]/)[0]
    const matching = voices.filter(v => v.locale.toLowerCase().replace('-', '_').startsWith(`${prefix}_`))
    if (matching.length > 0)
      pool = matching
  }
  let hash = 0
  for (const ch of voiceId.trim())
    hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0
  return pool[hash % pool.length]?.name
}

function ttsError(detail: string, cause?: unknown) {
  return makeByokConnectError({
    errorCode: ErrorDetails_Error.CUSTOM,
    title: 'Text-to-speech failed',
    detail,
    isRetryable: false,
    additionalInfo: { backend: 'macos-say' },
    ...(cause instanceof Error ? { cause } : {}),
  })
}

export interface SynthesizeSpeechInput {
  text: string
  voiceId?: string
  language?: string
  speed?: number
}

export interface SynthesizedSpeech {
  audio: Uint8Array
  mimeType: string
  elapsedMs: number
}

export async function synthesizeSpeech(input: SynthesizeSpeechInput): Promise<SynthesizedSpeech> {
  const text = input.text?.trim()
  if (!text)
    throw ttsError('No text to synthesize.')
  if (process.platform !== 'darwin')
    throw ttsError('Local voice preview is only available on macOS.')

  const voices = await listMacVoices().catch(() => [] as SayVoice[])
  const voice = pickSayVoice(voices, input.voiceId, input.language)
  const speed = Number.isFinite(input.speed) && input.speed && input.speed > 0
    ? Math.min(2.5, Math.max(0.5, input.speed))
    : 1
  const rate = Math.max(90, Math.min(420, Math.round(180 * speed)))
  const file = join(tmpdir(), `cursor-byok-tts-${randomUUID()}.wav`)
  const args = ['-o', file, '--data-format=LEI16@22050', '-r', String(rate)]
  if (voice)
    args.push('-v', voice)
  args.push('--', text.slice(0, MAX_TEXT_LENGTH))

  const startedAt = Date.now()
  try {
    await execFileAsync('say', args, { timeout: 20_000 })
    const buffer = await readFile(file)
    if (buffer.length === 0)
      throw new Error('say returned empty audio')
    return { audio: new Uint8Array(buffer), mimeType: 'audio/wav', elapsedMs: Date.now() - startedAt }
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn({ error: message }, '[TTS] local say synthesis failed')
    throw ttsError(message, error)
  }
  finally {
    await unlink(file).catch(() => {})
  }
}
