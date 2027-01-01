/**
 * Protect the BYOK mod from Cursor's main-process auto-updaters.
 *
 * Patches out/main.js:
 *   1. `get disableUpdates(){return!!this.args["disable-updates"]}` → always true
 *   2. agent-harness updater config `JKt(e)` → early `{kind:"off",level:"info",reason:"byok-main-protect"}`
 * Merges into Cursor user settings.json (JSONC-safe, comments preserved):
 *   - "cursor.experimental.startupConnectTransport": false
 *   - "cursor.agentHost.updateMode": "none"
 *
 * TODO: cursorStartupHttp is not patched. Its shape in out/main.js has not been verified, so no
 * anchor is recorded here. Confirm its call site and fallback in a real bundle first, then add an
 * exact anchor to patchMainProtectionSource with the same fingerprint/fail-closed handling.
 *
 * Fail-closed: if an updater fingerprint is present in out/main.js but its
 * anchor is missing, install stops before writing either file.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import * as acorn from 'acorn';
import { createBackup, hasBackup, restoreBackup } from './backup.js';
import { updateChecksums } from './checksum.js';
import { getCursorUserSettingsPath } from './detect.js';

export const MAIN_PROTECT_TAG = 'main-protect';
export const MAIN_PROTECT_SETTINGS_TAG = 'main-protect-settings';

export const MAIN_PROTECT_UPDATE_MARKER = '/*__byokMainProtect*/';
export const MAIN_PROTECT_HARNESS_MARKER = '/*__byokMainProtectHarness*/';
export const HARNESS_OFF_REASON = 'byok-main-protect';

export const DISABLE_UPDATES_ANCHOR = 'get disableUpdates(){return!!this.args["disable-updates"]}';
export const DISABLE_UPDATES_PATCHED = `get disableUpdates(){${MAIN_PROTECT_UPDATE_MARKER}return!0}`;
export const HARNESS_UPDATER_ANCHOR = 'function JKt(e){const{env:t,isBuilt:n}=e;if(t[iD]==="0")return{kind:"off",level:"info",reason:`disabled by ${iD}=0`};';
const HARNESS_UPDATER_PREFIX = 'function JKt(e){';
// Cursor 3.37+ re-minified the updater config function (JKt → XQt, iD → E4); match by shape.
const HARNESS_UPDATER_CONFIG_RE = /function ([A-Za-z_$][\w$]*)\(e\)\{const\{env:t,isBuilt:n\}=e;if\(t\[[A-Za-z_$][\w$]*\]==="0"\)return\{kind:"off",level:"info",reason:`disabled by \$\{[A-Za-z_$][\w$]*\}=0`\};/;

export const MAIN_PROTECT_SETTINGS = Object.freeze({
  'cursor.experimental.startupConnectTransport': false,
  'cursor.agentHost.updateMode': 'none',
});
const SETTING_ENTRIES = Object.freeze([
  { key: 'cursor.experimental.startupConnectTransport', literal: 'false' },
  { key: 'cursor.agentHost.updateMode', literal: '"none"' },
]);

// ── JSONC scanning helpers ──

function isJsonWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\uFEFF';
}

function skipJsoncTrivia(text, index, end = text.length) {
  let i = index;
  while (i < end) {
    const ch = text[i];
    if (isJsonWhitespace(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < end && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < end && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i = Math.min(end, i + 2);
      continue;
    }
    break;
  }
  return i;
}

function scanJsonStringEnd(text, start) {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  return -1;
}

function scanBalancedJsonEnd(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const end = scanJsonStringEnd(text, i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i = Math.min(text.length, i + 2);
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

function parseRootObjectProperties(text) {
  let i = skipJsoncTrivia(text, 0);
  if (text[i] !== '{') return { ok: false, error: 'root object not found' };
  const openBrace = i;
  i += 1;
  const properties = [];
  let closeBrace = -1;

  while (i < text.length) {
    i = skipJsoncTrivia(text, i);
    if (i >= text.length) break;
    const ch = text[i];
    if (ch === '}') {
      closeBrace = i;
      break;
    }
    if (ch === ',') {
      i += 1;
      continue;
    }
    if (ch !== '"') return { ok: false, error: `unexpected token at offset ${i}` };
    const keyStart = i;
    const keyEnd = scanJsonStringEnd(text, i);
    if (keyEnd === -1) return { ok: false, error: 'unterminated property name' };
    let key;
    try {
      key = JSON.parse(text.slice(keyStart, keyEnd));
    } catch {
      return { ok: false, error: `invalid property name at offset ${keyStart}` };
    }
    i = skipJsoncTrivia(text, keyEnd);
    if (text[i] !== ':') return { ok: false, error: `missing ':' after "${key}"` };
    i = skipJsoncTrivia(text, i + 1);
    if (i >= text.length) return { ok: false, error: `missing value for "${key}"` };
    const valueStart = i;
    let valueEnd;
    if (text[i] === '"') {
      valueEnd = scanJsonStringEnd(text, i);
      if (valueEnd === -1) return { ok: false, error: `unterminated string value for "${key}"` };
    } else if (text[i] === '{' || text[i] === '[') {
      valueEnd = scanBalancedJsonEnd(text, i);
      if (valueEnd === -1) return { ok: false, error: `unterminated value for "${key}"` };
    } else {
      let j = i;
      while (j < text.length) {
        const c = text[j];
        if (c === ',' || c === '}' || c === ']' || isJsonWhitespace(c)) break;
        if (c === '/' && (text[j + 1] === '/' || text[j + 1] === '*')) break;
        j++;
      }
      valueEnd = j;
      if (valueEnd === valueStart) return { ok: false, error: `missing value for "${key}"` };
    }
    properties.push({ key, keyStart, keyEnd, valueStart, valueEnd });
    i = skipJsoncTrivia(text, valueEnd);
    if (i < text.length && text[i] === ',') {
      i += 1;
    } else if (i < text.length && text[i] === '}') {
      closeBrace = i;
      break;
    } else if (i < text.length) {
      return { ok: false, error: `unexpected token after value for "${key}"` };
    }
  }
  if (closeBrace === -1) return { ok: false, error: 'missing closing brace' };
  return { ok: true, openBrace, closeBrace, properties };
}

function hasCommaBetween(text, from, to) {
  const i = skipJsoncTrivia(text, from, to);
  return i < to && text[i] === ',';
}

function detectIndent(text, keyStart) {
  const lineStart = text.lastIndexOf('\n', keyStart - 1) + 1;
  const prefix = text.slice(lineStart, keyStart);
  return /^[ \t]*$/.test(prefix) ? prefix : '    ';
}

/** Strip line and block comments outside string literals (for validation/tests). */
export function stripJsonComments(source) {
  const text = String(source ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const end = scanJsonStringEnd(text, i);
      if (end === -1) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i = Math.min(text.length, i + 2);
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Merge main-protect keys into a Cursor settings.json (JSONC) string.
 * Only edits the target values or inserts missing keys; all other content is preserved.
 */
export function mergeMainProtectSettings(source) {
  const text = String(source ?? '');
  if (text.trim() === '') {
    const nl = '\n';
    const indent = '    ';
    const body = SETTING_ENTRIES.map(entry => `${indent}"${entry.key}": ${entry.literal}`).join(`,${nl}`);
    return {
      source: `{${nl}${body}${nl}}${nl}`,
      changed: true,
      matched: true,
      missingKeys: SETTING_ENTRIES.map(entry => entry.key),
      changedKeys: [],
      alreadyPatched: false,
    };
  }

  const parsed = parseRootObjectProperties(text);
  if (!parsed.ok) {
    return {
      source: text,
      changed: false,
      matched: false,
      missingKeys: [],
      changedKeys: [],
      alreadyPatched: false,
      error: parsed.error,
    };
  }

  const edits = [];
  const missingKeys = [];
  const changedKeys = [];

  for (const entry of SETTING_ENTRIES) {
    const matches = parsed.properties.filter(prop => prop.key === entry.key);
    if (matches.length === 0) {
      missingKeys.push(entry.key);
      continue;
    }
    for (const prop of matches) {
      const current = text.slice(prop.valueStart, prop.valueEnd).trim();
      if (current === entry.literal) continue;
      edits.push({ start: prop.valueStart, end: prop.valueEnd, text: entry.literal });
      if (!changedKeys.includes(entry.key)) changedKeys.push(entry.key);
    }
  }

  const alreadyPatched = missingKeys.length === 0 && changedKeys.length === 0;
  if (alreadyPatched) {
    return { source: text, changed: false, matched: true, missingKeys, changedKeys, alreadyPatched: true };
  }

  if (missingKeys.length > 0) {
    const missingEntries = SETTING_ENTRIES.filter(entry => missingKeys.includes(entry.key));
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    const firstProp = parsed.properties[0];
    const indent = firstProp ? detectIndent(text, firstProp.keyStart) : '    ';
    const lastProp = parsed.properties[parsed.properties.length - 1];
    const trailingComma = lastProp ? hasCommaBetween(text, lastProp.valueEnd, parsed.closeBrace) : false;

    if (lastProp && !trailingComma) {
      edits.push({ start: lastProp.valueEnd, end: lastProp.valueEnd, text: ',' });
    }

    const lines = missingEntries.map(entry => `${indent}"${entry.key}": ${entry.literal}`);
    const suffix = trailingComma ? ',' : '';
    const lineStart = text.lastIndexOf('\n', parsed.closeBrace - 1) + 1;
    const beforeClose = text.slice(lineStart, parsed.closeBrace);
    if (/^[ \t]*$/.test(beforeClose)) {
      edits.push({ start: lineStart, end: lineStart, text: `${lines.join(`,${nl}`)}${suffix}${nl}` });
    } else {
      edits.push({ start: parsed.closeBrace, end: parsed.closeBrace, text: `${nl}${lines.join(`,${nl}`)}${suffix}${nl}` });
    }
  }

  edits.sort((a, b) => b.start - a.start);
  let result = text;
  for (const edit of edits) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return {
    source: result,
    changed: result !== text,
    matched: true,
    missingKeys,
    changedKeys,
    alreadyPatched: false,
  };
}

// ── out/main.js patch ──

export function patchMainProtectionSource(source) {
  const text = String(source ?? '');
  const anchors = { disableUpdates: 'missing', harnessUpdater: 'missing' };
  const fingerprint = {
    disableUpdates: text.includes('disableUpdates'),
    harnessUpdater: text.includes('agentHarnessCdnUrl') || text.includes('harness'),
  };
  let result = text;

  if (result.includes(DISABLE_UPDATES_PATCHED)) {
    anchors.disableUpdates = 'patched';
  } else if (result.includes(DISABLE_UPDATES_ANCHOR)) {
    result = result.replace(DISABLE_UPDATES_ANCHOR, DISABLE_UPDATES_PATCHED);
    anchors.disableUpdates = 'matched';
  }

  if (result.includes(MAIN_PROTECT_HARNESS_MARKER)) {
    anchors.harnessUpdater = 'patched';
  } else {
    const anchorIndex = result.indexOf(HARNESS_UPDATER_ANCHOR);
    let insertAt = -1;
    if (anchorIndex !== -1) {
      insertAt = anchorIndex + HARNESS_UPDATER_PREFIX.length;
    } else {
      const match = HARNESS_UPDATER_CONFIG_RE.exec(result);
      if (match) {
        const fnStart = result.indexOf(match[0]);
        insertAt = fnStart + match[0].indexOf('{') + 1;
      }
    }
    if (insertAt !== -1) {
      const earlyReturn = `${MAIN_PROTECT_HARNESS_MARKER}return{kind:"off",level:"info",reason:"${HARNESS_OFF_REASON}"};`;
      result = result.slice(0, insertAt) + earlyReturn + result.slice(insertAt);
      anchors.harnessUpdater = 'matched';
    }
  }

  const missing = Object.keys(anchors).filter(name => anchors[name] === 'missing');
  const missingRequired = missing.filter(name => fingerprint[name]);
  return {
    source: result,
    changed: result !== text,
    patched: missingRequired.length === 0,
    anchors,
    missing,
    missingRequired,
    fingerprint,
  };
}

export function validateMainSourceSyntax(source, label = 'out/main.js') {
  let moduleError;
  try {
    acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
    return true;
  } catch (error) {
    moduleError = error;
  }
  try {
    acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
    return true;
  } catch {
    throw new Error(`${label} JavaScript parse failed: ${moduleError.message}`);
  }
}

// ── Paths / backups ──

export function getMainJsPath(paths) {
  return paths?.mainJs || join(paths?.appRoot || '', 'out', 'main.js');
}

function resolveSettingsPath(paths) {
  return paths?.userSettingsPath || getCursorUserSettingsPath();
}

export function getMainProtectTargets(paths) {
  return {
    mainJs: getMainJsPath(paths),
    settingsPath: resolveSettingsPath(paths),
  };
}

export function getMainProtectBackupTargets(paths) {
  const { mainJs, settingsPath } = getMainProtectTargets(paths);
  return [mainJs, settingsPath];
}

export function hasMainProtectionBackup(paths) {
  const { mainJs } = getMainProtectTargets(paths);
  // Settings backup is not an install-state marker (restoring settings is surgical and
  // user edits must survive uninstall/update), so only main.js drives this check.
  return hasBackup(mainJs, MAIN_PROTECT_TAG);
}

// ── Inspect / install / restore ──

export function inspectMainProtection(paths) {
  const { mainJs, settingsPath } = getMainProtectTargets(paths);
  const result = {
    present: false,
    mainPresent: false,
    mainPatched: false,
    mainMatchable: false,
    settingsPath,
    settingsPresent: false,
    settingsOk: false,
    settingsMatched: false,
    patched: false,
    anchors: { disableUpdates: 'missing', harnessUpdater: 'missing' },
    missing: [],
    missingRequired: [],
    errors: [],
  };

  if (!mainJs || !existsSync(mainJs)) {
    result.errors.push(`out/main.js not found: ${mainJs}`);
  } else {
    result.present = true;
    result.mainPresent = true;
    try {
      const source = readFileSync(mainJs, 'utf-8');
      const planned = patchMainProtectionSource(source);
      result.anchors = planned.anchors;
      result.missing = planned.missing;
      result.missingRequired = planned.missingRequired;
      result.mainMatchable = planned.patched;
      result.mainPatched = planned.patched && !planned.changed;
    } catch (error) {
      result.errors.push(`main.js: ${error.message}`);
    }
  }

  try {
    result.settingsPresent = existsSync(settingsPath);
    const settingsSource = result.settingsPresent ? readFileSync(settingsPath, 'utf-8') : '';
    const merged = mergeMainProtectSettings(settingsSource);
    result.settingsMatched = merged.matched;
    result.settingsOk = merged.matched && !merged.changed;
    if (merged.error) result.errors.push(`settings: ${merged.error}`);
  } catch (error) {
    result.errors.push(`settings: ${error.message}`);
  }

  result.patched = result.mainPatched && result.settingsOk;
  return result;
}

export function patchMainProtection(paths, log) {
  const { mainJs, settingsPath } = getMainProtectTargets(paths);
  if (!mainJs || !existsSync(mainJs)) {
    throw new Error(`[main-protect] out/main.js not found: ${mainJs}`);
  }

  const mainSource = readFileSync(mainJs, 'utf-8');
  const planned = patchMainProtectionSource(mainSource);
  if (planned.missingRequired.length > 0) {
    throw new Error(`[main-protect] updater fingerprint present but anchor missing in out/main.js: ${planned.missingRequired.join(', ')}`);
  }
  if (planned.missing.length > 0) {
    log?.(`[main-protect] updater anchor not present in this build (not required): ${planned.missing.join(', ')}`);
  }
  if (planned.changed) validateMainSourceSyntax(planned.source, mainJs);

  const settingsExists = existsSync(settingsPath);
  const settingsSource = settingsExists ? readFileSync(settingsPath, 'utf-8') : '';
  const settingsPlan = mergeMainProtectSettings(settingsSource);
  if (!settingsPlan.matched) {
    throw new Error(`[main-protect] cannot merge Cursor settings at ${settingsPath}: ${settingsPlan.error || 'unknown error'}`);
  }

  let mainChanged = false;
  if (planned.changed) {
    createBackup(mainJs, MAIN_PROTECT_TAG, log);
    writeFileSync(mainJs, planned.source);
    updateChecksums(paths, [mainJs], MAIN_PROTECT_TAG, log);
    mainChanged = true;
    log?.('[main-protect] Disabled Cursor updates and agent-harness updater in out/main.js');
  } else {
    log?.('[main-protect] out/main.js already protected');
  }

  let settingsChanged = false;
  if (!settingsExists || settingsPlan.changed) {
    if (!settingsExists) {
      mkdirSync(dirname(settingsPath), { recursive: true });
      writeFileSync(settingsPath, '{}\n');
    }
    createBackup(settingsPath, MAIN_PROTECT_SETTINGS_TAG, log);
    writeFileSync(settingsPath, settingsPlan.changed ? settingsPlan.source : settingsSource);
    settingsChanged = true;
    log?.(`[main-protect] Locked Cursor updater settings (${Object.keys(MAIN_PROTECT_SETTINGS).join(', ')})`);
  } else {
    log?.('[main-protect] Cursor updater settings already locked');
  }

  return {
    mainChanged,
    settingsChanged,
    mainPatched: planned.missingRequired.length === 0,
    settingsPatched: true,
    patched: true,
  };
}

function removeSettingsBackups(settingsPath) {
  const dir = dirname(settingsPath);
  const base = basename(settingsPath);
  const prefix = `${base}.backup-byok-${MAIN_PROTECT_SETTINGS_TAG}-`;
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(prefix)) continue;
    try {
      unlinkSync(join(dir, name));
      removed++;
    } catch {}
  }
  return removed;
}

/**
 * Revert only the setting values we actually changed (target -> original value from backup),
 * and never overwrite the whole settings.json: user edits made after install must survive
 * uninstall/update. Keys we inserted are left in place (harmless protective defaults).
 */
function restoreSettingsSurgically(settingsPath, log) {
  const dir = dirname(settingsPath);
  const base = basename(settingsPath);
  const prefix = `${base}.backup-byok-${MAIN_PROTECT_SETTINGS_TAG}-`;
  if (!existsSync(dir)) return 0;
  const backups = readdirSync(dir).filter(name => name.startsWith(prefix)).sort();
  if (backups.length === 0) return 0;

  const backupPath = join(dir, backups[0]);
  try {
    if (existsSync(settingsPath)) {
      const original = parseRootObjectProperties(readFileSync(backupPath, 'utf-8'));
      const current = parseRootObjectProperties(readFileSync(settingsPath, 'utf-8'));
      if (original.ok && current.ok) {
        let text = readFileSync(settingsPath, 'utf-8');
        const edits = [];
        for (const entry of SETTING_ENTRIES) {
          const originalProp = original.properties.find(prop => prop.key === entry.key);
          if (!originalProp) continue; // key did not exist before install; leave protective default
          const originalLiteral = readFileSync(backupPath, 'utf-8').slice(originalProp.valueStart, originalProp.valueEnd).trim();
          for (const prop of current.properties) {
            if (prop.key !== entry.key) continue;
            const currentLiteral = text.slice(prop.valueStart, prop.valueEnd).trim();
            if (currentLiteral === entry.literal && originalLiteral !== entry.literal) {
              edits.push({ start: prop.valueStart, end: prop.valueEnd, text: originalLiteral });
            }
          }
        }
        if (edits.length > 0) {
          edits.sort((a, b) => b.start - a.start);
          for (const edit of edits) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
          writeFileSync(settingsPath, text);
          log?.(`  Restored [${MAIN_PROTECT_SETTINGS_TAG}]: settings values (${edits.length})`);
        } else {
          log?.('  Settings kept as-is (no untouched protected keys to revert)');
        }
      }
    }
  } catch (error) {
    log?.(`  Settings restore skipped: ${error.message}`);
  }
  removeSettingsBackups(settingsPath);
  return 1;
}

export function restoreMainProtection(paths, log) {
  const { mainJs, settingsPath } = getMainProtectTargets(paths);
  let restored = 0;
  if (restoreBackup(mainJs, MAIN_PROTECT_TAG, log)) restored++;
  restored += restoreSettingsSurgically(settingsPath, log);
  return restored;
}
