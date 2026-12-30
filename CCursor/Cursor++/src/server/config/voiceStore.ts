/**
 * Local voice preferences (~/.ccursor/voice-settings.json).
 * Keeps Settings → Voice working in BYOK mode without calling the official backend.
 */
import { join } from 'node:path'
import { readJsonOrNull, writeJsonAtomic } from './atomic'
import { getCcursorDir } from './paths'

const VOICE_SETTINGS_FILE_NAME = 'voice-settings.json'
export const DEFAULT_REALTIME_VOICE_ID = 'ara'

interface VoiceSettingsFile {
  $schemaVersion?: number
  voiceId?: string
  voiceChatEnabled?: boolean
}

function getVoiceSettingsFilePath(): string {
  return join(getCcursorDir(), VOICE_SETTINGS_FILE_NAME)
}

function readVoiceSettings(): VoiceSettingsFile {
  const loaded = readJsonOrNull<VoiceSettingsFile>(getVoiceSettingsFilePath())
  return loaded && typeof loaded === 'object' ? loaded : {}
}

function writeVoiceSettings(patch: VoiceSettingsFile): void {
  const current = readVoiceSettings()
  const voiceId = patch.voiceId !== undefined ? patch.voiceId : current.voiceId
  const voiceChatEnabled = patch.voiceChatEnabled !== undefined ? patch.voiceChatEnabled : current.voiceChatEnabled
  writeJsonAtomic(getVoiceSettingsFilePath(), {
    $schemaVersion: 1,
    ...(voiceId ? { voiceId } : {}),
    ...(voiceChatEnabled !== undefined ? { voiceChatEnabled } : {}),
  })
}

export function getRealtimeVoiceId(): string {
  const voiceId = typeof readVoiceSettings().voiceId === 'string' ? readVoiceSettings().voiceId!.trim() : ''
  return voiceId || DEFAULT_REALTIME_VOICE_ID
}

export async function setRealtimeVoiceId(voiceId: string): Promise<void> {
  const trimmed = voiceId.trim()
  if (!trimmed)
    return
  writeVoiceSettings({ voiceId: trimmed })
}

/** Voice chat is on unless the user turned it off locally. */
export function isVoiceChatEnabled(): boolean {
  return readVoiceSettings().voiceChatEnabled !== false
}

export async function setVoiceChatEnabled(enabled: boolean): Promise<void> {
  writeVoiceSettings({ voiceChatEnabled: enabled })
}
