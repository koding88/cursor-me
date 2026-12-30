/**
 * Chat code block defaults: Wrap lines + Show line numbers ON by default.
 *
 * Cursor's code block component (workbench.anysphere-ui.js) takes `wordWrap` and
 * `showLineNumbers` props and defaults both to false when omitted. Chat markdown omits them,
 * so every code block starts unwrapped/unnumbered and the user has to toggle the gear menu.
 *
 * We locate the code block component via its `Er().codeBlock.actions` anchor, read the two
 * destructured prop aliases (minified names change per build), and flip only their
 * `alias===void 0?!1:alias` default from false to true. Callers that explicitly pass false
 * keep their behavior.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import * as acorn from 'acorn';
import { createBackup } from './backup.js';
import { updateChecksums } from './checksum.js';

const ANCHOR_TEXT = 'Er().codeBlock.actions';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function propertyKey(prop) {
  if (!prop || prop.type !== 'Property') return undefined;
  if (prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return undefined;
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) child.forEach(c => {
      if (c && typeof c === 'object' && c.type) walk(c, visit);
    });
    else if (child && typeof child === 'object' && child.type) walk(child, visit);
  }
}

function findPropAliases(ast) {
  let wordWrap;
  let showLineNumbers;
  walk(ast, (node) => {
    if (node.type !== 'ObjectPattern' || !Array.isArray(node.properties)) return;
    for (const prop of node.properties) {
      const key = propertyKey(prop);
      if (key === 'wordWrap' && prop.value?.type === 'Identifier') wordWrap = prop.value.name;
      if (key === 'showLineNumbers' && prop.value?.type === 'Identifier') showLineNumbers = prop.value.name;
    }
  });
  return { wordWrap, showLineNumbers };
}

function findCodeBlockFunction(code, anchorIndex) {
  const windowStart = Math.max(0, anchorIndex - 60_000);
  const starts = [];
  const re = /function\s+[A-Za-z_$][\w$]*\s*\(/g;
  re.lastIndex = windowStart;
  let m;
  while ((m = re.exec(code)) && m.index < anchorIndex) {
    starts.push(m.index);
  }
  // Closest function first.
  for (let i = starts.length - 1; i >= 0; i--) {
    const start = starts[i];
    let ast;
    try {
      ast = acorn.parseExpressionAt(code, start, { ecmaVersion: 2022, sourceType: 'script' });
    } catch {
      continue;
    }
    if (!ast || (ast.type !== 'FunctionExpression' && ast.type !== 'FunctionDeclaration')) continue;
    if (ast.end <= anchorIndex) continue;
    const body = code.slice(ast.start, ast.end);
    if (!body.includes(ANCHOR_TEXT)) continue;
    const aliases = findPropAliases(ast);
    if (!aliases.wordWrap || !aliases.showLineNumbers) continue;
    return { start: ast.start, end: ast.end, name: ast.id?.name || '', body, aliases };
  }
  return null;
}

/**
 * @param {string} code
 * @returns {{ present: boolean, matched: boolean, patched: boolean, changed: boolean, source: string, reason?: string, aliases?: object }}
 */
export function patchCodeBlockDefaultsSource(code) {
  const anchorIndex = code.indexOf(ANCHOR_TEXT);
  if (anchorIndex === -1) {
    return { present: false, matched: false, patched: false, changed: false, source: code, reason: 'anchor not found' };
  }
  const target = findCodeBlockFunction(code, anchorIndex);
  if (!target) {
    return { present: true, matched: false, patched: false, changed: false, source: code, reason: 'code block component not found' };
  }

  const edits = [];
  const details = {};
  for (const [propName, alias] of Object.entries({ wordWrap: target.aliases.wordWrap, showLineNumbers: target.aliases.showLineNumbers })) {
    const a = escapeRegExp(alias);
    const re = new RegExp(`(?<![\\w$])${a}\\s*===\\s*void 0\\s*\\?\\s*!([01])\\s*:\\s*${a}(?![\\w$])`, 'g');
    const matches = [...target.body.matchAll(re)];
    if (matches.length !== 1) {
      return {
        present: true,
        matched: false,
        patched: false,
        changed: false,
        source: code,
        reason: `default pattern for ${propName} (${alias}) found ${matches.length} time(s)`,
        aliases: target.aliases,
      };
    }
    const match = matches[0];
    const full = match[0];
    const flag = match[1];
    const flagOffsetInMatch = full.indexOf('!1') !== -1 ? full.indexOf('!1') : full.indexOf('!0');
    const absolute = target.start + match.index + flagOffsetInMatch;
    if (flag === '1') {
      edits.push({ start: absolute, end: absolute + 2, text: '!0' });
    }
    details[propName] = flag === '0';
  }

  const patched = details.wordWrap === true && details.showLineNumbers === true;
  if (edits.length === 0) {
    return {
      present: true,
      matched: true,
      patched,
      changed: false,
      source: code,
      aliases: target.aliases,
    };
  }

  edits.sort((a, b) => b.start - a.start);
  let source = code;
  for (const edit of edits) {
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  }
  return {
    present: true,
    matched: true,
    patched,
    changed: true,
    source,
    aliases: target.aliases,
  };
}

export function inspectCodeBlockDefaultsPatch(paths) {
  const file = paths.anysphereUiJs;
  if (!file || !existsSync(file)) {
    return { present: false, matched: false, patched: false, changed: false, target: file };
  }
  const code = readFileSync(file, 'utf-8');
  const result = patchCodeBlockDefaultsSource(code);
  return { ...result, target: file };
}

export function patchCodeBlockDefaults(paths, log) {
  const file = paths.anysphereUiJs;
  if (!file || !existsSync(file)) {
    log?.('[code-block] workbench.anysphere-ui.js not found, skipping');
    return false;
  }
  const code = readFileSync(file, 'utf-8');
  const result = patchCodeBlockDefaultsSource(code);
  if (!result.present) {
    log?.('[code-block] code block component not present in this build, skipping');
    return false;
  }
  if (!result.matched) {
    log?.(`[code-block] WARNING: ${result.reason} — skipping`);
    return false;
  }
  if (!result.changed) {
    log?.('[code-block] Wrap lines + Show line numbers defaults already ON');
    return true;
  }
  createBackup(file, 'code-block-defaults', log);
  writeFileSync(file, result.source);
  updateChecksums(paths, [file], 'code-block-defaults', log);
  log?.('[code-block] Wrap lines + Show line numbers now default ON');
  return true;
}
