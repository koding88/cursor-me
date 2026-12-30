/**
 * Voice input audio worklet asset.
 *
 * Cursor's workbench loads `out/vs/workbench/contrib/composer/browser/voice/voice-processor.js`
 * for the composer voice input (AudioWorklet). Some 3.36.x packages ship without that file, so
 * AudioWorklet.addModule() fails and (on Chromium 150) the deprecated ScriptProcessor fallback is
 * unavailable. Install the minimal PCM16 processor when the asset is missing.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export const VOICE_PROCESSOR_MARKER = '/* cursor-byok voice-processor */';

export const VOICE_PROCESSOR_SOURCE = `${VOICE_PROCESSOR_MARKER}
class VoiceProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0)
      return true;
    const channel = input[0];
    if (!channel)
      return true;
    const pcm = new Int16Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      const sample = Math.max(-1, Math.min(1, channel[i]));
      pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    }
    this.port.postMessage(pcm.buffer, [pcm.buffer]);
    return true;
  }
}
registerProcessor('voice-processor', VoiceProcessor);
`;

export function getVoiceProcessorPath(paths) {
  return join(paths.appRoot, 'out', 'vs', 'workbench', 'contrib', 'composer', 'browser', 'voice', 'voice-processor.js');
}

export function inspectVoiceProcessor(paths) {
  const path = getVoiceProcessorPath(paths);
  return { path, present: existsSync(path) };
}

export function patchVoiceProcessor(paths, log) {
  const path = getVoiceProcessorPath(paths);
  if (existsSync(path)) {
    const current = readFileSync(path, 'utf-8');
    if (!current.includes(VOICE_PROCESSOR_MARKER)) {
      log?.(`  [voice] voice-processor.js already present, keeping it`);
      return false;
    }
    return false;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, VOICE_PROCESSOR_SOURCE, 'utf-8');
  log?.(`  [voice] installed audio worklet: ${path}`);
  return true;
}

export function removeVoiceProcessor(paths, log) {
  const path = getVoiceProcessorPath(paths);
  if (!existsSync(path))
    return false;
  try {
    if (readFileSync(path, 'utf-8').includes(VOICE_PROCESSOR_MARKER)) {
      unlinkSync(path);
      log?.(`  [voice] removed audio worklet: ${path}`);
      return true;
    }
  }
  catch {}
  return false;
}
