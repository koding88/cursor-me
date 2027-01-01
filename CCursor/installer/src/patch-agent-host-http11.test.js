import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HTTP11_COMPAT_MARKER, forceDaemonHttp11Compat, forceEntryHttp11Compat } from './patch-agent-host.js';

/**
 * Route B: HTTP/1.1 must also be forced when RunInferenceSSE is BYOK-routed (not only RunSSE),
 * so the managed-local inference stream downgrades to RunInferenceSSE + BidiAppend. Old markers
 * (without the RunInferenceSSE trigger) are re-applied.
 */
const ENTRY_FIXTURE = 'function Gi(){const t=o.workspace.getConfiguration();return!0===t.get("cursor.general.disableHttp2")||!0===o.cursor.getCursorCreds()?.isolatedBackend?!0===t.get("cursor.general.disableHttp1SSE")?"http1.0":"http1.1":"http2"}';
const DAEMON_FIXTURE = 'function parseHttpCompatibility(value){if(value===void 0)return;let mode2=DAEMON_HTTP_COMPATIBILITY_MODES.find(known=>known===value);if(mode2===void 0)throw new Error(`bad`);return mode2}var x=1;function parseHttpCompatibility2(mode2){if(mode2===void 0||mode2===AgentHostHttpCompatibilityMode.UNSPECIFIED)return ok(void 0);return ok("http2")}';

test('entry compat triggers on RunInferenceSSE as well as RunSSE', () => {
  const patched = forceEntryHttp11Compat(ENTRY_FIXTURE);
  assert.equal(patched.patched, true);
  assert.ok(patched.source.includes('/agent.v1.AgentService/RunSSE'));
  assert.ok(patched.source.includes('/aiserver.v1.InferenceService/RunInferenceSSE'));
  assert.ok(patched.source.includes(HTTP11_COMPAT_MARKER));
  assert.equal(forceEntryHttp11Compat(patched.source).changed, false);
});

test('daemon compat triggers on RunInferenceSSE as well as RunSSE (both functions)', () => {
  const patched = forceDaemonHttp11Compat(DAEMON_FIXTURE);
  assert.equal(patched.patched, true);
  assert.ok(patched.source.includes('/aiserver.v1.InferenceService/RunInferenceSSE'));
  assert.equal(patched.source.split(HTTP11_COMPAT_MARKER).length - 1, 2);
  assert.equal(forceDaemonHttp11Compat(patched.source).changed, false);
});

test('re-applies an old v1 HTTP11 marker that only checked RunSSE', () => {
  const oldEntry = 'function Gi(){const t=o.workspace.getConfiguration();/*__byokHttp11Compat*/if(globalThis.__byokRpcRouted&&globalThis.__byokRpcRouted("/agent.v1.AgentService/RunSSE"))return"http1.1";return!0===t.get("cursor.general.disableHttp2")?"http1.1":"http2"}';
  const patched = forceEntryHttp11Compat(oldEntry);
  assert.equal(patched.changed, true, 'old marker is re-applied');
  assert.ok(patched.source.includes('/aiserver.v1.InferenceService/RunInferenceSSE'));
});
