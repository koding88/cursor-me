import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { disableAiCodeTrackingStatus } from './patch-inject.js';
import { QUOTA_STATUSBAR_SCRIPT } from './quota-statusbar.js';

const STATS_FIXTURE = 'class X{createStatusBarItems(){this.tabStatusItem=this._register(this.statusbarService.addEntry(this.tabEntry(),"aiCodeTracking.stats.tab",1,100)),this.composerStatusItem=this._register(this.statusbarService.addEntry(this.composerEntry(),"aiCodeTracking.stats.composer",1,99)),this.recentCommitItem=this._register(this.statusbarService.addEntry(this.recentCommitEntry(),"aiCodeTracking.stats.recentCommit",1,98))}updateStatusBar(){this.tabStatusItem&&this.tabStatusItem.update(this.tabEntry())}}';

test('removes the built-in Tab/Agent/commit status bar entries idempotently', () => {
  const first = disableAiCodeTrackingStatus(STATS_FIXTURE);
  assert.equal(first.changed, true);
  assert.match(first.source, /createStatusBarItems\(\)\{\}/);
  assert.ok(!first.source.includes('aiCodeTracking.stats.tab'));
  assert.match(first.source, /updateStatusBar\(\)\{this\.tabStatusItem&&this\.tabStatusItem\.update/);
  const second = disableAiCodeTrackingStatus(first.source);
  assert.equal(second.changed, false);
  assert.equal(second.source, first.source);
});

test('quota status bar script embeds brands and polls the local quota endpoint', () => {
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('/ccursor/quota'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('__ccursorQuotaStatus'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('claude-agent'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('"ollama-cloud"'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('#3fb950'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('scheduleRetry'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('retryTimer'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('refresh=1'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('provider='));
  assert.ok(!QUOTA_STATUSBAR_SCRIPT.includes('__BRANDS__'));
  // Must not contain literal backticks or template placeholders that would break the bundled hook string.
  assert.ok(!QUOTA_STATUSBAR_SCRIPT.includes('`'));
});

test('quota widget builds DOM nodes, never innerHTML (Trusted Types safe)', () => {
  // Cursor renderer enforces require-trusted-types-for 'script'; innerHTML string assignment throws.
  assert.ok(!QUOTA_STATUSBAR_SCRIPT.includes('innerHTML'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('createElementNS'));
  assert.ok(QUOTA_STATUSBAR_SCRIPT.includes('textContent'));
});

test('matches the installed Cursor workbench when present', () => {
  const file = process.env.CCURSOR_TEST_WORKBENCH;
  if (!file) return;
  const code = readFileSync(file, 'utf-8');
  const marker = 'createStatusBarItems(){this.tabStatusItem=';
  if (!code.includes(marker)) return;
  const result = disableAiCodeTrackingStatus(code);
  assert.equal(result.changed, true);
  assert.ok(!result.source.includes('aiCodeTracking.stats.tab'));
});
