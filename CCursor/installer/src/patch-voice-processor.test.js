import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  VOICE_PROCESSOR_MARKER,
  getVoiceProcessorPath,
  inspectVoiceProcessor,
  patchVoiceProcessor,
  removeVoiceProcessor,
} from './patch-voice-processor.js';

test('installs the voice processor worklet when missing and removes only its own file', () => {
  const root = mkdtempSync(join(tmpdir(), 'ccursor-voice-test-'));
  const paths = { appRoot: root };
  try {
    assert.equal(inspectVoiceProcessor(paths).present, false);
    assert.equal(patchVoiceProcessor(paths), true);
    const file = getVoiceProcessorPath(paths);
    const source = readFileSync(file, 'utf-8');
    assert.ok(source.includes(VOICE_PROCESSOR_MARKER));
    assert.ok(source.includes("registerProcessor('voice-processor'"));
    assert.equal(inspectVoiceProcessor(paths).present, true);
    assert.equal(patchVoiceProcessor(paths), false);
    assert.equal(removeVoiceProcessor(paths), true);
    assert.equal(inspectVoiceProcessor(paths).present, false);
  }
  finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('never overwrites an existing official voice processor file', () => {
  const root = mkdtempSync(join(tmpdir(), 'ccursor-voice-test-'));
  const paths = { appRoot: root };
  try {
    const file = getVoiceProcessorPath(paths);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '// official worklet\n');
    assert.equal(patchVoiceProcessor(paths), false);
    assert.equal(readFileSync(file, 'utf-8'), '// official worklet\n');
    assert.equal(removeVoiceProcessor(paths), false);
  }
  finally {
    rmSync(root, { recursive: true, force: true });
  }
});
