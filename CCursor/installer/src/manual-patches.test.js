import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_PROFILE_MARKER, patchAuthProfileSource } from './patch-auth-profile.js';
import { HTTP11_COMPAT_MARKER, forceDaemonHttp11Compat, forceEntryHttp11Compat } from './patch-agent-host.js';

const AUTH_FIXTURE = 'class X { fetchAuthEndpoint(e,t){return fKv(this.requestService,e,t)} other(){} }';
const ENTRY_FIXTURE = 'function Gi(){const t=o.workspace.getConfiguration();return!0===t.get("cursor.general.disableHttp2")||!0===o.cursor.getCursorCreds()?.isolatedBackend?!0===t.get("cursor.general.disableHttp1SSE")?"http1.0":"http1.1":"http2"}';
const DAEMON_FIXTURE = 'function parseHttpCompatibility(value){if(value===void 0)return;let mode2=DAEMON_HTTP_COMPATIBILITY_MODES.find(known=>known===value);if(mode2===void 0)throw new Error(`--http-compatibility must be ${DAEMON_HTTP_COMPATIBILITY_MODES.join(", ")}, got ${value}`);return mode2}var x=1;function parseHttpCompatibility2(mode2){if(mode2===void 0||mode2===AgentHostHttpCompatibilityMode.UNSPECIFIED)return ok(void 0);return ok("http2")}';

test('routes account profile REST endpoints through local BYOK server, idempotently', () => {
  const patched = patchAuthProfileSource(AUTH_FIXTURE, 'fixture');
  assert.equal(patched.changed, true);
  assert.equal(patched.patched, true);
  assert.ok(patched.source.includes(AUTH_PROFILE_MARKER));
  assert.ok(patched.source.includes('http://127.0.0.1:39831'));
  assert.ok(patched.source.includes('fKv(this.requestService,e,t)'));
  assert.deepEqual(patchAuthProfileSource(patched.source, 'fixture'), {
    source: patched.source,
    changed: false,
    patched: true,
    anchor: 'already-patched',
  });
  assert.equal(patchAuthProfileSource('function noop(){}', 'old').patched, false);
});

test('forces Agent Host Gi() compatibility to http1.1 only for BYOK-routed RunSSE', () => {
  const patched = forceEntryHttp11Compat(ENTRY_FIXTURE);
  assert.equal(patched.required, true);
  assert.equal(patched.patched, true);
  assert.equal(patched.changed, true);
  assert.ok(patched.source.includes(HTTP11_COMPAT_MARKER));
  assert.ok(patched.source.includes('__byokRpcRouted("/agent.v1.AgentService/RunSSE"))return"http1.1"'));
  assert.equal(forceEntryHttp11Compat(patched.source).changed, false);
  assert.equal(forceEntryHttp11Compat('function old(){}').required, false);
});

test('forces daemon parseHttpCompatibility and parseHttpCompatibility2 to http1.1 for BYOK RunSSE', () => {
  const patched = forceDaemonHttp11Compat(DAEMON_FIXTURE);
  assert.equal(patched.required, true);
  assert.equal(patched.patched, true);
  assert.equal(patched.changed, true);
  assert.equal(patched.source.split(HTTP11_COMPAT_MARKER).length - 1, 2);
  assert.match(patched.source, /parseHttpCompatibility\(value\)[\s\S]*?__byokRpcRouted[\s\S]*?return"http1\.1";return mode2\}/);
  assert.match(patched.source, /parseHttpCompatibility2\(mode2\)\{[\s\S]*?return ok\("http1\.1"\);if\(mode2/);
  assert.equal(forceDaemonHttp11Compat(patched.source).changed, false);
  assert.equal(forceDaemonHttp11Compat('function old(){}').required, false);
});
