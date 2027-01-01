import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HARNESS_MODES } from './defaults.js';
import {
  guardTurnRoute,
  isTurnRouteGuarded,
  TURN_ROUTE_MARKER,
} from './agent-turn-route-guard.js';

/**
 * Agent Host turn route guard — Route B harness-mode switch.
 *
 * The guard rewrites {runtime:"managed-local",reason:"eligible"} so that, when BYOK has taken over
 * RunSSE, Cursor's turn router uses the connect branch instead of managed-local. For Route B
 * (harnessMode === 'cursor') the official managed-local loop must stay, so the rewrite is gated on
 * the hot-reloaded harness mode. Old guards (without the mode gate) are re-patched.
 */

const ELIGIBLE = 'function pick(){return {runtime:"managed-local",reason:"eligible"}}';

test('guards an unguarded eligible route with the RunSSE + harness-mode gate', () => {
  const { source, changed } = guardTurnRoute(ELIGIBLE, 'bundle.js');
  assert.equal(changed, 1);
  assert.ok(source.includes('__byokRpcRouted'), 'keeps the RunSSE routed check');
  assert.ok(source.includes('__byokHarnessMode'), 'adds the harness-mode gate');
  assert.ok(source.includes('"byok-connect-routed"'), 'still flips to the connect branch');
  // The original eligible object is preserved as the Route B / default alternate.
  assert.ok(source.includes('{runtime:"managed-local",reason:"eligible"}'));
  assert.ok(source.includes(TURN_ROUTE_MARKER));
});

test('only cursor keeps managed-local; every other mode takes the connect branch', () => {
  const { source } = guardTurnRoute(ELIGIBLE, 'bundle.js');
  const pick = (mode, routed = true) => new Function('globalThis', `${source};return pick();`)({
    __byokRpcRouted: () => routed,
    __byokHarnessMode: () => mode,
  }).runtime;
  for (const mode of HARNESS_MODES) {
    assert.equal(pick(mode), mode === 'cursor' ? 'managed-local' : 'connect', mode);
    assert.equal(pick(mode, false), 'managed-local', `${mode} with BYOK off`);
  }
});

test('is idempotent: a freshly guarded source is already guarded', () => {
  const once = guardTurnRoute(ELIGIBLE, 'bundle.js').source;
  assert.equal(isTurnRouteGuarded(once, 'bundle.js'), true);
  const twice = guardTurnRoute(once, 'bundle.js');
  assert.equal(twice.changed, 0);
});

test('re-patches an old guard that lacks the harness-mode gate', () => {
  // Simulate the previous guard shape (RunSSE check only, no __byokHarnessMode).
  const oldGuard = 'function pick(){return (/*__byokTurnRouteGuard*/globalThis.__byokRpcRouted&&globalThis.__byokRpcRouted("/agent.v1.AgentService/RunSSE")?{runtime:"connect",reason:"byok-connect-routed",disposition:"fallback"}:{runtime:"managed-local",reason:"eligible"})}';
  assert.equal(isTurnRouteGuarded(oldGuard, 'bundle.js'), false, 'old guard counts as not yet guarded');
  const { source, changed } = guardTurnRoute(oldGuard, 'bundle.js');
  assert.equal(changed, 1);
  assert.ok(source.includes('__byokHarnessMode'), 're-patch adds the harness-mode gate');
});
