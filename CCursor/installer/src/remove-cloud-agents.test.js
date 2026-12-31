import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REMOVE_CLOUD_AGENTS_SCRIPT } from './remove-cloud-agents.js';

test('remove cloud agents enhancer hides Settings nav entry and page', () => {
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('__ccursorRemoveCloudAgents'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('Cloud Agents'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('Voice'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('Developer'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('hideNetworkSection'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('HTTP Compatibility Mode'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('Network Diagnostics'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('data-component="glass-settings-tab"'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('data-ccursor-cloud-agents-hidden'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('General'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('Coordinator effort'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('hideProjectsSection'));
  assert.ok(!REMOVE_CLOUD_AGENTS_SCRIPT.includes('`'));
});

test('remove cloud agents enhancer is Trusted Types safe', () => {
  assert.ok(!REMOVE_CLOUD_AGENTS_SCRIPT.includes('innerHTML'));
  assert.ok(REMOVE_CLOUD_AGENTS_SCRIPT.includes('textContent'));
});
