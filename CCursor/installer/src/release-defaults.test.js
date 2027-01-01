import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HARNESS_MODES } from './defaults.js';

const installerDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function runRelease(home) {
  execFileSync(process.execPath, ['--input-type=module', '-e',
    'globalThis.__dirname = "./src"; const { releaseDefaults } = await import("./src/release-defaults.js"); releaseDefaults(() => {});',
  ], {
    cwd: installerDir,
    env: { ...process.env, HOME: home },
    stdio: 'pipe',
  });
  return JSON.parse(readFileSync(join(home, '.ccursor', 'routes.json'), 'utf-8'));
}

test('releaseDefaults preserves harnessMode across update/install', () => {
  assert.deepEqual(HARNESS_MODES, ['cursor', 'claude-code', 'opencode', 'codex', 'deepseek', 'zcode', 'ccursor']);
  for (const mode of HARNESS_MODES) {
    const home = mkdtempSync(join(tmpdir(), 'ccursor-release-defaults-'));
    try {
      const ccursorDir = join(home, '.ccursor');
      mkdirSync(ccursorDir, { recursive: true });
      writeFileSync(join(ccursorDir, 'routes.json'), JSON.stringify({
        $schemaVersion: 1,
        byokMode: 1,
        harnessMode: mode,
        server: { host: '127.0.0.1', port: 39831 },
        collector: { host: '127.0.0.1', port: 14800 },
        redirect: ['stale-rule'],
      }));
      const routes = runRelease(home);
      assert.equal(routes.harnessMode, mode);
      assert.equal(routes.byokMode, 1);
      assert.ok(routes.redirect.length > 1);
    }
    finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});

test('releaseDefaults defaults a missing or invalid harnessMode to cursor', () => {
  for (const harnessMode of [undefined, 'bogus', null]) {
    const home = mkdtempSync(join(tmpdir(), 'ccursor-release-defaults-'));
    try {
      const ccursorDir = join(home, '.ccursor');
      mkdirSync(ccursorDir, { recursive: true });
      writeFileSync(join(ccursorDir, 'routes.json'), JSON.stringify({ byokMode: 1, harnessMode }));
      const routes = runRelease(home);
      assert.equal(routes.harnessMode, 'cursor');
    }
    finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});

test('loadRoutes preserves every harnessMode and defaults the rest to cursor', () => {
  const home = mkdtempSync(join(tmpdir(), 'ccursor-load-routes-'));
  try {
    mkdirSync(join(home, '.ccursor'), { recursive: true });
    const inputs = [...HARNESS_MODES, 'bogus', null];
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { writeFileSync } from 'node:fs';
      const { loadRoutes, ROUTES_PATH } = await import('./src/routes.js');
      const modes = ${JSON.stringify(inputs)}.map((harnessMode) => {
        writeFileSync(ROUTES_PATH, JSON.stringify({ harnessMode }));
        return loadRoutes().harnessMode;
      });
      console.log(JSON.stringify(modes));
    `], { cwd: installerDir, env: { ...process.env, HOME: home }, encoding: 'utf-8' });
    assert.deepEqual(JSON.parse(output), [...HARNESS_MODES, 'cursor', 'cursor']);
  }
  finally {
    rmSync(home, { recursive: true, force: true });
  }
});
