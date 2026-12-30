# Voice Input bug note (deferred)

Status: **open — fix later** (temporary workarounds already committed).

## Symptom
- Cursor composer Voice Input (mic button / `⌘⇧Space`): partial transcript appears while speaking, then after stopping the mic the UI spins for a few seconds and the text disappears.
- Voice chat (realtime waveform button) works; it uses Cursor's official realtime voice backend, not BYOK.

## Evidence
- Logs: `StreamStt` opens to `api2.cursor.sh`, then is cancelled by abort after ~8-13s; no server error is logged before the cancellation.
- Original Cursor 3.36.19 DMG was missing `out/vs/workbench/contrib/composer/browser/voice/voice-processor.js`; `main.log` showed `vscode-file: Failed to read .../voice/voice-processor.js`.
- Workbench has two dictation implementations: legacy `voice-inserter` (`vng`/`Tng`) and the current voice-node composer path (`mMm`/`vMm`, `$appendVoiceNode` / `$releaseDictatedNodes`).

## Temporary fixes already applied (installer)
- `patch-voice-processor.js`: installs a local AudioWorklet PCM16 processor when Cursor's asset is missing.
- `voice-input-fix.js` (hook `rev15`/`rev16`):
  - keeps dictated text when a final transcript equals the streamed partial (`__byokVoiceFinalFix`)
  - skips restoring the pre-recording editor snapshot on voice error (`__byokVoiceKeepPartial`)
- Both patches are present in desktop + glass workbench, and worklet file exists, but the text still disappears on Cursor 3.36.19.

## Next investigation
1. Capture `StreamStt` response messages (`stream_out` / `stream_end` / `stream_err`) through local hook collector (port 14800, CORS enabled) or temporary console logs, to see whether server sends `kind=final` / empty text or stream error.
2. Instrument `mMm.commit` and `vMm` `onStateChanged` to log status/kind/text and dictated-node state around stop → idle/error.
3. Check remaining transcript-clearing paths: voice-node release/discard, editor state restore elsewhere, or `StreamStt` protocol mismatch.
