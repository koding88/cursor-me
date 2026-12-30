import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_GROUPS_SCRIPT } from './model-groups.js';

test('model groups enhancer reads /ccursor/model-groups and groups settings rows', () => {
  assert.ok(MODEL_GROUPS_SCRIPT.includes('/ccursor/model-groups'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('data-settings-model-item'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('data-ccursor-model-group'));
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('__MODEL_GROUP_BRANDS__'));
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('`'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('createElementNS'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('Add Custom Model'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('API Keys'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('ccursor.modelGroups.expanded.v1'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('aria-expanded'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('toggleGroup'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('Enable all'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('Disable all'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('data-ccursor-model-bulk'));
});

test('model groups enhancer builds DOM nodes without innerHTML (Trusted Types safe)', () => {
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('innerHTML'));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('createElement('));
  assert.ok(MODEL_GROUPS_SCRIPT.includes('textContent'));
});
