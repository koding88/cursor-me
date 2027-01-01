import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import * as acorn from 'acorn';
import {
  DISABLE_UPDATES_PATCHED,
  HARNESS_OFF_REASON,
  MAIN_PROTECT_HARNESS_MARKER,
  MAIN_PROTECT_SETTINGS_TAG,
  MAIN_PROTECT_TAG,
  MAIN_PROTECT_UPDATE_MARKER,
  getMainProtectBackupTargets,
  hasMainProtectionBackup,
  inspectMainProtection,
  mergeMainProtectSettings,
  patchMainProtection,
  patchMainProtectionSource,
  restoreMainProtection,
  stripJsonComments,
} from './patch-main.js';
import { getCursorUserSettingsPath } from './detect.js';

const UPDATE_CLASS_FIXTURE = 'class CursorMain{constructor(args){this.args=args}get disableUpdates(){return!!this.args["disable-updates"]}get isGlass(){return!!this.args.glass}}';
const HARNESS_FIXTURE = 'function JKt(e){const{env:t,isBuilt:n}=e;if(t[iD]==="0")return{kind:"off",level:"info",reason:`disabled by ${iD}=0`};const r=t[eg]?.trim()?t[eg]:void 0;return{kind:"on",level:"info"}}';
const MAIN_FIXTURE = [
  UPDATE_CLASS_FIXTURE,
  'const agentHarnessCdnUrl="https://example.invalid";',
  HARNESS_FIXTURE,
].join('\n');

const JSONC_SETTINGS = `{
    // user comment
    "workbench.iconTheme": "material-icon-theme",
    "cursor.experimental.startupConnectTransport": true, // flip me
    "editor.formatOnSave": true,
}
`;

function parseJsonc(source) {
  return JSON.parse(stripJsonComments(source).replace(/,\s*([}\]])/g, '$1'));
}

function makeTempInstall(settingsSource) {
  const root = mkdtempSync(join(tmpdir(), 'byok-main-protect-'));
  const appRoot = join(root, 'app');
  mkdirSync(join(appRoot, 'out'), { recursive: true });
  const mainJs = join(appRoot, 'out', 'main.js');
  writeFileSync(mainJs, MAIN_FIXTURE);
  const productJson = join(appRoot, 'product.json');
  writeFileSync(productJson, JSON.stringify({ checksums: {} }));
  const userDir = join(root, 'User');
  mkdirSync(userDir, { recursive: true });
  const userSettingsPath = join(userDir, 'settings.json');
  if (settingsSource !== undefined) writeFileSync(userSettingsPath, settingsSource);
  return {
    root,
    appRoot,
    mainJs,
    productJson,
    userSettingsPath,
    paths: { appRoot, mainJs, productJson, userSettingsPath },
  };
}

test('patches disableUpdates getter to return true with marker, idempotently', () => {
  const result = patchMainProtectionSource(UPDATE_CLASS_FIXTURE);
  assert.equal(result.anchors.disableUpdates, 'matched');
  assert.equal(result.changed, true);
  assert.ok(result.source.includes(DISABLE_UPDATES_PATCHED));
  assert.ok(result.source.includes(MAIN_PROTECT_UPDATE_MARKER));
  assert.ok(result.source.includes('return!0'));
  assert.ok(!result.source.includes('return!!this.args["disable-updates"]'));
  acorn.parse(result.source, { ecmaVersion: 'latest', sourceType: 'module' });

  const again = patchMainProtectionSource(result.source);
  assert.equal(again.anchors.disableUpdates, 'patched');
  assert.equal(again.changed, false);
  assert.equal(again.source, result.source);
});

test('disables agent harness updater with early return and marker, idempotently', () => {
  const result = patchMainProtectionSource(HARNESS_FIXTURE);
  assert.equal(result.anchors.harnessUpdater, 'matched');
  assert.equal(result.changed, true);
  assert.equal(result.source.split(MAIN_PROTECT_HARNESS_MARKER).length - 1, 1);
  assert.ok(result.source.includes(
    `function JKt(e){${MAIN_PROTECT_HARNESS_MARKER}return{kind:"off",level:"info",reason:"${HARNESS_OFF_REASON}"};const{env:t,isBuilt:n}=e;`,
  ));
  assert.ok(result.source.includes('reason:`disabled by ${iD}=0`'));
  acorn.parse(result.source, { ecmaVersion: 'latest', sourceType: 'module' });

  const again = patchMainProtectionSource(result.source);
  assert.equal(again.anchors.harnessUpdater, 'patched');
  assert.equal(again.changed, false);
  assert.equal(again.source, result.source);
});

test('disables the re-minified Cursor 3.37+ agent harness updater by shape', () => {
  const fixture = 'function XQt(e){const{env:t,isBuilt:n}=e;if(t[E4]==="0")return{kind:"off",level:"info",reason:`disabled by ${E4}=0`};return{kind:"on",level:"info"}}';
  const result = patchMainProtectionSource(`const agentHarnessCdnUrl="https://example.invalid";\n${fixture}`);
  assert.equal(result.anchors.harnessUpdater, 'matched');
  assert.equal(result.changed, true);
  assert.ok(result.source.includes(
    `function XQt(e){${MAIN_PROTECT_HARNESS_MARKER}return{kind:"off",level:"info",reason:"${HARNESS_OFF_REASON}"};const{env:t,isBuilt:n}=e;`,
  ));
  acorn.parse(result.source, { ecmaVersion: 'latest', sourceType: 'module' });
  const again = patchMainProtectionSource(result.source);
  assert.equal(again.anchors.harnessUpdater, 'patched');
  assert.equal(again.changed, false);
});

test('patches both main-process updater anchors idempotently', () => {
  const result = patchMainProtectionSource(MAIN_FIXTURE);
  assert.equal(result.patched, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.missing, []);
  assert.equal(result.anchors.disableUpdates, 'matched');
  assert.equal(result.anchors.harnessUpdater, 'matched');
  assert.ok(result.source.includes(DISABLE_UPDATES_PATCHED));
  assert.ok(result.source.includes(MAIN_PROTECT_HARNESS_MARKER));
  acorn.parse(result.source, { ecmaVersion: 'latest', sourceType: 'module' });

  const again = patchMainProtectionSource(result.source);
  assert.equal(again.patched, true);
  assert.equal(again.changed, false);
  assert.equal(again.source, result.source);
});

test('reports missing anchor when fingerprint is present', () => {
  const source = 'const x="disableUpdates";\nfunction other(){}\n';
  const result = patchMainProtectionSource(source);
  assert.equal(result.anchors.disableUpdates, 'missing');
  assert.ok(result.missing.includes('disableUpdates'));
  assert.ok(result.missingRequired.includes('disableUpdates'));
  assert.equal(result.patched, false);
  assert.equal(result.changed, false);
  assert.equal(result.source, source);
});

test('merges main-protect settings into JSONC preserving comments and other keys', () => {
  const merged = mergeMainProtectSettings(JSONC_SETTINGS);
  assert.equal(merged.matched, true);
  assert.equal(merged.changed, true);
  assert.ok(merged.source.includes('// user comment'));
  assert.ok(merged.source.includes('// flip me'));
  assert.ok(merged.source.includes('"workbench.iconTheme": "material-icon-theme"'));
  assert.ok(merged.source.includes('"cursor.experimental.startupConnectTransport": false'));
  assert.ok(merged.source.includes('"cursor.agentHost.updateMode": "none"'));
  assert.ok(merged.source.includes('"editor.formatOnSave": true'));

  const parsed = parseJsonc(merged.source);
  assert.equal(parsed['cursor.experimental.startupConnectTransport'], false);
  assert.equal(parsed['cursor.agentHost.updateMode'], 'none');
  assert.equal(parsed['workbench.iconTheme'], 'material-icon-theme');
  assert.equal(parsed['editor.formatOnSave'], true);

  const again = mergeMainProtectSettings(merged.source);
  assert.equal(again.matched, true);
  assert.equal(again.changed, false);
  assert.equal(again.source, merged.source);
});

test('keeps settings unchanged when keys already have protected values', () => {
  const source = `{
    "cursor.experimental.startupConnectTransport": false,
    "cursor.agentHost.updateMode": "none",
    "editor.tabSize": 2
}
`;
  const merged = mergeMainProtectSettings(source);
  assert.equal(merged.matched, true);
  assert.equal(merged.changed, false);
  assert.equal(merged.source, source);
});

test('creates settings object from empty source and reports malformed input', () => {
  const created = mergeMainProtectSettings('');
  assert.equal(created.matched, true);
  assert.equal(created.changed, true);
  const parsed = JSON.parse(created.source);
  assert.equal(parsed['cursor.experimental.startupConnectTransport'], false);
  assert.equal(parsed['cursor.agentHost.updateMode'], 'none');

  const malformed = mergeMainProtectSettings('not valid json');
  assert.equal(malformed.matched, false);
  assert.equal(malformed.changed, false);
  assert.equal(malformed.source, 'not valid json');
  assert.ok(malformed.error);
});

test('patchMainProtection patches main.js and user settings with backups, is idempotent and restores', () => {
  const fixture = makeTempInstall(JSONC_SETTINGS);
  try {
    const logs = [];
    const log = message => logs.push(message);
    assert.deepEqual(getMainProtectBackupTargets(fixture.paths), [fixture.mainJs, fixture.userSettingsPath]);

    const first = patchMainProtection(fixture.paths, log);
    assert.equal(first.mainChanged, true);
    assert.equal(first.settingsChanged, true);
    assert.equal(first.patched, true);

    const mainAfter = readFileSync(fixture.mainJs, 'utf-8');
    assert.ok(mainAfter.includes(MAIN_PROTECT_UPDATE_MARKER));
    assert.ok(mainAfter.includes(MAIN_PROTECT_HARNESS_MARKER));
    acorn.parse(mainAfter, { ecmaVersion: 'latest', sourceType: 'module' });

    const settingsAfter = readFileSync(fixture.userSettingsPath, 'utf-8');
    assert.ok(settingsAfter.includes('"cursor.experimental.startupConnectTransport": false'));
    assert.ok(settingsAfter.includes('"cursor.agentHost.updateMode": "none"'));
    assert.ok(settingsAfter.includes('// user comment'));
    assert.ok(settingsAfter.includes('// flip me'));

    const mainBackup = readdirSync(join(fixture.appRoot, 'out'))
      .find(name => name.startsWith(`main.js.backup-byok-${MAIN_PROTECT_TAG}-`));
    assert.ok(mainBackup);
    assert.equal(readFileSync(join(fixture.appRoot, 'out', mainBackup), 'utf-8'), MAIN_FIXTURE);

    const settingsBackup = readdirSync(dirname(fixture.userSettingsPath))
      .find(name => name.startsWith(`settings.json.backup-byok-${MAIN_PROTECT_SETTINGS_TAG}-`));
    assert.ok(settingsBackup);
    assert.equal(readFileSync(join(dirname(fixture.userSettingsPath), settingsBackup), 'utf-8'), JSONC_SETTINGS);
    assert.equal(hasMainProtectionBackup(fixture.paths), true);

    const inspected = inspectMainProtection(fixture.paths);
    assert.equal(inspected.present, true);
    assert.equal(inspected.mainPatched, true);
    assert.equal(inspected.settingsOk, true);
    assert.equal(inspected.patched, true);

    const second = patchMainProtection(fixture.paths, log);
    assert.equal(second.mainChanged, false);
    assert.equal(second.settingsChanged, false);
    assert.equal(second.patched, true);
    assert.equal(readFileSync(fixture.mainJs, 'utf-8'), mainAfter);
    assert.equal(readFileSync(fixture.userSettingsPath, 'utf-8'), settingsAfter);
    assert.equal(
      readdirSync(join(fixture.appRoot, 'out')).filter(name => name.includes('.backup-byok-')).length,
      1,
    );
    assert.equal(
      readdirSync(dirname(fixture.userSettingsPath)).filter(name => name.includes('.backup-byok-')).length,
      1,
    );

    const restored = restoreMainProtection(fixture.paths, log);
    assert.equal(restored, 2);
    assert.equal(readFileSync(fixture.mainJs, 'utf-8'), MAIN_FIXTURE);
    const restoredSettings = readFileSync(fixture.userSettingsPath, 'utf-8');
    assert.ok(restoredSettings.includes('"cursor.experimental.startupConnectTransport": true'));
    assert.ok(restoredSettings.includes('// user comment'));
    assert.ok(restoredSettings.includes('// flip me'));
    // Key added at install (updateMode was absent) stays as a harmless protective default.
    assert.ok(restoredSettings.includes('"cursor.agentHost.updateMode": "none"'));
    assert.equal(
      readdirSync(dirname(fixture.userSettingsPath)).filter(name => name.includes('.backup-byok-')).length,
      0,
    );
    assert.equal(hasMainProtectionBackup(fixture.paths), false);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('patchMainProtection creates missing user settings file and backs up empty object', () => {
  const fixture = makeTempInstall(undefined);
  try {
    assert.equal(existsSync(fixture.userSettingsPath), false);
    const result = patchMainProtection(fixture.paths);
    assert.equal(result.settingsChanged, true);
    assert.equal(result.patched, true);
    const content = readFileSync(fixture.userSettingsPath, 'utf-8');
    const parsed = JSON.parse(content);
    assert.equal(parsed['cursor.experimental.startupConnectTransport'], false);
    assert.equal(parsed['cursor.agentHost.updateMode'], 'none');

    const backup = readdirSync(dirname(fixture.userSettingsPath))
      .find(name => name.startsWith(`settings.json.backup-byok-${MAIN_PROTECT_SETTINGS_TAG}-`));
    assert.ok(backup);
    assert.equal(readFileSync(join(dirname(fixture.userSettingsPath), backup), 'utf-8'), '{}\n');

    assert.equal(restoreMainProtection(fixture.paths), 2);
    // Keys inserted into a previously missing settings file stay; backup is cleaned up.
    const restored = JSON.parse(readFileSync(fixture.userSettingsPath, 'utf-8'));
    assert.equal(restored['cursor.experimental.startupConnectTransport'], false);
    assert.equal(restored['cursor.agentHost.updateMode'], 'none');
    assert.equal(
      readdirSync(dirname(fixture.userSettingsPath)).filter(name => name.includes('.backup-byok-')).length,
      0,
    );
    assert.equal(readFileSync(fixture.mainJs, 'utf-8'), MAIN_FIXTURE);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('uninstall keeps settings edits made after install while reverting changed protected keys', () => {
  const fixture = makeTempInstall(JSONC_SETTINGS);
  try {
    patchMainProtection(fixture.paths);
    const edited = readFileSync(fixture.userSettingsPath, 'utf-8')
      .replace('"cursor.experimental.startupConnectTransport": false', '"cursor.experimental.startupConnectTransport": false,\n    "editor.fontSize": 18');
    writeFileSync(fixture.userSettingsPath, edited);
    const restored = restoreMainProtection(fixture.paths);
    assert.equal(restored, 2);
    const after = readFileSync(fixture.userSettingsPath, 'utf-8');
    assert.ok(after.includes('"editor.fontSize": 18'));
    assert.ok(after.includes('"cursor.experimental.startupConnectTransport": true'));
    assert.ok(after.includes('// user comment'));
    assert.equal(
      readdirSync(dirname(fixture.userSettingsPath)).filter(name => name.includes('.backup-byok-')).length,
      0,
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('patchMainProtection fails closed without writing when anchor is missing', () => {
  const fixture = makeTempInstall(JSONC_SETTINGS);
  const broken = 'const x="disableUpdates";\nconst agentHarnessCdnUrl="https://example.invalid";\nfunction other(){}\n';
  writeFileSync(fixture.mainJs, broken);
  try {
    assert.throws(() => patchMainProtection(fixture.paths), /disableUpdates/);
    assert.equal(readFileSync(fixture.mainJs, 'utf-8'), broken);
    assert.equal(readFileSync(fixture.userSettingsPath, 'utf-8'), JSONC_SETTINGS);
    assert.equal(
      readdirSync(join(fixture.appRoot, 'out')).filter(name => name.includes('.backup-byok-')).length,
      0,
    );
    assert.equal(hasMainProtectionBackup(fixture.paths), false);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('patchMainProtection fails closed on malformed settings before writing main.js', () => {
  const fixture = makeTempInstall('not valid json');
  try {
    assert.throws(() => patchMainProtection(fixture.paths), /settings/);
    assert.equal(readFileSync(fixture.mainJs, 'utf-8'), MAIN_FIXTURE);
    assert.equal(readFileSync(fixture.userSettingsPath, 'utf-8'), 'not valid json');
    assert.equal(
      readdirSync(join(fixture.appRoot, 'out')).filter(name => name.includes('.backup-byok-')).length,
      0,
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('resolves Cursor user settings path per platform and CCURSOR_USER_DATA override', () => {
  assert.equal(
    getCursorUserSettingsPath({ env: {}, platformName: 'darwin', home: '/Users/test' }),
    join('/Users/test', 'Library', 'Application Support', 'Cursor', 'User', 'settings.json'),
  );
  assert.equal(
    getCursorUserSettingsPath({ env: { APPDATA: '/win/AppData/Roaming' }, platformName: 'win32', home: '/win' }),
    join('/win/AppData/Roaming', 'Cursor', 'User', 'settings.json'),
  );
  assert.equal(
    getCursorUserSettingsPath({ env: { XDG_CONFIG_HOME: '/home/test/.config' }, platformName: 'linux', home: '/home/test' }),
    join('/home/test/.config', 'Cursor', 'User', 'settings.json'),
  );
  assert.equal(
    getCursorUserSettingsPath({ env: { CCURSOR_USER_DATA: '/tmp/byok-user-data' }, platformName: 'darwin', home: '/Users/test' }),
    join('/tmp/byok-user-data', 'User', 'settings.json'),
  );
  assert.equal(
    getCursorUserSettingsPath({ env: { CCURSOR_USER_DATA: '/tmp/byok-user/User' }, platformName: 'darwin', home: '/Users/test' }),
    join('/tmp/byok-user/User', 'settings.json'),
  );
  assert.equal(
    getCursorUserSettingsPath({ env: { CCURSOR_USER_DATA: '/tmp/byok/settings.json' }, platformName: 'darwin', home: '/Users/test' }),
    '/tmp/byok/settings.json',
  );
});
