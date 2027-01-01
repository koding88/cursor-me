import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as mod from './agents-settings.js';

const SCRIPT = mod.AGENTS_SETTINGS_SCRIPT;
const SOURCE = readFileSync(new URL('./agents-settings.js', import.meta.url), 'utf8');

// ── Minimal DOM: only what the script touches ──
class FakeNode {
  constructor(doc, tag, text) {
    this.ownerDocument = doc;
    this.tagName = tag ? tag.toUpperCase() : undefined;
    this.nodeType = tag ? 1 : 3;
    this.nodeValue = tag ? null : text;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this.style = { getPropertyValue(k) { return this[k] ?? ''; }, setProperty(k, v) { this[k] = v; } };
    this.className = '';
    this.value = '';
    this.disabled = false;
    this.checked = false;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get parentElement() { return this.parentNode; }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  get nextElementSibling() {
    const all = this.parentNode ? this.parentNode.children : [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get isConnected() { return this.ownerDocument.body.contains(this); }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) {
    this.childNodes = v === '' ? [] : [Object.assign(new FakeNode(this.ownerDocument, null, String(v)), { parentNode: this })];
  }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  removeChild(n) {
    assert.equal(n.parentNode, this);
    if (n.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.childNodes.splice(this.childNodes.indexOf(n), 1);
    n.parentNode = null;
    this.ownerDocument.mutated();
    return n;
  }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const at = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    assert.notEqual(at, -1, 'reference node must be a child');
    this.childNodes.splice(at, 0, n);
    n.parentNode = this;
    this.ownerDocument.mutated();
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (this.isConnected) this.ownerDocument.attributeChanged(k);
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  matches(sel) {
    return sel.split(',').some((part) => {
      if (part.trim() === ':hover') return this.hovered === true;
      const m = /^(\*|[a-z0-9]+)?((?:\[[^\]]+\])*)$/.exec(part.trim());
      assert.ok(m, 'unsupported selector ' + part);
      if (m[1] && m[1] !== '*' && m[1].toUpperCase() !== this.tagName) return false;
      return [...m[2].matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, k, v]) => {
        const have = k === 'type' && this.type ? this.type : this.getAttribute(k);
        return v === undefined ? have !== null : have === v;
      });
    });
  }
  closest(sel) { let n = this; for (; n; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) {
    return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  fire(type, init = {}) {
    const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    for (const f of this.ownerDocument.docListeners[type] ?? []) f(e);
    for (let n = this; n && !e.stopped; n = n.parentNode) for (const f of n.listeners[type] ?? []) f(e);
    return e;
  }
  click() { if (!this.disabled) this.fire('click'); }
  focus() { if (!this.disabled && this.isConnected) this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return { left: 10, right: 110, top: 10, bottom: 38, width: 100, height: 28 }; }
  scrollIntoView() {}
}

const STATE = {
  utilityModel: {
    modelId: 'auto-1', displayName: 'Auto One', providerName: 'Acme', source: 'automatic',
    candidates: [
      { modelId: 'm1', displayName: 'Model One', providerName: 'Acme', enabled: true },
      { modelId: 'm2', providerName: 'Beta', enabled: false },
    ],
  },
  defaultModel: {
    modelId: 'm1', source: 'automatic',
    candidates: [
      { modelId: 'm1', displayName: 'Model One', providerId: 'a', providerName: 'Acme', providerType: 'openai', enabled: true },
      { modelId: 'm2', displayName: 'Model Two', providerId: 'b', providerName: 'Beta', providerType: 'openai', enabled: true },
      { modelId: 'm3', displayName: 'Model Three', providerId: 'b', providerName: 'Beta', providerType: 'openai', enabled: false },
    ],
  },
  autoReviewModel: {
    modelId: 'm2', displayName: 'Model Two', providerId: 'b', providerName: 'Beta', providerType: 'openai', source: 'automatic',
    endpoint: '', effectiveEndpoint: 'https://default.example/v1', defaultEndpoint: 'https://default.example/v1', mode: 'chat',
    candidates: [
      { modelId: 'm1', displayName: 'Model One', providerId: 'a', providerName: 'Acme', providerType: 'openai', enabled: true },
      { modelId: 'm2', displayName: 'Model Two', providerId: 'b', providerName: 'Beta', providerType: 'openai', enabled: true },
      { modelId: 'm3', displayName: 'Model Three', providerId: 'b', providerName: 'Beta', providerType: 'openai', enabled: false },
    ],
  },
  utilityTestCases: [
    { id: 'commit', title: 'Commit message', description: 'Writes a commit message' },
    { id: 'branch', title: 'Branch name', description: 'Writes a branch name' },
  ],
  webTools: {
    search: { providers: [{ id: 'd', type: 'duckduckgo', enabled: true }], parallel: false, maxResults: 10 },
    fetch: { provider: 'builtin' },
  },
};
const CURSOR_HARNESS = {
  available: true, installed: true, version: '3.37.0-pre.25', generation: 'g3', channel: 'stable',
  ideVersion: '3.36.19', requiredCursor: '>=3.23.0-pre.17', compatible: true, compatibility: 'compatible',
  updateAvailable: false, latestVersion: null, updateSupported: true,
};
// A CLI harness as the server sends it: missing without a version, otherwise installed and up to date.
const external = (id, name, description, version, rest) => ({
  id, name, description, available: !!version, installed: !!version, version, detail: '', updateSupported: true, installable: true, managed: !!version,
  latestVersion: version, updateAvailable: version ? false : null, installing: false, ...rest,
});
const HARNESS = {
  mode: 'cursor',
  cursorHarness: CURSOR_HARNESS,
  harnesses: [
    { id: 'cursor', name: 'Cursor Agent Harness', description: "Cursor's own agent, running your BYOK models.", ...CURSOR_HARNESS },
    external('claude-code', 'Claude Code', 'Runs the claude CLI.', '2.1.358', { installHint: 'npm i -g @anthropic-ai/claude-code' }),
    external('opencode', 'opencode', 'Runs the opencode CLI.', '2.7.0'),
    external('codex', 'Codex', 'Runs the codex CLI.', null, { detail: 'Install it here, or put `codex` on your PATH.', installHint: 'npm i -g @openai/codex', latestVersion: '0.180.0' }),
    external('deepseek', 'DeepSeek Harness', 'Runs the DeepSeek agent.', '1.0.4'),
    external('zcode', 'ZCode', 'Runs the ZCode agent.', null),
    { id: 'ccursor', name: 'CCursor', description: 'Built-in agent loop. Works with any BYOK model.', available: true, installed: true, version: null, updateSupported: false, installable: false, managed: false, latestVersion: null, updateAvailable: null, installing: false },
  ],
};
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mount({ thirdParty = true, title = 'Agents', respond, native = {} } = {}) {
  const observers = [];
  const themeObservers = [];
  const attributeObservers = [];
  const doc = {
    docListeners: {}, adoptedStyleSheets: [], mutated: () => observers.forEach((f) => queueMicrotask(f)),
    attributeChanged: (k) => attributeObservers.forEach((o) => { if (o.filter.includes(k)) queueMicrotask(o.f); }),
  };
  doc.createElement = (t) => new FakeNode(doc, t);
  doc.createElementNS = (_ns, t) => new FakeNode(doc, t);
  doc.addEventListener = (t, f) => (doc.docListeners[t] ??= []).push(f);
  doc.removeEventListener = (t, f) => { doc.docListeners[t] = (doc.docListeners[t] ?? []).filter((x) => x !== f); };
  doc.body = new FakeNode(doc, 'body');
  doc.activeElement = doc.body;
  doc.querySelectorAll = (s) => doc.body.querySelectorAll(s);
  doc.querySelector = (s) => doc.body.querySelector(s);

  const h = (tag, attrs = {}, ...kids) => {
    const n = doc.createElement(tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    for (const k of kids) {
      if (typeof k === 'string') n.appendChild(new FakeNode(doc, null, k));
      else n.appendChild(k);
    }
    return n;
  };
  const row = (label, on = false) => {
    const control = h('button', { role: 'switch', 'aria-checked': String(on), 'data-state': on ? 'checked' : 'unchecked' });
    control.clicks = 0;
    control.set = (v) => { control.setAttribute('aria-checked', String(v)); control.setAttribute('data-state', v ? 'checked' : 'unchecked'); };
    control.addEventListener('click', () => { control.clicks++; if (!control.inert) control.set(control.getAttribute('aria-checked') !== 'true'); });
    return h('div', { 'data-row': label }, h('div', {}, h('div', {}, label), h('div', {}, 'Description')), h('div', {}, control));
  };
  const searchRow = row('Web Search Tool', native.search ?? true);
  const acceptRow = row('Auto-Accept Web Search', native.accept ?? false);
  const fetchRow = row('Web Fetch Tool', native.fetch ?? true);
  const legacyRow = row('Legacy Terminal Tool');
  const syncRow = row('Sync Skills for Cloud Agents');
  const card = h('div', { 'data-card': '' }, row('Other'), searchRow, acceptRow, fetchRow, legacyRow, syncRow, row('Last'));
  const context = h('div', {}, h('div', {}, 'Context and Tools'), card);
  const third = h('div', {}, h('div', {}, 'Third-Party Imports'), h('div', {}, row('Import')));
  const nativeButton = () => h('button', { role: 'combobox', 'data-native': '' }, 'Grok Build Default');
  const defaultRow = h('div', {}, h('div', {}, h('div', {}, 'Default Model'), h('div', {}, 'What model new agents use by default')), h('div', {}, nativeButton()));
  const body = h('div', {}, h('div', {}, h('div', {}, 'Run Mode'), h('div', {}, row('Auto-Run'), defaultRow)), context, ...(thirdParty ? [third] : []));
  const root = h('div', { 'data-component': 'glass-settings-tab' }, h('h1', {}, title), body);
  doc.body.appendChild(root);

  const server = structuredClone(STATE);
  server.harness = structuredClone(HARNESS);
  const calls = [];
  const copied = [];
  const tested = new Set();
  const fetchImpl = async (url, opts = {}) => {
    const path = url.replace('http://127.0.0.1:39831', '');
    const payload = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ path, method: opts.method ?? 'GET', body: payload });
    let out = respond ? await respond(path, payload, server, calls) : undefined;
    if (out === undefined) {
      if (path === '/ccursor/state') out = server;
      else if (path === '/ccursor/web-tools') out = { ok: true, webTools: (server.webTools = payload.config) };
      else if (path === '/ccursor/utility-model/test') out = { ok: true, caseId: payload.caseId, modelId: payload.modelId, output: 'out-' + payload.caseId, durationMs: 12 };
      else if (path === '/ccursor/utility-model') out = server.utilityModel = { ...server.utilityModel, modelId: payload.modelId || 'auto-1', displayName: '', source: payload.modelId ? 'configured' : 'automatic' };
      else if (path === '/ccursor/default-model') {
        const { configuredModelId, ...rest } = server.defaultModel;
        out = server.defaultModel = { ...rest, modelId: payload.modelId || 'm1', source: payload.modelId ? 'configured' : 'automatic', ...(payload.modelId ? { configuredModelId: payload.modelId } : {}) };
      }
      else if (path === '/ccursor/auto-review-model/test') {
        tested.add(payload.modelId + '|' + payload.endpoint);
        out = { ok: true, mode: 'chat', endpoint: payload.endpoint || 'https://default.example/v1', decision: 'ALLOW', durationMs: 7 };
      }
      else if (path === '/ccursor/auto-review-model') {
        if (payload.modelId && !tested.has(payload.modelId + '|' + payload.endpoint)) return { ok: false, status: 400, json: async () => ({ error: 'Test this model first' }) };
        const { configuredModelId, ...rest } = server.autoReviewModel;
        out = server.autoReviewModel = { ...rest, modelId: payload.modelId || 'm2', endpoint: payload.endpoint ?? '', source: payload.modelId ? 'configured' : 'automatic', ...(payload.modelId ? { configuredModelId: payload.modelId } : {}) };
      }
      else if (path === '/ccursor/web-tools/test') out = { ok: true, result: { total: 3, diagnostics: [{ provider: 'duckduckgo', ok: true, elapsedMs: 41, count: 3, topDomain: 'example.com' }] } };
      else if (path === '/ccursor/harness' && opts.method === 'POST') out = server.harness = { ...server.harness, mode: payload.mode };
      else if (path === '/ccursor/harness') out = server.harness;
      else if (path === '/ccursor/harness/check') out = server.harness;
      else if (path === '/ccursor/harness/install') {
        const h = server.harness.harnesses.find((x) => x.id === payload.mode), action = h.installed ? 'updated' : 'installed';
        Object.assign(h, { available: true, installed: true, managed: true, version: h.latestVersion, updateAvailable: false });
        out = { ok: true, action, version: h.version, ...server.harness };
      }
      else if (path === '/ccursor/harness/update') {
        const h = server.harness.cursorHarness;
        const from = h.version;
        h.version = h.latestVersion || h.version;
        h.updateAvailable = false;
        h.latestVersion = null;
        Object.assign(server.harness.harnesses[0], h);
        out = { ok: true, updated: true, fromVersion: from, toVersion: h.version, version: h.version, restartRequired: true, state: server.harness };
      }
    }
    const copy = structuredClone(out);
    if (copy?.httpStatus) return { ok: false, status: copy.httpStatus, json: async () => copy.body };
    return { ok: true, status: 200, json: async () => copy };
  };
  const windowListeners = {};
  const ctx = {
    document: doc, fetch: fetchImpl, console, navigator: { clipboard: { writeText: async (v) => { copied.push(v); } } }, innerWidth: 1000, innerHeight: 800,
    setTimeout: (f, ms) => setTimeout(f, (ms || 0) / 30), clearTimeout, setInterval: () => 0,
    addEventListener: (t, f) => (windowListeners[t] ??= []).push(f), removeEventListener() {},
    getComputedStyle: (n) => ({ display: 'block', flexDirection: 'row', paddingLeft: '12px', paddingRight: '12px', marginTop: '0px', marginBottom: '0px', ...n.computed }),
    MutationObserver: class { constructor(f) { this.f = f; } observe(_n, o) {
      if (o.childList) observers.push(this.f);
      else if (o.attributeFilter.includes('aria-checked')) attributeObservers.push({ f: this.f, filter: o.attributeFilter });
      else themeObservers.push(this.f);
    } },
    CSSStyleSheet: class { replaceSync(css) { this.css = css; } },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = () => vm.runInContext(SCRIPT, ctx);
  run();
  const panel = (k) => doc.querySelector('[data-ccas-panel="' + k + '"]');
  const button = (k, label, n = 0) => panel(k).querySelectorAll('button').filter((b) => b.textContent === label)[n];
  const labelled = (k, label) => panel(k)?.querySelectorAll('*').find((x) => x.getAttribute('aria-label') === label);
  const type = (node, v) => { node.value = v; node.fire('input'); };
  return { doc, root, body, card, context, third, searchRow, acceptRow, fetchRow, legacyRow, syncRow, defaultRow, nativeButton, row, calls, copied, server, h, run, panel, button, labelled, type, ctx, refresh: () => windowListeners.focus.forEach((f) => f()), themeChanged: () => themeObservers.forEach((f) => f()) };
}

// 'search' and 'fetch' are tabs of the one Web Tools section; 'utility' expands its own section.
// Auto-Review is always expanded, so it needs no opening.
async function opened(what, opts) {
  const p = mount(opts);
  await wait();
  if (what === 'utility') p.button('utility', 'Configure').click();
  if (what === 'fetch') p.button('web', 'Fetch').click();
  await wait();
  return p;
}
const posts = (p, path) => p.calls.filter((c) => c.method === 'POST' && c.path === path);

// ── Static contract ──
test('exports a script that parses', () => {
  assert.equal(typeof SCRIPT, 'string');
  assert.doesNotThrow(() => new Function(SCRIPT));
});

test('script has no backticks, HTML sinks or native selects', () => {
  assert.ok(!SCRIPT.includes('`'));
  assert.equal(SOURCE.split('`').length - 1, 2, 'only the template delimiters');
  assert.doesNotMatch(SCRIPT, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(SCRIPT, /createElement\(["']select|el\(["'](select|option)["']/);
  assert.doesNotMatch(SCRIPT, /outline:\s*(none|0)|monospace/);
});

test('script names its guard, anchors, endpoints and dropdown roles', () => {
  for (const s of [
    '__ccursorAgentsSettings', 'glass-settings-tab', 'Web Search Tool', 'Web Fetch Tool', 'Auto-Accept Web Search', 'Legacy Terminal Tool', 'Sync Skills for Cloud Agents',
    'Context and Tools', 'Third-Party Imports', 'Utility Model', 'Auto-Review', 'Agent Harness', 'MutationObserver',
    '/ccursor/state', '/ccursor/web-tools', '/ccursor/web-tools/test', '/ccursor/utility-model', '/ccursor/utility-model/test', '/ccursor/default-model', '/ccursor/auto-review-model', '/ccursor/auto-review-model/test', '/ccursor/harness', '/ccursor/harness/update', '/ccursor/harness/install', '/ccursor/harness/check', 'Press Space to switch.',
    'listbox', 'combobox', 'aria-expanded', 'aria-activedescendant', 'ArrowDown', 'ArrowUp', 'Escape', ':focus-visible', 'radiogroup', 'tablist', 'tabpanel', 'aria-checked', 'prefers-reduced-motion',
  ]) assert.ok(SCRIPT.includes(s), s);
});

// ── Placement ──
test('the sections sit between Context and Tools and Third-Party Imports', async () => {
  const p = mount();
  await wait();
  assert.ok(p.context.nextElementSibling === p.panel('harness'));
  assert.ok(p.panel('harness').nextElementSibling === p.panel('utility'));
  assert.ok(p.panel('utility').nextElementSibling === p.panel('web'));
  assert.ok(p.panel('auto') && p.panel('web').nextElementSibling === p.panel('auto'));
  assert.ok(p.panel('auto').nextElementSibling === p.third);
  assert.deepEqual(['harness', 'utility', 'web', 'auto'].map((k) => p.panel(k).children[0].textContent), ['Agent Harness', 'Utility Model', 'Web Tools', 'Auto-Review']);
});

test('the native web tool rows stay in the DOM and are only marked hidden', async () => {
  const p = mount();
  const rows = [...p.card.children];
  const text = p.card.textContent;
  await wait();
  assert.deepEqual(p.card.children, rows);
  for (const n of [p.searchRow, p.acceptRow, p.fetchRow]) assert.equal(n.getAttribute('data-ccas-hidden'), '');
  assert.equal(p.card.querySelectorAll('[data-ccas-panel]').length, 0);
  assert.equal(p.card.textContent, text);
  for (const n of [p.card, p.searchRow, p.fetchRow]) assert.deepEqual(Object.keys(n.style), ['getPropertyValue', 'setProperty']);
});

test('sections go to the end of the tab body without Third-Party Imports', async () => {
  const p = mount({ thirdParty: false });
  await wait();
  assert.ok(p.panel('auto') && p.body.lastElementChild === p.panel('auto'));
  assert.ok(p.panel('auto') && p.panel('web').nextElementSibling === p.panel('auto'));
  assert.equal(p.panel('utility').nextElementSibling, p.panel('web'));
});

test('other settings tabs are left alone, and panels go when the tab changes', async () => {
  const other = mount({ title: 'Models' });
  await wait();
  assert.equal(other.doc.querySelectorAll('[data-ccas-panel]').length, 0);
  assert.equal(other.calls.length, 0);
  const p = mount();
  await wait();
  p.root.querySelector('h1').textContent = 'Models';
  p.doc.mutated();
  await wait();
  assert.equal(p.doc.querySelectorAll('[data-ccas-panel]').length, 0);
});

test('unrelated mutations keep the same nodes; removed panels return once', async () => {
  const p = await opened('search');
  const before = p.panel('web');
  p.card.appendChild(p.h('div', {}, 'noise'));
  await wait();
  assert.equal(p.panel('web'), before);
  before.parentNode.removeChild(before);
  await wait();
  assert.equal(p.panel('utility').nextElementSibling, before);
  p.run();
  await wait();
  assert.equal(p.doc.querySelectorAll('[data-ccas-panel]').length, 5, 'harness, web, utility, auto-review and the default model control');
});

// ── Web tools ──
test('search tab shows all nine providers, and key inputs only for enabled ones', async () => {
  const p = await opened('search');
  for (const n of ['DuckDuckGo', 'Exa', 'Tavily', 'Brave Search', 'Jina', 'Firecrawl', 'Serper', 'Bocha', 'SearXNG', 'Parallel search', 'Max results']) {
    assert.ok(p.panel('web').textContent.includes(n), n);
  }
  assert.equal(p.panel('web').querySelectorAll('input').length, 1, 'only the test query');
  p.labelled('web', 'Firecrawl').click();
  await wait();
  assert.ok(p.labelled('web', 'Firecrawl API key'));
  assert.ok(p.labelled('web', 'Firecrawl base URL'));
  assert.equal(p.panel('web').querySelectorAll('input').length, 3);
});

test('every provider tile has its own icon', async () => {
  const p = await opened('search');
  const icons = () => p.panel('web').querySelectorAll('label').filter((n) => n.className.startsWith('ccas-tile')).map((n) => {
    const svg = n.querySelector('svg');
    assert.ok(svg.querySelector('path').getAttribute('d'), n.textContent);
    assert.equal(svg.getAttribute('stroke'), 'currentColor');
    return svg.getAttribute('data-ccas-icon');
  });
  assert.deepEqual(icons(), ['duckduckgo', 'exa', 'tavily', 'brave', 'jina', 'firecrawl', 'serper', 'bocha', 'searxng']);
  p.button('web', 'Fetch').click();
  await wait();
  assert.deepEqual(icons(), ['builtin', 'jina', 'firecrawl']);
  assert.match(p.panel('web').textContent, /Built-in \(supermarkdown\)/);
});

test('arrow keys move between the tabs and keep focus on the selected one', async () => {
  const p = await opened('search');
  const tab = () => p.doc.querySelectorAll('[role="tab"]').find((t) => t.getAttribute('aria-selected') === 'true');
  assert.equal(tab().textContent, 'Search');
  tab().focus();
  tab().fire('keydown', { key: 'ArrowRight' });
  await wait();
  assert.equal(tab().textContent, 'Fetch');
  assert.equal(p.doc.activeElement, tab());
  assert.ok(p.doc.querySelector('[role="radiogroup"]'));
  assert.equal(p.labelled('web', 'Max results'), undefined);
});

test('typing does not rebuild the section', async () => {
  const p = await opened('search');
  p.labelled('web', 'Exa').click();
  await wait();
  const node = p.panel('web');
  p.type(p.labelled('web', 'Exa API key'), 'abc');
  p.type(p.labelled('web', 'Test query'), 'q');
  await wait();
  assert.equal(p.panel('web'), node);
  assert.match(node.textContent, /Unsaved changes/);
});

test('enabling a provider reveals its secret input and keeps focus on the switch', async () => {
  const p = await opened('search');
  const box = p.labelled('web', 'Exa');
  assert.equal(box.getAttribute('role'), 'switch');
  assert.equal(box.getAttribute('aria-checked'), 'false');
  box.focus();
  box.click();
  await wait();
  assert.equal(p.labelled('web', 'Exa API key').type, 'password');
  assert.equal(p.doc.activeElement, p.labelled('web', 'Exa'));
  assert.notEqual(p.doc.activeElement, box);
  assert.equal(p.doc.activeElement.getAttribute('aria-checked'), 'true');
});

test('a rebuild waits until the pressed pointer is released', async () => {
  const p = await opened('search');
  const node = p.panel('web');
  const box = p.labelled('web', 'Exa');
  node.fire('pointerdown');
  box.click();
  await wait();
  assert.equal(p.panel('web'), node);
  node.fire('pointerup');
  await wait();
  assert.notEqual(p.panel('web'), node);
});

test('search and fetch edits share one draft and save together', async () => {
  const p = await opened('search');
  const box = p.labelled('web', 'Exa');
  box.click();
  await wait();
  p.type(p.labelled('web', 'Exa API key'), ' key-1 ');
  p.button('web', 'Fetch').click();
  await wait();
  const radio = p.labelled('web', 'Firecrawl');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.type(p.labelled('web', 'Firecrawl API key'), 'fc');
  assert.match(p.panel('web').textContent, /Unsaved changes/);
  p.button('web', 'Save').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools');
  const exa = body.config.search.providers.find((x) => x.type === 'exa');
  assert.deepEqual([exa.enabled, exa.apiKey], [true, 'key-1']);
  assert.equal(body.config.fetch.provider, 'firecrawl');
  assert.equal(body.config.fetch.firecrawl.apiKey, 'fc');
  assert.doesNotMatch(p.panel('web').textContent, /Unsaved changes/);
});

test('saving fetch keeps search changes made elsewhere since load', async () => {
  const p = await opened('fetch');
  p.server.webTools.search.maxResults = 25;
  const radio = p.labelled('web', 'Jina Reader');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.button('web', 'Save').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools');
  assert.equal(body.config.search.maxResults, 25);
  assert.equal(body.config.fetch.provider, 'jina');
});

test('an enabled provider without its key is not saved', async () => {
  const p = await opened('search');
  const box = p.labelled('web', 'SearXNG');
  box.click();
  await wait();
  p.button('web', 'Save').click();
  await wait();
  assert.equal(posts(p, '/ccursor/web-tools').length, 0);
  assert.match(p.panel('web').textContent, /SearXNG needs a base URL/);
});

test('search test posts the draft and shows diagnostics', async () => {
  const p = await opened('search');
  assert.equal(p.button('web', 'Test').disabled, true);
  p.type(p.labelled('web', 'Test query'), 'hello');
  assert.equal(p.button('web', 'Test').disabled, false);
  p.button('web', 'Test').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools/test');
  assert.equal(body.query, 'hello');
  assert.ok(Array.isArray(body.search.providers));
  assert.match(p.panel('web').textContent, /DuckDuckGo.*3 results.*41 ms.*example\.com/);
});

test('a failed save shows the server error and keeps the draft', async () => {
  const p = await opened('fetch', { respond: (path) => (path === '/ccursor/web-tools' ? { ok: false, error: 'disk full' } : undefined) });
  const radio = p.labelled('web', 'Jina Reader');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.button('web', 'Save').click();
  await wait();
  assert.match(p.panel('web').textContent, /disk full/);
  assert.equal(p.labelled('web', 'Jina Reader').checked, true);
});

// ── Native web switches ──
const nativeOf = (row) => row.querySelector('[role="switch"]');
const checked = (p, label) => p.labelled('web', label)?.getAttribute('aria-checked');

test('Web Search and Auto-Accept show the native state and sit above the providers', async () => {
  const p = await opened('search', { native: { search: true, accept: true } });
  assert.deepEqual([checked(p, 'Web Search'), checked(p, 'Auto-Accept'), checked(p, 'Web Fetch')], ['true', 'true', undefined]);
  const all = p.panel('web').querySelectorAll('*');
  const at = (label) => all.indexOf(p.labelled('web', label));
  assert.ok(at('Web Search') < at('Auto-Accept') && at('Auto-Accept') < at('Search providers'));
});

test('the Web Search switch clicks the native one, and Auto-Accept shows only while it is on', async () => {
  const p = await opened('search', { native: { search: false, accept: true } });
  assert.deepEqual([checked(p, 'Web Search'), checked(p, 'Auto-Accept')], ['false', undefined]);
  p.labelled('web', 'Web Search').focus();
  p.labelled('web', 'Web Search').click();
  await wait();
  assert.equal(nativeOf(p.searchRow).clicks, 1);
  assert.deepEqual([checked(p, 'Web Search'), checked(p, 'Auto-Accept')], ['true', 'true']);
  assert.ok(p.doc.activeElement === p.labelled('web', 'Web Search'));
  p.labelled('web', 'Auto-Accept').click();
  await wait();
  assert.equal(nativeOf(p.acceptRow).clicks, 1);
  assert.equal(checked(p, 'Auto-Accept'), 'false');
  assert.doesNotMatch(p.panel('web').textContent, /Unsaved changes/);
  assert.equal(posts(p, '/ccursor/web-tools').length, 0);
});

test('Auto-Accept follows a native row that exists only while search is on', async () => {
  const p = mount({ native: { search: false } });
  p.card.removeChild(p.acceptRow);
  await wait();
  nativeOf(p.searchRow).click();
  await wait();
  assert.deepEqual([checked(p, 'Web Search'), checked(p, 'Auto-Accept')], ['true', undefined]);
  p.card.insertBefore(p.acceptRow, p.fetchRow);
  await wait();
  assert.equal(checked(p, 'Auto-Accept'), 'false');
  assert.equal(p.acceptRow.getAttribute('data-ccas-hidden'), '');
});

test('the Web Fetch switch follows the native one both ways', async () => {
  const p = await opened('fetch', { native: { fetch: false } });
  assert.deepEqual([checked(p, 'Web Fetch'), checked(p, 'Web Search')], ['false', undefined]);
  p.labelled('web', 'Web Fetch').click();
  await wait();
  assert.equal(nativeOf(p.fetchRow).clicks, 1);
  assert.equal(checked(p, 'Web Fetch'), 'true');
  nativeOf(p.fetchRow).set(false);
  await wait();
  assert.equal(checked(p, 'Web Fetch'), 'false');
  assert.equal(nativeOf(p.fetchRow).clicks, 1, 'showing a native change must not click back');
});

test('attribute changes that do not alter the shown state do not rebuild', async () => {
  const p = await opened('search');
  const node = p.panel('web');
  nativeOf(p.searchRow).set(true);
  nativeOf(p.card.children[0]).set(true);
  await wait();
  assert.ok(p.panel('web') === node);
});

test('a native switch that refuses the click leaves ours unchanged', async () => {
  const p = await opened('search');
  nativeOf(p.searchRow).inert = true;
  p.labelled('web', 'Web Search').click();
  await wait();
  assert.equal(nativeOf(p.searchRow).clicks, 1);
  assert.equal(checked(p, 'Web Search'), 'true');
});

test('the native switches stay reachable while the local server is down', async () => {
  let down = true;
  const p = await opened('search', { respond: () => { if (down) throw new Error('refused'); } });
  assert.match(p.panel('web').textContent, /refused/);
  p.labelled('web', 'Web Search').click();
  await wait();
  assert.equal(nativeOf(p.searchRow).getAttribute('aria-checked'), 'false');
  assert.equal(checked(p, 'Web Search'), 'false');
  down = false; // ends the retries, which would keep the test process alive
});

// ── Switches and secret inputs ──
test('no checkboxes are rendered and Parallel search flips in place', async () => {
  const p = await opened('search');
  assert.equal(p.doc.querySelectorAll('input[type="checkbox"]').length, 0);
  assert.equal(p.panel('web').querySelectorAll('[role="switch"]').length, 12, 'nine providers, parallel, Web Search and Auto-Accept');
  const node = p.panel('web');
  const parallel = p.labelled('web', 'Parallel search');
  parallel.click();
  await wait();
  assert.ok(p.panel('web') === node, 'no rebuild needed');
  assert.equal(parallel.getAttribute('aria-checked'), 'true');
  assert.match(node.textContent, /Unsaved changes/);
  parallel.click();
  assert.equal(parallel.getAttribute('aria-checked'), 'false');
  assert.doesNotMatch(node.textContent, /Unsaved changes/);
});

const iconOf = (b) => b.querySelector('svg').getAttribute('data-ccas-icon');

test('every key input has show and copy buttons inside its wrapper, hidden while empty', async () => {
  const p = await opened('search');
  const check = (name) => {
    const label = name + ' API key';
    const input = p.labelled('web', label);
    const eye = p.labelled('web', 'Show ' + label);
    const copy = p.labelled('web', 'Copy ' + label);
    assert.equal(input.parentNode.className, 'ccas-secret', label);
    assert.deepEqual(input.parentNode.children, [input, eye, copy], label);
    for (const b of [eye, copy]) {
      assert.deepEqual([b.tagName, b.type, b.hidden], ['BUTTON', 'button', true], label);
    }
    p.type(input, 'k');
    assert.deepEqual([eye.hidden, copy.hidden], [false, false], label);
    p.type(input, '');
    assert.deepEqual([eye.hidden, copy.hidden], [true, true], label);
  };
  for (const n of ['Exa', 'Tavily', 'Brave Search', 'Jina', 'Firecrawl', 'Serper', 'Bocha']) {
    p.labelled('web', n).click();
    await wait();
    check(n);
  }
  p.button('web', 'Fetch').click();
  await wait();
  for (const n of ['Jina Reader', 'Firecrawl']) {
    p.labelled('web', n).fire('change');
    await wait();
    check(n);
  }
});

test('the eye shows the key, survives a rebuild, and resets when the tab changes', async () => {
  const p = await opened('search');
  p.labelled('web', 'Exa').click();
  await wait();
  const input = () => p.labelled('web', 'Exa API key');
  p.type(input(), 'secret');
  p.labelled('web', 'Show Exa API key').click();
  assert.equal(input().type, 'text');
  assert.equal(iconOf(p.labelled('web', 'Hide Exa API key')), 'eyeOff');
  p.labelled('web', 'Tavily').click();
  await wait();
  assert.deepEqual([input().type, input().value], ['text', 'secret']);
  p.labelled('web', 'Hide Exa API key').click();
  assert.equal(input().type, 'password');
  p.labelled('web', 'Show Exa API key').click();
  p.button('web', 'Fetch').click();
  await wait();
  p.button('web', 'Search').click();
  await wait();
  assert.equal(input().type, 'password');
});

test('leaving the page hides shown keys', async () => {
  const p = await opened('search');
  p.labelled('web', 'Exa').click();
  await wait();
  p.type(p.labelled('web', 'Exa API key'), 'secret');
  p.labelled('web', 'Show Exa API key').click();
  const h1 = p.root.querySelector('h1');
  for (const title of ['Models', 'Agents']) {
    h1.textContent = title;
    p.doc.mutated();
    await wait();
  }
  assert.equal(p.labelled('web', 'Exa API key').type, 'password');
});

test('copy writes the key and shows a check for a moment', async () => {
  const p = await opened('search');
  p.labelled('web', 'Exa').click();
  await wait();
  p.type(p.labelled('web', 'Exa API key'), 'secret');
  const copy = p.labelled('web', 'Copy Exa API key');
  assert.equal(iconOf(copy), 'copy');
  copy.click();
  await wait(5);
  assert.deepEqual(p.copied, ['secret']);
  assert.deepEqual([iconOf(copy), copy.getAttribute('aria-label')], ['check', 'Copied']);
  await wait(120);
  assert.deepEqual([iconOf(copy), copy.getAttribute('aria-label')], ['copy', 'Copy Exa API key']);
});

test('a refused clipboard is reported', async () => {
  const p = await opened('search');
  p.ctx.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  p.labelled('web', 'Exa').click();
  await wait();
  p.type(p.labelled('web', 'Exa API key'), 'secret');
  p.labelled('web', 'Copy Exa API key').click();
  await wait(5);
  assert.match(p.doc.body.textContent, /Could not copy: denied/);
});

// ── Native look ──
test('panels copy the look of the native card, rows, heading and switches', async () => {
  const p = mount();
  const label = p.searchRow.children[0].children[0];
  label.computed = { fontSize: '14px', lineHeight: '20px', color: 'rgb(1, 2, 3)' };
  p.searchRow.children[0].children[1].computed = { fontSize: '11px', color: 'rgb(4, 5, 6)' };
  p.card.computed = { borderTopWidth: '0px', borderTopLeftRadius: '9px', backgroundColor: 'rgb(7, 8, 9)' };
  p.context.children[0].computed = { fontSize: '15px' };
  const [on, off] = p.root.querySelectorAll('[role="switch"]');
  on.setAttribute('aria-checked', 'true');
  on.computed = { backgroundColor: 'rgb(0, 200, 0)' };
  off.computed = { backgroundColor: 'rgb(90, 90, 90)' };
  for (const s of [on, off]) s.getBoundingClientRect = () => ({ left: 0, right: 32, top: 0, bottom: 20, width: 32, height: 20 });
  p.themeChanged();
  await wait(80);
  for (const kind of ['web', 'utility', 'auto']) {
    const { style } = p.panel(kind);
    const got = ['title-size', 'title-line', 'text', 'desc-size', 'muted', 'card-bg', 'card-border', 'card-radius', 'heading-size', 'switch-on', 'switch-off', 'switch-w', 'switch-h'].map((k) => style['--ccas-' + k]);
    assert.deepEqual(got, ['14px', '20px', 'rgb(1, 2, 3)', '11px', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)', '0', '9px', '15px', 'rgb(0, 200, 0)', 'rgb(90, 90, 90)', '32px', '20px'], kind);
  }
});

test('card background, padding and section spacing follow the native ones', async () => {
  const p = mount();
  const at = (left, top, bottom) => () => ({ left, right: left + 100, top, bottom, width: 100, height: bottom - top });
  p.searchRow.computed = { backgroundColor: 'rgb(200, 0, 0)' };
  p.searchRow.hovered = true;
  p.fetchRow.computed = { backgroundColor: 'rgba(255, 255, 255, 0.04)' };
  p.card.computed = {
    borderTopWidth: '1px', borderLeftWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'rgb(9, 9, 9)', borderTopLeftRadius: '10px',
    backgroundColor: 'rgb(20, 20, 20)', paddingTop: '0px', paddingRight: '4px', paddingBottom: '0px', paddingLeft: '4px',
  };
  p.context.computed = { marginTop: '6px', paddingTop: '3px', paddingLeft: '0px', paddingRight: '0px' };
  p.context.getBoundingClientRect = at(20, 100, 400);
  p.context.children[0].computed = { paddingBottom: '0px' };
  p.context.children[0].getBoundingClientRect = at(20, 108, 124);
  p.card.getBoundingClientRect = at(20, 134, 400);
  p.fetchRow.children[0].children[0].getBoundingClientRect = at(37, 150, 168);
  p.themeChanged();
  await wait(80);
  for (const kind of ['web', 'utility', 'auto']) {
    const { style } = p.panel(kind);
    assert.equal(style['--ccas-card-bg'], 'linear-gradient(rgba(255, 255, 255, 0.04),rgba(255, 255, 255, 0.04)),rgb(20, 20, 20)', kind);
    assert.deepEqual(['card-border', 'card-pad', 'row-x', 'heading-top', 'heading-gap'].map((k) => style['--ccas-' + k]), ['1px solid rgb(9, 9, 9)', '0px 4px 0px 4px', '12px', '5px', '10px'], kind);
    assert.deepEqual([style['margin-top'], style['padding-top']], ['6px', '3px'], kind);
  }
});

test('hidden rows are measured as if shown, then hidden again', async () => {
  const p = mount({ title: 'Models' });
  await wait();
  const rect = (left, top, bottom) => ({ left, right: left + 100, top, bottom, width: 100, height: bottom - top });
  p.card.computed = { borderTopWidth: '0px', borderTopLeftRadius: '9px', backgroundColor: 'rgb(7, 8, 9)' };
  p.card.getBoundingClientRect = () => rect(20, 100, 400);
  for (const r of [p.searchRow, p.fetchRow]) {
    r.children[0].children[0].getBoundingClientRect = () => (r.getAttribute('data-ccas-hidden') === null ? rect(34, 110, 128) : rect(0, 0, 0));
    r.children[0].children[0].computed = { color: 'rgb(1, 2, 3)' };
  }
  p.root.querySelector('h1').textContent = 'Agents';
  p.doc.mutated();
  await Promise.resolve();
  assert.equal(p.searchRow.getAttribute('data-ccas-hidden'), '', 'hidden before the first render');
  await wait();
  assert.equal(p.panel('web').style['--ccas-row-x'], '2px');
  assert.equal(p.searchRow.getAttribute('data-ccas-hidden'), '');
});

test('an unpainted native card gives a transparent one, never a guessed colour', async () => {
  const p = mount();
  p.card.computed = { borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'red', borderTopLeftRadius: '8px', backgroundColor: 'rgba(0, 0, 0, 0)' };
  p.themeChanged();
  await wait(80);
  assert.equal(p.panel('utility').style['--ccas-card-bg'], 'transparent');
  assert.match(p.doc.adoptedStyleSheets[0].css, /background:var\(--ccas-card-bg,transparent\)/);
});

// ── Dropdown ──
test('dropdown works from the keyboard and closes on Escape and outside press', async () => {
  const p = await opened('search');
  const dd = () => p.labelled('web', 'Max results');
  const lists = () => p.doc.querySelectorAll('[role="listbox"]').length;
  dd().focus();
  dd().fire('keydown', { key: 'ArrowDown' });
  assert.equal(dd().getAttribute('aria-expanded'), 'true');
  assert.deepEqual(p.doc.querySelectorAll('[role="option"]').map((o) => o.textContent), ['5', '10', '15', '20', '25']);
  const esc = dd().fire('keydown', { key: 'Escape' });
  assert.ok(esc.stopped, 'Escape must not reach the settings page');
  assert.equal(lists(), 0);
  dd().click();
  assert.equal(lists(), 1);
  p.searchRow.fire('pointerdown');
  p.searchRow.fire('pointerup');
  assert.equal(lists(), 0);
  dd().fire('keydown', { key: 'Enter' });
  dd().fire('keydown', { key: 'ArrowDown' });
  dd().fire('keydown', { key: 'Enter' });
  await wait();
  assert.match(dd().textContent, /15/);
  assert.ok(p.doc.activeElement === dd());
});

test('dropdown closes on scroll only when its trigger moves', async () => {
  const p = await opened('search');
  const dd = p.labelled('web', 'Max results');
  dd.click();
  p.body.fire('scroll');
  assert.equal(dd.getAttribute('aria-expanded'), 'true');
  dd.getBoundingClientRect = () => ({ left: 10, right: 110, top: 60, bottom: 88, width: 100, height: 28 });
  p.body.fire('scroll');
  assert.equal(dd.getAttribute('aria-expanded'), 'false');
});

// ── Utility model ──
const pick = async (p, label) => {
  p.labelled('utility', 'Utility model').click();
  p.doc.querySelectorAll('[role="option"]').find((o) => o.textContent === label).click();
  await wait();
};

test('utility section shows the active model and labelled candidates', async () => {
  const p = await opened('utility');
  assert.match(p.panel('utility').textContent, /Auto One.*Acme.*Automatic/);
  p.labelled('utility', 'Utility model').click();
  assert.deepEqual(p.doc.querySelectorAll('[role="option"]').map((o) => o.textContent), ['Automatic', 'Model One (Acme)', 'm2 (Beta) (disabled)']);
  assert.match(p.panel('utility').textContent, /0\/2 passed/);
  assert.equal(p.button('utility', 'Use automatic'), undefined);
});

const hasClass = (n, c) => n.className.split(' ').includes(c);
const caseRows = (p) => p.panel('utility').querySelectorAll('*').filter((n) => hasClass(n, 'ccas-case'));
const pills = (n) => n.querySelectorAll('span').filter((x) => hasClass(x, 'ccas-pill'));

test('collapsed summary shows the model, provider and source, with the button beside them', async () => {
  const p = mount();
  await wait();
  const [heading, card] = p.panel('utility').children;
  assert.equal(heading.getAttribute('role'), 'heading');
  assert.equal(card.children.length, 1);
  const [text, toggle] = card.children[0].children;
  assert.deepEqual(text.children[0].children.map((n) => n.textContent), ['Auto One', 'Acme', 'Automatic']);
  assert.deepEqual(pills(text).map((n) => n.textContent), ['Acme', 'Automatic']);
  assert.equal(text.children[1].textContent, 'Writes commit messages, branch names, tab titles, prompt hooks, and transcript overviews.');
  assert.deepEqual([toggle.textContent, toggle.getAttribute('aria-expanded')], ['Configure', 'false']);
  assert.doesNotMatch(p.doc.adoptedStyleSheets[0].css, /line-height:0|margin[a-z-]*:-/);
  p.server.utilityModel = { modelId: '', source: 'automatic', candidates: [] };
  p.refresh();
  await wait();
  assert.deepEqual(pills(p.panel('utility')).map((n) => n.textContent), ['No model']);
});

test('scenario rows have a status pill and one truncated detail line', async () => {
  const long = 'line one\nline two ' + 'x'.repeat(300);
  const p = await opened('utility', {
    respond: (path, body) => (path === '/ccursor/utility-model/test' ? (body.caseId === 'commit' ? { ok: true, durationMs: 12, modelId: 'm1', output: long } : { ok: false, error: 'bad format' }) : undefined),
  });
  assert.deepEqual(caseRows(p).map((n) => pills(n)[0].textContent), ['Not tested', 'Not tested']);
  p.button('utility', 'Run all').click();
  await wait(60);
  const [ok, bad] = caseRows(p);
  assert.ok(hasClass(pills(ok)[0], 'ccas-ok') && hasClass(pills(bad)[0], 'ccas-error'));
  const detail = ok.querySelectorAll('div').find((n) => hasClass(n, 'ccas-detail'));
  assert.ok(detail.textContent.startsWith('12 ms · m1 · line one line two xxx'));
  assert.ok(detail.title.includes(long), 'the full output is in the tooltip');
  assert.match(bad.textContent, /bad format/);
  assert.match(p.doc.adoptedStyleSheets[0].css, /\.ccas-detail\{[^}]*text-overflow:ellipsis/);
});

test('save unlocks only after every scenario passes for the chosen model', async () => {
  const p = await opened('utility');
  await pick(p, 'Model One (Acme)');
  assert.equal(p.button('utility', 'Save').disabled, true);
  p.button('utility', 'Test').click();
  await wait(60);
  assert.match(p.panel('utility').textContent, /1\/2 passed/);
  assert.equal(p.button('utility', 'Save').disabled, true);
  p.button('utility', 'Run all').click();
  await wait(60);
  assert.match(p.panel('utility').textContent, /2\/2 passed/);
  assert.match(p.panel('utility').textContent, /out-commit/);
  assert.deepEqual(posts(p, '/ccursor/utility-model/test').map((c) => c.body), [
    { caseId: 'commit', modelId: 'm1' }, { caseId: 'commit', modelId: 'm1' }, { caseId: 'branch', modelId: 'm1' },
  ]);
  p.button('utility', 'Save').click();
  await wait();
  assert.deepEqual(posts(p, '/ccursor/utility-model')[0].body, { modelId: 'm1' });
  assert.ok(p.button('utility', 'Use automatic'));
  p.button('utility', 'Use automatic').click();
  await wait();
  assert.deepEqual(posts(p, '/ccursor/utility-model')[1].body, { modelId: '' });
});

test('changing the model clears results', async () => {
  const p = await opened('utility');
  p.button('utility', 'Run all').click();
  await wait(60);
  assert.match(p.panel('utility').textContent, /2\/2 passed/);
  assert.ok(!('modelId' in posts(p, '/ccursor/utility-model/test')[0].body), 'automatic sends no modelId');
  await pick(p, 'm2 (Beta) (disabled)');
  assert.match(p.panel('utility').textContent, /0\/2 passed/);
});

test('run all is sequential, shows progress, and reports failures', async () => {
  const release = [];
  const p = await opened('utility', {
    respond: (path, body) => (path === '/ccursor/utility-model/test'
      ? new Promise((r) => release.push(() => r(body.caseId === 'commit' ? { ok: false, error: 'bad format' } : { ok: true, durationMs: 5 })))
      : undefined),
  });
  p.button('utility', 'Run all').click();
  await wait();
  assert.equal(release.length, 1);
  assert.match(p.panel('utility').textContent, /Running….*Queued/);
  release[0]();
  await wait();
  assert.equal(release.length, 2);
  release[1]();
  await wait();
  assert.match(p.panel('utility').textContent, /bad format/);
  assert.deepEqual(caseRows(p).map((n) => pills(n)[0].textContent), ['Failed', 'Passed']);
  assert.equal(p.button('utility', 'Save').disabled, true);
});

// ── Native rows: Sync Skills and Default Model ──
const NATIVE = 'Grok Build Default';
const SYNC = 'Sync Skills for Cloud AgentsDescription';
const WEB_ROWS = ['Web Search Tool', 'Auto-Accept Web Search', 'Web Fetch Tool', 'Legacy Terminal Tool'].map((n) => n + 'Description');
const hiddenNodes = (p) => p.doc.querySelectorAll('[data-ccas-hidden]').map((n) => n.textContent);
const nativeDefault = (p) => p.defaultRow.querySelector('[data-native]');
const defaultTrigger = (p) => p.labelled('default', 'Default model');
const optionTexts = (p) => p.doc.querySelectorAll('[role="option"]').map((o) => o.textContent);
const pickDefault = async (p, label) => {
  defaultTrigger(p).click();
  p.doc.querySelectorAll('[role="option"]').find((o) => o.textContent === label).click();
  await wait();
};

test('only the replaced and unwanted native rows and the Default Model control are hidden', async () => {
  const p = mount();
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS, SYNC]);
  assert.match(p.doc.adoptedStyleSheets[0].css, /\[data-ccas-hidden\]\{display:none!important;\}/);
  assert.equal(p.defaultRow.children[0].textContent, 'Default ModelWhat model new agents use by default');
});

test('a Sync Skills row that React adds again is hidden before the next paint', async () => {
  const p = mount();
  await wait();
  p.card.removeChild(p.syncRow);
  const again = p.row('Sync Skills for Cloud Agents');
  p.card.appendChild(again);
  await Promise.resolve();
  assert.equal(again.getAttribute('data-ccas-hidden'), '');
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS, SYNC]);
});

test('web and terminal rows that React adds again are hidden before the next paint', async () => {
  const p = mount();
  await wait();
  for (const [old, name] of [[p.searchRow, 'Web Search Tool'], [p.acceptRow, 'Auto-Accept Web Search'], [p.fetchRow, 'Web Fetch Tool'], [p.legacyRow, 'Legacy Terminal Tool']]) {
    const again = p.row(name);
    p.card.insertBefore(again, old);
    p.card.removeChild(old);
    await Promise.resolve();
    assert.equal(again.getAttribute('data-ccas-hidden'), '', name);
  }
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS, SYNC]);
});

test('a hidden row that React reuses for another setting is shown again', async () => {
  const p = mount();
  await wait();
  p.syncRow.children[0].children[0].textContent = 'Another Setting';
  p.doc.mutated();
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS]);
});

test('nothing else is hidden when the Sync Skills row is missing or has no control', async () => {
  const p = mount();
  p.syncRow.removeChild(p.syncRow.children[1]);
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS]);
  p.card.removeChild(p.syncRow);
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS]);
});

test('default model control sits beside the native one and lists only BYOK models', async () => {
  const p = mount();
  await wait();
  assert.ok(p.panel('default')?.parentNode === nativeDefault(p).parentNode);
  assert.equal(defaultTrigger(p).textContent, 'Model One (Acme)');
  assert.match(p.panel('default').textContent, /Automatic/);
  defaultTrigger(p).click();
  assert.deepEqual(optionTexts(p), ['Automatic — Model One', 'Model One (Acme)', 'Model Two (Beta)', 'Model Three (Beta) (disabled)']);
  assert.doesNotMatch(SCRIPT, /Cursor Default|Grok Build|Last Used|cursor-default|last-model-used/);
});

test('choosing a default model saves it, and Automatic clears it', async () => {
  const p = mount();
  await wait();
  await pickDefault(p, 'Model Two (Beta)');
  assert.deepEqual(posts(p, '/ccursor/default-model').map((c) => c.body), [{ modelId: 'm2' }]);
  assert.equal(defaultTrigger(p).textContent, 'Model Two (Beta)');
  assert.doesNotMatch(p.panel('default').textContent, /Automatic|Saving/);
  await pickDefault(p, 'Automatic — Model One');
  assert.deepEqual(posts(p, '/ccursor/default-model')[1].body, { modelId: '' });
  assert.equal(defaultTrigger(p).textContent, 'Model One (Acme)');
});

test('the model that is automatic now can still be chosen explicitly', async () => {
  const p = mount();
  await wait();
  await pickDefault(p, 'Model One (Acme)');
  assert.deepEqual(posts(p, '/ccursor/default-model').map((c) => c.body), [{ modelId: 'm1' }]);
});

test('a failed default model save restores the label, shows the error and can be retried', async () => {
  let fail;
  let broken = true;
  const p = mount({ respond: (path) => (path === '/ccursor/default-model' && broken ? new Promise((_r, reject) => { fail = () => reject(new Error('disk full')); }) : undefined) });
  await wait();
  defaultTrigger(p).focus();
  await pickDefault(p, 'Model Two (Beta)');
  assert.match(p.panel('default').textContent, /Saving….*Model Two/);
  assert.ok(p.doc.activeElement === defaultTrigger(p), 'focus stays while saving');
  defaultTrigger(p).click();
  assert.equal(optionTexts(p).length, 0, 'no second choice while saving');
  fail();
  await wait();
  assert.equal(defaultTrigger(p).textContent, 'Model One (Acme)');
  assert.match(p.panel('default').querySelector('[role="alert"]').textContent, /disk full/);
  broken = false;
  await pickDefault(p, 'Model Two (Beta)');
  assert.equal(defaultTrigger(p).textContent, 'Model Two (Beta)');
  assert.equal(p.panel('default').querySelector('[role="alert"]'), null);
});

test('default model dropdown works from the keyboard', async () => {
  const p = mount();
  await wait();
  const key = (k) => defaultTrigger(p).fire('keydown', { key: k });
  defaultTrigger(p).focus();
  key('ArrowDown');
  assert.equal(defaultTrigger(p).getAttribute('aria-expanded'), 'true');
  key('Escape');
  assert.equal(optionTexts(p).length, 0);
  key('Enter');
  key('ArrowDown');
  key('ArrowDown');
  key('ArrowDown');
  key('ArrowUp');
  key('Enter');
  await wait();
  assert.deepEqual(posts(p, '/ccursor/default-model').map((c) => c.body), [{ modelId: 'm2' }]);
  assert.ok(p.doc.activeElement === defaultTrigger(p));
});

test('a native Default Model control that React replaces is hidden, and ours keeps its focus', async () => {
  const p = mount();
  await wait();
  const ours = p.panel('default');
  defaultTrigger(p).focus();
  const area = nativeDefault(p).parentNode;
  area.removeChild(nativeDefault(p));
  area.appendChild(p.nativeButton());
  await wait();
  assert.equal(nativeDefault(p).getAttribute('data-ccas-hidden'), '');
  assert.ok(p.panel('default') === ours);
  assert.ok(p.doc.activeElement === defaultTrigger(p));
});

test('new default model state waits until the open dropdown closes', async () => {
  const p = mount();
  await wait();
  const ours = p.panel('default');
  defaultTrigger(p).click();
  p.server.defaultModel = { ...p.server.defaultModel, modelId: 'm2', configuredModelId: 'm2', source: 'configured' };
  p.refresh();
  await wait();
  assert.ok(p.panel('default') === ours);
  assert.equal(optionTexts(p).length, 4);
  defaultTrigger(p).fire('keydown', { key: 'Escape' });
  await wait();
  assert.equal(defaultTrigger(p).textContent, 'Model Two (Beta)');
});

test('default model control is disabled without models, and an unknown choice falls back', async () => {
  const p = mount();
  await wait();
  p.server.defaultModel = { modelId: '', source: 'automatic', candidates: [] };
  p.refresh();
  await wait();
  assert.equal(defaultTrigger(p).textContent, 'No models configured');
  assert.equal(defaultTrigger(p).disabled, true);
  p.server.defaultModel = { ...STATE.defaultModel, configuredModelId: 'gone' };
  p.refresh();
  await wait();
  assert.equal(defaultTrigger(p).textContent, 'Model One (Acme)');
  assert.match(p.panel('default').textContent, /Chosen model unavailable/);
  defaultTrigger(p).click();
  assert.ok(!optionTexts(p).includes('gone'));
});

test('a trailing parenthetical in the provider name is dropped in every model list', async () => {
  const respond = (path, _body, server) => {
    if (path !== '/ccursor/state') return undefined;
    for (const k of ['utilityModel', 'defaultModel', 'autoReviewModel']) server[k].candidates[0].providerName = 'Claude Agent (Claude Code)';
    server.utilityModel.providerName = 'Claude Agent (Claude Code) ';
    return server;
  };
  const p = await opened('utility', { respond });
  assert.equal(pills(p.panel('utility'))[0].textContent, 'Claude Agent');
  assert.equal(defaultTrigger(p).textContent, 'Model One (Claude Agent)');
  for (const [kind, label] of [['utility', 'Utility model'], ['default', 'Default model'], ['auto', 'Classifier model']]) {
    p.labelled(kind, label).click();
    assert.ok(optionTexts(p).includes('Model One (Claude Agent)'), kind);
    assert.ok(optionTexts(p).some((t) => t.includes('(Beta)')), kind);
    p.labelled(kind, label).click();
  }
  // Claude Code is also the name of an agent harness, so that section does not count.
  assert.doesNotMatch(p.root.textContent.replace(p.panel('harness').textContent, ''), /Claude Code/);
});

test('leaving the tab removes the default model control and shows the native nodes again', async () => {
  const p = mount();
  await wait();
  assert.ok(p.panel('default'));
  p.root.querySelector('h1').textContent = 'Models';
  p.doc.mutated();
  await wait();
  assert.equal(p.panel('default'), null);
  assert.deepEqual(hiddenNodes(p), []);
});

// ── Auto-Review ──
const autoTrigger = (p) => p.labelled('auto', 'Classifier model');
const pickAuto = async (p, label) => {
  autoTrigger(p).click();
  p.doc.querySelectorAll('[role="option"]').find((o) => o.textContent === label).click();
  await wait();
};

const endpointInput = (p) => p.labelled('auto', 'Endpoint');
const autoSave = (p) => p.button('auto', 'Save');
const autoAlert = (p) => p.panel('auto').querySelector('[role="alert"]');
const testAuto = async (p) => { p.button('auto', 'Test').click(); await wait(); };
const TEST_PATH = '/ccursor/auto-review-model/test';
const SAVE_PATH = '/ccursor/auto-review-model';

test('auto-review on Automatic shows the classifier without endpoint or test', async () => {
  const p = mount();
  await wait();
  const [heading, card] = p.panel('auto').children;
  assert.equal(heading.getAttribute('role'), 'heading');
  assert.match(card.textContent, /^Classifier modelSmall model Auto-review uses to decide/);
  assert.equal(autoTrigger(p).textContent, 'Model Two (Beta)');
  assert.equal(p.panel('auto').querySelector('[role="status"]').textContent, 'Automatic');
  assert.match(card.textContent, /Chat model/);
  assert.ok(!endpointInput(p) && !p.button('auto', 'Test'));
  assert.equal(autoSave(p).disabled, true, 'nothing changed');
  assert.equal(p.panel('auto').querySelectorAll('*').filter((n) => n.className.split(' ').includes('ccas')).length, 0, 'a nested .ccas would reset the copied native look');
  autoTrigger(p).click();
  assert.deepEqual(optionTexts(p), ['Automatic — Model Two', 'Model One (Acme)', 'Model Two (Beta)', 'Model Three (Beta) (disabled)']);
});

test('a classifier is saved only after its test passes', async () => {
  const p = mount();
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  assert.equal(posts(p, SAVE_PATH).length, 0, 'choosing does not save');
  assert.equal(autoSave(p).disabled, true);
  assert.deepEqual([endpointInput(p).value, endpointInput(p).placeholder], ['', 'Provider default endpoint']);
  p.type(endpointInput(p), ' https://custom.example/v1// ');
  await testAuto(p);
  assert.deepEqual(posts(p, TEST_PATH).map((c) => c.body), [{ modelId: 'm1', endpoint: 'https://custom.example/v1' }]);
  assert.match(p.panel('auto').textContent, /OK · Chat model · sample decision ALLOW/);
  assert.equal(autoSave(p).disabled, false);
  autoSave(p).click();
  await wait();
  assert.deepEqual(posts(p, SAVE_PATH).map((c) => c.body), [{ modelId: 'm1', endpoint: 'https://custom.example/v1' }]);
  assert.equal(autoTrigger(p).textContent, 'Model One (Acme)');
  assert.deepEqual([endpointInput(p).value, endpointInput(p).placeholder], ['https://custom.example/v1', 'https://default.example/v1']);
  assert.equal(autoSave(p).disabled, true, 'the saved values are the new baseline');
  assert.doesNotMatch(p.panel('auto').textContent, /sample decision|before saving/);
  assert.match(p.doc.body.textContent, /Classifier model saved\./);
  assert.equal(posts(p, '/ccursor/default-model').length, 0);
});

test('an empty endpoint is sent as empty, and a decision model is named', async () => {
  const p = mount({ respond: (path) => (path === TEST_PATH ? { ok: true, mode: 'decision', endpoint: 'x', decision: 'BLOCK', durationMs: 3 } : undefined) });
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  await testAuto(p);
  assert.deepEqual(posts(p, TEST_PATH)[0].body, { modelId: 'm1', endpoint: '' });
  assert.match(p.panel('auto').textContent, /OK · Decision model · System One · sample decision BLOCK/);
});

test('typing an endpoint clears the test result without a rebuild', async () => {
  const p = mount();
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  await testAuto(p);
  assert.equal(autoSave(p).disabled, false);
  const node = p.panel('auto');
  const input = endpointInput(p);
  input.focus();
  p.type(input, 'https://other.example');
  assert.equal(autoSave(p).disabled, true);
  assert.doesNotMatch(node.textContent, /sample decision/);
  await wait();
  assert.ok(p.panel('auto') === node);
  assert.ok(p.doc.activeElement === input);
  await testAuto(p);
  await pickAuto(p, 'Model Two (Beta)');
  assert.equal(autoSave(p).disabled, true, 'another model needs its own test');
  assert.equal(endpointInput(p).value, '', 'an endpoint belongs to its model');
});

test('a failed classifier test shows an alert and keeps Save disabled', async () => {
  let broken = true;
  const p = mount({ respond: (path) => (path === TEST_PATH && broken ? { ok: false, error: 'no verdict' } : undefined) });
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  await testAuto(p);
  assert.match(autoAlert(p).textContent, /no verdict/);
  assert.equal(autoSave(p).disabled, true);
  broken = false;
  await testAuto(p);
  assert.ok(!autoAlert(p));
  assert.equal(autoSave(p).disabled, false);
});

test('a test result for values edited meanwhile is dropped', async () => {
  let release;
  const p = mount({ respond: (path) => (path === TEST_PATH ? new Promise((r) => { release = () => r({ ok: true, mode: 'chat', decision: 'ALLOW' }); }) : undefined) });
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  p.button('auto', 'Test').focus();
  await testAuto(p);
  assert.equal(p.button('auto', 'Testing…').getAttribute('aria-disabled'), 'true');
  assert.ok(p.doc.activeElement === p.button('auto', 'Testing…'));
  p.button('auto', 'Testing…').click();
  assert.equal(posts(p, TEST_PATH).length, 1, 'no second test while one runs');
  endpointInput(p).focus();
  p.type(endpointInput(p), 'https://late.example');
  release();
  await wait();
  assert.equal(autoSave(p).disabled, true);
  assert.doesNotMatch(p.panel('auto').textContent, /sample decision/);
  assert.equal(endpointInput(p).value, 'https://late.example');
  assert.ok(p.doc.activeElement === endpointInput(p));
});

test('Automatic hides the endpoint and is saved without a test', async () => {
  const p = mount({ respond: (path, _b, server) => { if (path === '/ccursor/state') Object.assign(server.autoReviewModel, { modelId: 'm1', configuredModelId: 'm1', source: 'configured', endpoint: 'https://mine.example' }); } });
  await wait();
  assert.equal(endpointInput(p).value, 'https://mine.example');
  assert.equal(autoSave(p).disabled, true);
  autoTrigger(p).click();
  assert.equal(optionTexts(p)[0], 'Automatic', 'the automatic model is unknown while another is configured');
  autoTrigger(p).click();
  await pickAuto(p, 'Automatic');
  assert.ok(!endpointInput(p));
  assert.equal(autoSave(p).disabled, false);
  autoSave(p).click();
  await wait();
  assert.deepEqual(posts(p, SAVE_PATH).map((c) => c.body), [{ modelId: '' }]);
  assert.equal(posts(p, TEST_PATH).length, 0);
  assert.equal(autoTrigger(p).textContent, 'Model Two (Beta)');
  assert.match(p.doc.body.textContent, /Classifier model set to automatic\./);
});

test('a failed classifier save keeps the choice, shows an alert and can be retried', async () => {
  let fail;
  let broken = true;
  const p = mount({ respond: (path) => (path === SAVE_PATH && broken ? new Promise((_r, reject) => { fail = () => reject(new Error('disk full')); }) : undefined) });
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  await testAuto(p);
  autoSave(p).focus();
  autoSave(p).click();
  await wait();
  assert.ok(p.doc.activeElement === p.button('auto', 'Saving…'), 'focus stays while saving');
  autoTrigger(p).click();
  assert.equal(optionTexts(p).length, 0, 'no other choice while saving');
  fail();
  await wait();
  assert.equal(autoTrigger(p).textContent, 'Model One (Acme)');
  assert.match(autoAlert(p).textContent, /disk full/);
  assert.equal(p.panel('default').querySelector('[role="alert"]'), null);
  broken = false;
  autoSave(p).click();
  await wait();
  assert.ok(!autoAlert(p));
  assert.equal(autoSave(p).disabled, true);
});

test('unsaved classifier edits survive a state refresh', async () => {
  const p = mount();
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  p.type(endpointInput(p), 'https://draft.example');
  p.server.autoReviewModel = { ...p.server.autoReviewModel, modelId: 'm3' };
  p.refresh();
  await wait();
  assert.deepEqual([autoTrigger(p).textContent, endpointInput(p).value], ['Model One (Acme)', 'https://draft.example']);
});

test('new classifier state waits until the open dropdown closes', async () => {
  const p = mount();
  await wait();
  const ours = p.panel('auto');
  autoTrigger(p).click();
  p.server.autoReviewModel = { ...p.server.autoReviewModel, modelId: 'm1', configuredModelId: 'm1', source: 'configured' };
  p.refresh();
  await wait();
  assert.ok(p.panel('auto') === ours);
  assert.equal(optionTexts(p).length, 4);
  autoTrigger(p).fire('keydown', { key: 'Escape' });
  await wait();
  assert.ok(p.panel('auto') !== ours);
  assert.equal(autoTrigger(p).textContent, 'Model One (Acme)');
});

test('auto-review is disabled without models or server support', async () => {
  const p = mount();
  await wait();
  p.server.autoReviewModel = { modelId: '', source: 'automatic', candidates: [] };
  p.refresh();
  await wait();
  assert.deepEqual([autoTrigger(p).textContent, autoTrigger(p).disabled], ['No models configured', true]);
  delete p.server.autoReviewModel;
  p.refresh();
  await wait();
  assert.deepEqual([autoTrigger(p).textContent, autoTrigger(p).disabled], ['Not available', true]);
});

test('leaving the tab removes auto-review, and coming back shows it without the old error', async () => {
  const p = mount({ respond: (path) => { if (path === SAVE_PATH) throw new Error('disk full'); } });
  await wait();
  await pickAuto(p, 'Model One (Acme)');
  await testAuto(p);
  autoSave(p).click();
  await wait();
  assert.ok(p.panel('auto').querySelector('[role="alert"]'));
  const h1 = p.root.querySelector('h1');
  h1.textContent = 'Models';
  p.doc.mutated();
  await wait();
  assert.equal(p.panel('auto'), null);
  h1.textContent = 'Agents';
  p.doc.mutated();
  await wait();
  assert.ok(p.panel('auto').nextElementSibling === p.third);
  assert.equal(p.panel('auto').querySelector('[role="alert"]'), null);
});

// ── Agent Harness ──
const harnessOption = (p, name) => p.panel('harness')?.querySelectorAll('input').find((i) => i.getAttribute('aria-label') === name);
const harnessStatus = (p) => p.panel('harness')?.querySelector('[role="status"]');
const postsHarness = (p) => posts(p, '/ccursor/harness');
const checks = (p) => posts(p, '/ccursor/harness/check');
// Every POST except the version check, which changes nothing.
const changes = (p) => p.calls.filter((c) => c.method === 'POST' && c.path !== '/ccursor/harness/check');

test('harness section sits first, before Utility Model, and hides no native row', async () => {
  const p = mount();
  await wait();
  assert.equal(p.panel('harness').children[0].textContent, 'Agent Harness');
  assert.equal(p.context.nextElementSibling, p.panel('harness'));
  assert.equal(p.panel('harness').nextElementSibling, p.panel('utility'));
  assert.equal(p.panel('utility').nextElementSibling, p.panel('web'));
  assert.equal(p.panel('web').nextElementSibling, p.panel('auto'));
  assert.deepEqual(hiddenNodes(p), [NATIVE, ...WEB_ROWS, SYNC], 'the harness section adds no hidden rows');
  assert.equal(p.doc.querySelectorAll('[data-ccas-panel]').length, 5, 'harness, utility, web, auto and the default control');
});

const NAMES = ['Cursor Agent Harness', 'Claude Code', 'opencode', 'Codex', 'DeepSeek Harness', 'ZCode', 'CCursor'];
const radios = (p) => p.panel('harness').querySelectorAll('input[type="radio"]');
const harnessRow = (p, name) => { let n = harnessOption(p, name); while (!hasClass(n, 'ccas-choice')) n = n.parentNode; return n; };
const statusNode = (p) => p.panel('harness').querySelectorAll('div').find((n) => hasClass(n, 'ccas-status'));
const checkedNames = (p) => radios(p).filter((r) => r.checked).map((r) => r.getAttribute('aria-label'));
const describedText = (p, name) => (harnessOption(p, name).getAttribute('aria-describedby') ?? '').split(' ').map((id) => p.panel('harness').querySelectorAll('*').find((n) => n.id === id).textContent).join(' | ');
// Changes the served state before the first request: edit(harnessesById, state).
const served = (edit) => {
  let done = false;
  return { respond: (path, _body, server) => {
    if (path !== '/ccursor/harness' || done) return undefined;
    done = true;
    edit(Object.fromEntries(server.harness.harnesses.map((h) => [h.id, h])), server.harness);
    return undefined;
  } };
};
const harnessMounted = async (opts) => { const p = mount(opts); await wait(); return p; };

test('harness shows one row per server entry, in server order, in one named radio group', async () => {
  const p = await harnessMounted();
  assert.deepEqual(radios(p).map((r) => r.getAttribute('aria-label')), NAMES);
  assert.deepEqual([...new Set(radios(p).map((r) => r.name))], ['ccas-harness-mode']);
  const group = p.panel('harness').querySelector('[role="radiogroup"]');
  assert.equal(group.getAttribute('aria-label'), 'Agent harness');
  assert.match(p.panel('harness').textContent, /Choose which agent drives your BYOK models\./);
});

test('the order is the server order, not a fixed one', async () => {
  const p = await harnessMounted(served((_h, state) => state.harnesses.reverse()));
  assert.deepEqual(radios(p).map((r) => r.getAttribute('aria-label')), [...NAMES].reverse());
});

test('the active harness is checked and filled, and the only pills are Default and Legacy', async () => {
  const p = await harnessMounted();
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
  assert.deepEqual(NAMES.filter((n) => hasClass(harnessRow(p, n), 'ccas-on')), ['Cursor Agent Harness']);
  assert.deepEqual(pills(p.panel('harness')).map((n) => n.textContent), ['Default', 'Legacy']);
  assert.equal(pills(harnessRow(p, 'Cursor Agent Harness'))[0].textContent, 'Default');
  assert.equal(pills(harnessRow(p, 'CCursor'))[0].textContent, 'Legacy');
});

test('installed rows show their version, and the radio is described by what the row says', async () => {
  const p = await harnessMounted();
  assert.match(harnessRow(p, 'Claude Code').textContent, /2\.1\.358/);
  assert.doesNotMatch(harnessRow(p, 'Claude Code').textContent, /Version|npm/, 'details stay on the selected row');
  assert.equal(describedText(p, 'Claude Code'), 'Runs the claude CLI. | 2.1.358 | Press Space to switch.');
  assert.equal(describedText(p, 'Codex'), 'Runs the codex CLI. | Not installed | Install it here, or put codex on your PATH.');
  assert.doesNotMatch(describedText(p, 'Codex'), /Press Space/);
  assert.match(describedText(p, 'Cursor Agent Harness'), /Default .* Version 3\.37\.0-pre\.25, up to date/);
});

test('choosing a harness posts its id and moves the radio only after the server confirms', async () => {
  let release;
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path === '/ccursor/harness' && body) return new Promise((r) => { release = () => r(server.harness = { ...server.harness, mode: body.mode }); });
  } });
  const claude = harnessOption(p, 'Claude Code');
  claude.focus();
  assert.equal(claude.fire('click').defaultPrevented, true, 'the browser must not check it early');
  await wait();
  assert.deepEqual(postsHarness(p).map((c) => c.body), [{ mode: 'claude-code' }]);
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
  assert.match(harnessRow(p, 'Claude Code').textContent, /Switching…/);
  assert.equal(p.doc.activeElement, harnessOption(p, 'Claude Code'), 'focus stays while switching');
  for (const r of radios(p)) assert.deepEqual([r.disabled, r.getAttribute('aria-disabled')], [false, 'true']);
  harnessOption(p, 'opencode').click();
  p.labelled('harness', 'Install Codex').click();
  await wait();
  assert.equal(changes(p).length, 1, 'input is ignored while switching');
  release();
  await wait();
  assert.deepEqual(checkedNames(p), ['Claude Code']);
  assert.match(harnessRow(p, 'Claude Code').textContent, /Version 2\.1\.358/);
  assert.equal(p.doc.activeElement, harnessOption(p, 'Claude Code'), 'focus stays after the switch');
  assert.equal(harnessOption(p, 'opencode').getAttribute('aria-disabled'), null);
});

test('choosing the active harness again posts nothing', async () => {
  const p = await harnessMounted();
  harnessOption(p, 'Cursor Agent Harness').click();
  await wait();
  assert.equal(postsHarness(p).length, 0);
});

test('arrow keys move focus through every row without switching, and wrap', async () => {
  const p = await harnessMounted();
  radios(p)[0].focus();
  const press = (key, init) => p.doc.activeElement.fire('keydown', { key, ...init });
  const focused = () => p.doc.activeElement.getAttribute('aria-label');
  for (const name of NAMES.slice(1)) {
    assert.equal(press('ArrowDown').defaultPrevented, true);
    assert.equal(focused(), name);
  }
  press('ArrowRight');
  assert.equal(focused(), NAMES[0]);
  press('ArrowUp');
  assert.equal(focused(), 'CCursor');
  press('ArrowLeft');
  assert.equal(focused(), 'ZCode');
  assert.equal(press('ArrowDown', { metaKey: true }).defaultPrevented, false);
  assert.equal(press(' ').defaultPrevented, false, 'Space keeps its native click');
  await wait();
  assert.equal(postsHarness(p).length, 0);
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
});

test('a harness that is not installed can be focused and read, but not chosen', async () => {
  const p = await harnessMounted();
  const codex = harnessOption(p, 'Codex'), row = harnessRow(p, 'Codex');
  assert.deepEqual([codex.disabled, codex.getAttribute('aria-disabled')], [false, 'true']);
  assert.equal(row.getAttribute('aria-disabled'), null, 'on the row it would also disable the Install button');
  assert.match(row.textContent, /Not installed/);
  assert.match(row.textContent, /Install it here, or put codex on your PATH\./, 'without the code quotes');
  assert.equal(p.labelled('harness', 'Install Codex').title, 'To install it yourself: npm i -g @openai/codex');
  codex.focus();
  assert.equal(p.doc.activeElement, codex);
  assert.equal(codex.fire('click').defaultPrevented, true);
  codex.fire('change');
  await wait();
  assert.equal(postsHarness(p).length, 0);
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
});

test('the active harness going missing keeps its row selected and says what to do', async () => {
  const p = await harnessMounted(served((h, state) => { state.mode = 'codex'; }));
  assert.deepEqual(checkedNames(p), ['Codex']);
  assert.ok(hasClass(harnessRow(p, 'Codex'), 'ccas-on'));
  assert.match(harnessRow(p, 'Codex').textContent, /Not installed.*Install it here/);
  assert.equal(statusNode(p).textContent, 'Codex is selected but not installed. Install it or choose another harness.');
  assert.ok(hasClass(statusNode(p), 'ccas-error'), 'the agent cannot run, so this is shown as an error');
  const label = (name) => harnessRow(p, name).querySelectorAll('span').find((n) => n.textContent === 'Not installed');
  assert.ok(hasClass(label('Codex'), 'ccas-error'));
  assert.ok(hasClass(label('ZCode'), 'ccas-muted'), 'a missing harness nobody selected stays quiet');
});

test('an installed harness the server marks unavailable is not called "Not installed"', async () => {
  const p = await harnessMounted(served((h) => Object.assign(h.opencode, { available: false, detail: 'Needs Node 22.' })));
  assert.match(harnessRow(p, 'opencode').textContent, /Unavailable.*Needs Node 22\./);
  assert.doesNotMatch(harnessRow(p, 'opencode').textContent, /Not installed/);
});

test('an incompatible harness says why in words and cannot be chosen', async () => {
  const p = await harnessMounted(served((h, state) => {
    state.mode = 'ccursor';
    Object.assign(h.cursor, { available: false, compatible: false, compatibility: 'incompatible', ideVersion: '3.22.0' });
  }));
  const row = harnessRow(p, 'Cursor Agent Harness');
  const reason = row.querySelectorAll('span').find((n) => hasClass(n, 'ccas-error'));
  assert.equal(reason.textContent, 'Needs Cursor 3.23.0-pre.17 or later. You have 3.22.0.');
  assert.doesNotMatch(row.textContent, /Not installed|Compatible/);
  assert.match(describedText(p, 'Cursor Agent Harness'), /Needs Cursor/);
  const radio = harnessOption(p, 'Cursor Agent Harness');
  assert.equal(radio.disabled, false);
  radio.click();
  await wait();
  assert.equal(postsHarness(p).length, 0);
});

test('the incompatible reason leaves out an unknown Cursor version and keeps a version range as it is', async () => {
  const range = (requiredCursor) => harnessMounted(served((h) => Object.assign(h.cursor, { available: false, compatible: false, requiredCursor, ideVersion: null })));
  assert.match(harnessRow(await range('3.23.0'), 'Cursor Agent Harness').textContent, /Needs Cursor 3\.23\.0 or later\.(?! You have)/);
  assert.match(harnessRow(await range('>=3.2 <4'), 'Cursor Agent Harness').textContent, /Needs Cursor >=3\.2 <4\./);
});

test('a harness without status data says so and can still be chosen', async () => {
  const p = await harnessMounted(served((h) => { delete h.opencode.available; delete h.opencode.installed; }));
  assert.match(harnessRow(p, 'opencode').textContent, /Status unknown/);
  harnessOption(p, 'opencode').click();
  await wait();
  assert.deepEqual(postsHarness(p).map((c) => c.body), [{ mode: 'opencode' }]);
});

test('the selected Cursor row says it is up to date and offers no update', async () => {
  const p = await harnessMounted();
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /Version 3\.37\.0-pre\.25, up to date/);
  assert.doesNotMatch(p.panel('harness').textContent, /channel|stable/i, 'a channel beside a pre-release version reads wrong');
  assert.equal(p.button('harness', 'Update'), undefined);
});

test('an available update is named and offered, outside the radio label', async () => {
  const p = await harnessMounted(served((h) => Object.assign(h.cursor, { updateAvailable: true, latestVersion: '3.38.0-pre.16' })));
  const row = harnessRow(p, 'Cursor Agent Harness'), update = p.button('harness', 'Update');
  assert.match(row.textContent, /3\.38\.0-pre\.16 available/);
  assert.doesNotMatch(row.textContent, /up to date/);
  assert.equal(update.getAttribute('aria-label'), 'Update Cursor Agent Harness');
  assert.equal(update.closest('label'), null);
  assert.equal(p.panel('harness').querySelectorAll('button').filter((b) => b.textContent === 'Update').length, 1);
});

test('an available update also shows while another harness is active', async () => {
  const p = await harnessMounted(served((h, state) => { state.mode = 'claude-code'; Object.assign(h.cursor, { updateAvailable: true, latestVersion: '3.38.0-pre.16' }); }));
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /3\.38\.0-pre\.16 available/);
  assert.ok(p.button('harness', 'Update'));
});

test('unknown update availability still offers Update, and unsupported updates show the version only', async () => {
  const unknown = await harnessMounted(served((h) => { h.cursor.updateAvailable = null; }));
  assert.ok(unknown.button('harness', 'Update'));
  assert.doesNotMatch(unknown.panel('harness').textContent, /up to date/);
  const unsupported = await harnessMounted(served((h) => Object.assign(h.cursor, { updateSupported: false, updateAvailable: true, latestVersion: '3.38.0-pre.16' })));
  assert.equal(unsupported.button('harness', 'Update'), undefined);
  assert.match(unsupported.panel('harness').textContent, /Version 3\.37\.0-pre\.25/);
  assert.doesNotMatch(unsupported.panel('harness').textContent, /available/);
});

test('updating keeps focus on the button, then reports the version and the restart', async () => {
  let release;
  const p = await harnessMounted({ respond: (path, _b, server) => {
    if (path === '/ccursor/harness') Object.assign(server.harness.harnesses[0], { updateAvailable: true, latestVersion: '3.38.0-pre.16' });
    if (path === '/ccursor/harness/update') return new Promise((r) => { release = () => {
      Object.assign(server.harness.harnesses[0], { version: '3.38.0-pre.16', updateAvailable: false, latestVersion: null });
      r({ ok: true, updated: true, toVersion: '3.38.0-pre.16', version: '3.38.0-pre.16', restartRequired: true, state: server.harness });
    }; });
  } });
  p.button('harness', 'Update').focus();
  p.button('harness', 'Update').click();
  await wait();
  assert.deepEqual(posts(p, '/ccursor/harness/update').map((c) => c.body), [{}]);
  const busy = p.button('harness', 'Updating…');
  assert.deepEqual([busy.disabled, busy.getAttribute('aria-disabled')], [false, 'true']);
  assert.equal(p.doc.activeElement, busy);
  harnessOption(p, 'Claude Code').click();
  busy.click();
  await wait();
  assert.equal(changes(p).length, 1, 'input is ignored while updating');
  release();
  await wait();
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /Version 3\.38\.0-pre\.16$/, 'not "up to date" before the restart');
  assert.equal(harnessStatus(p).textContent, 'Updated to 3.38.0-pre.16. Restart Cursor to finish.');
  assert.equal(p.doc.activeElement, harnessOption(p, 'Cursor Agent Harness'), 'the button is gone, so its row takes the focus');
});

test('a reply without the list does not shrink it', async () => {
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path === '/ccursor/harness' && body) return { mode: body.mode, cursorHarness: { ...server.harness.cursorHarness, version: '9.9.9' } };
  } });
  harnessOption(p, 'CCursor').click();
  await wait();
  assert.equal(radios(p).length, 7);
  assert.deepEqual(checkedNames(p), ['CCursor']);
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /9\.9\.9/);
});

test('a refresh that started before a switch is dropped and read again', async () => {
  let gets = 0, releaseOld;
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path !== '/ccursor/harness' || body || ++gets !== 2) return undefined;
    const old = structuredClone(server.harness);
    return new Promise((r) => { releaseOld = () => r(old); });
  } });
  p.refresh();
  await wait();
  harnessOption(p, 'CCursor').click();
  await wait();
  assert.deepEqual(checkedNames(p), ['CCursor']);
  const seen = [];
  const watch = setInterval(() => seen.push(checkedNames(p)[0]), 1);
  releaseOld();
  await wait(60);
  clearInterval(watch);
  assert.deepEqual([...new Set(seen)], ['CCursor'], 'the old answer never shows');
  assert.equal(gets, 3);
});

test('a refused switch names the target and the current harness, and takes the fresh rows', async () => {
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path !== '/ccursor/harness' || !body) return undefined;
    Object.assign(server.harness.harnesses[1], { available: false, installed: false, version: null });
    return { httpStatus: 409, body: { error: 'claude was not found.', ...server.harness } };
  } });
  harnessOption(p, 'Claude Code').focus();
  harnessOption(p, 'Claude Code').click();
  await wait();
  const alert = p.panel('harness').querySelector('[role="alert"]');
  assert.equal(alert.textContent, 'Could not switch to Claude Code: claude was not found. Still using Cursor Agent Harness.');
  assert.ok(hasClass(alert, 'ccas-error'));
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
  assert.match(harnessRow(p, 'Claude Code').textContent, /Not installed/);
  assert.equal(p.doc.activeElement, harnessOption(p, 'Claude Code'));
});

test('a failed refresh and a failed switch are reported separately', async () => {
  let down = false;
  const p = await harnessMounted({ respond: (path, body) => { if (path === '/ccursor/harness' && (down || body)) throw new Error('refused'); } });
  const SWITCH = 'Could not switch to CCursor: refused. Still using Cursor Agent Harness.';
  const REFRESH = 'Could not refresh harness status. Showing the last known state.';
  down = true;
  p.refresh();
  await wait();
  assert.equal(statusNode(p).textContent, REFRESH);
  assert.equal(radios(p).length, 7, 'the last state stays');
  harnessOption(p, 'CCursor').click();
  await wait();
  assert.equal(statusNode(p).textContent, SWITCH + ' ' + REFRESH);
  down = false;
  p.refresh();
  await wait();
  assert.equal(statusNode(p).textContent, SWITCH, 'a good refresh clears only its own error');
});

test('the status line is one node that is empty when there is nothing to say', async () => {
  const p = await harnessMounted({ respond: (path, body) => { if (path === '/ccursor/harness' && body) throw new Error('refused'); } });
  const node = statusNode(p), section = p.panel('harness');
  assert.deepEqual([node.textContent, node.getAttribute('role')], ['', 'status']);
  harnessOption(p, 'CCursor').click();
  await wait();
  assert.match(node.textContent, /Could not switch/);
  assert.equal(statusNode(p), node);
  assert.equal(p.panel('harness'), section);
  assert.match(SCRIPT, /\.ccas-status:empty\{padding:0;border:0;\}/);
});

test('an unchanged refresh leaves the rows alone', async () => {
  const p = await harnessMounted();
  const row = harnessRow(p, 'Codex');
  p.refresh();
  await wait();
  assert.equal(p.calls.filter((c) => c.path === '/ccursor/harness').length, 2);
  assert.equal(harnessRow(p, 'Codex'), row);
});

test('an older server without the list gets the two known harnesses', async () => {
  const p = await harnessMounted(served((_h, state) => { delete state.harnesses; state.mode = 'ccursor'; }));
  assert.deepEqual(radios(p).map((r) => r.getAttribute('aria-label')), ['Cursor Agent Harness', 'CCursor']);
  assert.deepEqual(checkedNames(p), ['CCursor']);
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /Cursor's own agent, running your BYOK models\..*3\.37\.0-pre\.25/);
  harnessOption(p, 'Cursor Agent Harness').click();
  await wait();
  assert.deepEqual(postsHarness(p).map((c) => c.body), [{ mode: 'cursor' }]);
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness']);
});

test('a mode this version does not know is named and checks no radio', async () => {
  const p = await harnessMounted(served((_h, state) => { state.mode = 'future'; }));
  assert.deepEqual(checkedNames(p), []);
  assert.equal(harnessStatus(p).textContent, 'Active harness: future, not supported by this version.');
});

test('a harness load failure shows an inline error with a retry that recovers', async () => {
  let down = true;
  const p = await harnessMounted({ respond: (path) => { if (path === '/ccursor/harness' && down) throw new Error('refused'); } });
  assert.match(p.panel('harness').textContent, /Could not load the agent harness: refused/);
  const retry = p.button('harness', 'Retry');
  assert.ok(retry, 'an inline retry is offered');
  down = false;
  retry.focus();
  retry.click();
  await wait();
  assert.match(p.panel('harness').textContent, /Version 3\.37\.0-pre\.25/);
  assert.equal(p.doc.activeElement, harnessOption(p, 'Cursor Agent Harness'), 'Retry is gone, so the active radio takes the focus');
});

// ── Agent Harness: install, update and version check ──
const INSTALL = '/ccursor/harness/install', CHECK = '/ccursor/harness/check';
const act = (p, label) => p.labelled('harness', label);
// Holds the replies of one endpoint until release() is called.
const held = (at, answer) => {
  const waiting = [];
  return {
    respond: (path, body, server) => path === at && body ? new Promise((r) => waiting.push(() => r(answer?.(body, server)))) : undefined,
    release: async () => { waiting.shift()(); await wait(); },
  };
};
const isBusy = (b) => [b.disabled, b.getAttribute('aria-disabled')].join() === 'false,true';

test('only installable rows offer Install, outside the label and with their own name', async () => {
  const p = await harnessMounted();
  const named = p.panel('harness').querySelectorAll('button').map((b) => [b.textContent, b.getAttribute('aria-label')]);
  assert.deepEqual(named, [['Install', 'Install Codex'], ['Install', 'Install ZCode']]);
  for (const b of p.panel('harness').querySelectorAll('button')) {
    assert.equal(b.closest('label'), null);
    assert.ok(hasClass(b, 'ccas-btn'));
    assert.equal(b.getAttribute('aria-disabled'), null);
  }
  assert.ok(p.panel('harness').querySelectorAll('span').some((n) => n.textContent === 'Press Space to switch.' && n.hidden));
});

test('a harness that cannot be installed here shows its command instead', async () => {
  const p = await harnessMounted(served((h) => { h.codex.installable = false; Object.assign(h.cursor, { available: false, installed: false, version: null }); }));
  assert.equal(act(p, 'Install Codex'), undefined);
  assert.match(harnessRow(p, 'Codex').textContent, /npm i -g @openai\/codex/);
  assert.match(harnessRow(p, 'Cursor Agent Harness').textContent, /Not installed/);
  assert.equal(harnessRow(p, 'Cursor Agent Harness').querySelector('button'), null);
});

test('installing posts the mode, shows progress, then the row can be chosen', async () => {
  const hold = held(INSTALL), p = await harnessMounted(hold);
  act(p, 'Install Codex').focus();
  act(p, 'Install Codex').click();
  await wait();
  assert.deepEqual(posts(p, INSTALL).map((c) => c.body), [{ mode: 'codex' }]);
  const busy = act(p, 'Install Codex');
  assert.equal(busy.textContent, 'Installing…');
  assert.ok(isBusy(busy));
  assert.equal(p.doc.activeElement, busy);
  assert.doesNotMatch(harnessRow(p, 'Codex').textContent, /Not installed|Install it here/, 'it is being done');
  assert.equal(statusNode(p).textContent, 'Installing Codex…');
  assert.ok(!hasClass(statusNode(p), 'ccas-sr'), 'an install takes long enough to show the line');
  await hold.release();
  assert.equal(statusNode(p).textContent, 'Installed Codex 0.180.0.');
  assert.match(harnessRow(p, 'Codex').textContent, /0\.180\.0/);
  assert.equal(act(p, 'Install Codex'), undefined);
  assert.equal(p.doc.activeElement, harnessOption(p, 'Codex'), 'the button is gone, so its row takes the focus');
  assert.deepEqual(checkedNames(p), ['Cursor Agent Harness'], 'installing does not switch');
  assert.equal(postsHarness(p).length, 0);
  harnessOption(p, 'Codex').click();
  await wait();
  assert.deepEqual(checkedNames(p), ['Codex']);
});

test('while one harness installs, the others cannot be switched, installed or updated', async () => {
  const hold = held(INSTALL);
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path === '/ccursor/harness' && !body) Object.assign(server.harness.harnesses[2], { updateAvailable: true, latestVersion: '2.8.0' });
    return hold.respond(path, body, server);
  } });
  act(p, 'Install Codex').click();
  await wait();
  for (const r of radios(p)) assert.ok(isBusy(r));
  for (const b of p.panel('harness').querySelectorAll('button')) assert.ok(isBusy(b));
  const gets = p.calls.filter((c) => c.method === 'GET' && c.path === '/ccursor/harness').length;
  harnessOption(p, 'CCursor').click();
  act(p, 'Install Codex').click();
  act(p, 'Install ZCode').click();
  act(p, 'Update opencode').click();
  p.refresh();
  await wait();
  assert.equal(changes(p).length, 1);
  assert.equal(p.calls.filter((c) => c.method === 'GET' && c.path === '/ccursor/harness').length, gets, 'no refresh either');
  harnessOption(p, 'Codex').focus();
  p.doc.activeElement.fire('keydown', { key: 'ArrowDown' });
  assert.equal(p.doc.activeElement, harnessOption(p, 'DeepSeek Harness'), 'arrows still move');
  await hold.release();
  assert.equal(p.doc.activeElement, harnessOption(p, 'DeepSeek Harness'));
  assert.equal(harnessOption(p, 'CCursor').getAttribute('aria-disabled'), null);
});

test('installing the selected but missing harness clears the message about it', async () => {
  const p = await harnessMounted(served((_h, state) => { state.mode = 'codex'; }));
  assert.match(statusNode(p).textContent, /selected but not installed/);
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(statusNode(p).textContent, 'Installed Codex 0.180.0.');
  assert.ok(!hasClass(statusNode(p), 'ccas-error'));
  assert.match(harnessRow(p, 'Codex').textContent, /Version 0\.180\.0, up to date/);
  assert.deepEqual(checkedNames(p), ['Codex']);
});

test('a failed install keeps the list and the focus, and can be retried', async () => {
  let fail = true;
  const p = await harnessMounted({ respond: (path, _b, server) => {
    if (path !== INSTALL || !fail) return undefined;
    Object.assign(server.harness.harnesses[1], { version: '2.1.400' });
    return { httpStatus: 502, body: { ok: false, action: 'installed', version: null, error: 'the download failed', ...server.harness } };
  } });
  act(p, 'Install Codex').focus();
  act(p, 'Install Codex').click();
  await wait();
  const alert = p.panel('harness').querySelector('[role="alert"]');
  assert.equal(alert.textContent, 'Could not install Codex: the download failed');
  assert.equal(radios(p).length, 7);
  assert.match(harnessRow(p, 'Claude Code').textContent, /2\.1\.400/, 'the fresh rows in the reply are used');
  assert.equal(p.doc.activeElement, act(p, 'Install Codex'));
  assert.equal(act(p, 'Install Codex').getAttribute('aria-disabled'), null);
  assert.equal(checks(p).length, 1, 'no check after a failure');
  p.refresh();
  await wait();
  assert.equal(statusNode(p).textContent, 'Could not install Codex: the download failed', 'a refresh and a check keep it');
  fail = false;
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(statusNode(p).textContent, 'Installed Codex 0.180.0.');
});

test('a failure without a usable reply keeps the last state and reads as separate sentences', async () => {
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path === '/ccursor/harness' && !body) server.harness.mode = 'codex';
    if (path === INSTALL) throw new Error('Failed to fetch');
  } });
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(statusNode(p).textContent, 'Could not install Codex: Failed to fetch. Codex is selected but not installed. Install it or choose another harness.');
  assert.equal(radios(p).length, 7);
});

test('an install that already runs elsewhere is reported, followed and then cleared', async () => {
  let gets = 0;
  const p = await harnessMounted({ respond: (path, body, server) => {
    const codex = server.harness.harnesses[3];
    if (path === INSTALL) {
      codex.installing = true;
      return { httpStatus: 409, body: { ok: false, error: 'Codex is already installing', ...server.harness } };
    }
    if (path === '/ccursor/harness' && !body && ++gets === 3) Object.assign(codex, { installing: false, installed: true, available: true, version: '0.180.0', updateAvailable: false });
  } });
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(p.panel('harness').querySelector('[role="alert"]').textContent, 'Could not install Codex: Codex is already installing');
  assert.equal(act(p, 'Install Codex').textContent, 'Installing…');
  act(p, 'Install ZCode').click();
  harnessOption(p, 'CCursor').click();
  await wait();
  assert.equal(changes(p).length, 1, 'the server is busy, so nothing else starts');
  await wait(400);
  assert.ok(gets >= 3, 'the page looks again by itself');
  assert.equal(statusNode(p).textContent, '');
  assert.match(harnessRow(p, 'Codex').textContent, /0\.180\.0/);
  const settled = gets;
  await wait(250);
  assert.equal(gets, settled, 'and stops when the install is over');
});

test('an install found running when the page opens shows its progress', async () => {
  const p = await harnessMounted(served((h) => { h.codex.installing = true; }));
  assert.equal(statusNode(p).textContent, 'Installing Codex…');
  assert.equal(act(p, 'Install Codex').textContent, 'Installing…');
  const q = await harnessMounted(served((h) => { h['claude-code'].installing = true; }));
  assert.equal(statusNode(q).textContent, 'Updating Claude Code…');
  assert.equal(act(q, 'Update Claude Code').textContent, 'Updating…');
  // Ends both installs, because the pages ask again until they are over.
  for (const page of [p, q]) for (const h of page.server.harness.harnesses) h.installing = false;
  await wait(250);
  assert.deepEqual([p, q].map((page) => statusNode(page).textContent), ['', '']);
});

test('Update shows on an installed CLI harness when there is, or may be, a newer version', async () => {
  const p = await harnessMounted(served((h) => {
    Object.assign(h['claude-code'], { updateAvailable: true, latestVersion: '2.2.0' });
    Object.assign(h.opencode, { updateAvailable: null, latestVersion: null });
  }));
  assert.ok(act(p, 'Update Claude Code'));
  assert.match(describedText(p, 'Claude Code'), /\| 2\.1\.358 \| 2\.2\.0 available \|/);
  assert.ok(act(p, 'Update opencode'));
  assert.doesNotMatch(harnessRow(p, 'opencode').textContent, /available/);
  assert.equal(act(p, 'Update DeepSeek Harness'), undefined, 'up to date');
  assert.equal(act(p, 'Update CCursor'), undefined);
  assert.equal(act(p, 'Install CCursor'), undefined);
});

test('a selected CLI harness says it is up to date', async () => {
  const p = await harnessMounted(served((_h, state) => { state.mode = 'claude-code'; }));
  assert.match(harnessRow(p, 'Claude Code').textContent, /Version 2\.1\.358, up to date/);
  assert.equal(act(p, 'Update Claude Code'), undefined);
});

test('updating a CLI harness uses the install endpoint and reports the new version', async () => {
  const hold = held(INSTALL);
  const p = await harnessMounted({ respond: (path, body, server) => {
    if (path === '/ccursor/harness') Object.assign(server.harness.harnesses[1], { updateAvailable: true, latestVersion: '2.2.0' });
    return hold.respond(path, body, server);
  } });
  act(p, 'Update Claude Code').focus();
  act(p, 'Update Claude Code').click();
  await wait();
  assert.equal(act(p, 'Update Claude Code').textContent, 'Updating…');
  assert.equal(statusNode(p).textContent, 'Updating Claude Code…');
  await hold.release();
  assert.deepEqual(changes(p).map((c) => [c.path, c.body]), [[INSTALL, { mode: 'claude-code' }]]);
  assert.equal(statusNode(p).textContent, 'Updated Claude Code to 2.2.0.');
  assert.equal(p.doc.activeElement, harnessOption(p, 'Claude Code'));
});

test('an update that finds nothing newer, has no version, or fails says so', async () => {
  const unknown = (answer) => harnessMounted({ respond: (path, _b, server) => {
    if (path === '/ccursor/harness') Object.assign(server.harness.harnesses[1], { updateAvailable: null, latestVersion: null });
    return path === INSTALL ? answer(server.harness) : undefined;
  } });
  const said = async (p) => { act(p, 'Update Claude Code').focus(); act(p, 'Update Claude Code').click(); await wait(); return statusNode(p).textContent; };
  const same = await unknown((state) => ({ ok: true, action: 'updated', version: '2.1.358', alreadyUpToDate: true, ...state }));
  assert.equal(await said(same), 'Claude Code is already up to date.');
  assert.equal(same.doc.activeElement, act(same, 'Update Claude Code'), 'the button is still there, so it keeps the focus');
  assert.equal(await said(await unknown((state) => ({ ok: true, action: 'updated', version: null, ...state }))), 'Updated Claude Code.');
  const failed = await unknown((state) => ({ httpStatus: 502, body: { ok: false, action: 'updated', version: null, error: 'npm exited with 1', ...state } }));
  assert.equal(await said(failed), 'Could not update Claude Code: npm exited with 1');
  assert.equal(failed.doc.activeElement, act(failed, 'Update Claude Code'));
});

test('a button that disappears from a row that cannot be chosen gives the focus to the active row', async () => {
  const p = await harnessMounted({ respond: (path, _b, server) => {
    if (path !== INSTALL) return undefined;
    server.harness.harnesses[3].installable = false;
    return { httpStatus: 502, body: { ok: false, error: 'not supported here', ...server.harness } };
  } });
  act(p, 'Install Codex').focus();
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(p.doc.activeElement, harnessOption(p, 'Cursor Agent Harness'));
});

test('newer versions are looked up once after the first load, and again on focus and after an install', async () => {
  const p = await harnessMounted({ respond: (path, _b, server) => {
    if (path === CHECK) Object.assign(server.harness.harnesses[1], { updateAvailable: true, latestVersion: '2.2.0' });
  } });
  assert.deepEqual(checks(p).map((c) => c.body), [{}]);
  assert.match(harnessRow(p, 'Claude Code').textContent, /2\.2\.0 available/);
  assert.ok(act(p, 'Update Claude Code'));
  p.refresh();
  await wait();
  assert.equal(checks(p).length, 2);
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(checks(p).length, 3);
  assert.equal(statusNode(p).textContent, 'Installed Codex 0.180.0.', 'the check keeps the note');
});

test('the regular refresh does not look up versions', async () => {
  assert.match(SCRIPT, /setInterval\(function\(\)\{if\(findRoot\(\)\)\{fetchState\(\);fetchHarness\(\);\}\},60000\)/);
});

test('a check overtaken by a switch or an install is dropped', async () => {
  for (const [start, want] of [
    [(p) => harnessOption(p, 'CCursor').click(), ['CCursor', /Not installed/]],
    [(p) => act(p, 'Install Codex').click(), ['Cursor Agent Harness', /0\.180\.0/]],
  ]) {
    let release, n = 0;
    const p = await harnessMounted({ respond: (path, _b, server) => {
      if (path !== CHECK || ++n > 1) return undefined;
      const old = structuredClone(server.harness);
      return new Promise((r) => { release = () => r(old); });
    } });
    start(p);
    await wait();
    const seen = new Set();
    const watch = setInterval(() => seen.add(checkedNames(p)[0] + '|' + harnessRow(p, 'Codex').textContent), 1);
    release();
    await wait(60);
    clearInterval(watch);
    assert.equal(seen.size, 1, 'the old answer never shows');
    assert.ok([...seen][0].startsWith(want[0] + '|'));
    assert.match([...seen][0], want[1]);
  }
});

test('a failed check changes nothing and says nothing', async () => {
  const p = await harnessMounted({ respond: (path) => { if (path === CHECK) return { httpStatus: 500, body: { error: 'boom' } }; } });
  assert.equal(checks(p).length, 1);
  assert.equal(statusNode(p).textContent, '');
  assert.equal(radios(p).length, 7);
  const row = harnessRow(p, 'Codex');
  p.refresh();
  await wait();
  assert.equal(harnessRow(p, 'Codex'), row);
  assert.equal(statusNode(p).textContent, '');
});

test('an older server without the list is not asked for versions', async () => {
  const p = await harnessMounted(served((_h, state) => { delete state.harnesses; }));
  assert.equal(checks(p).length, 0);
  assert.equal(p.panel('harness').querySelectorAll('button').length, 0);
});

test('after a Cursor update "up to date" returns only when the page is opened again', async () => {
  const p = await harnessMounted({ respond: (path, _b, server) => {
    const h = server.harness.harnesses[0];
    if (path === '/ccursor/harness' && h.version !== '3.38.0-pre.16') for (const x of [h, server.harness.cursorHarness]) Object.assign(x, { updateAvailable: true, latestVersion: '3.38.0-pre.16' });
  } });
  const row = () => harnessRow(p, 'Cursor Agent Harness').textContent;
  act(p, 'Update Cursor Agent Harness').click();
  await wait();
  p.refresh();
  await wait();
  assert.match(row(), /Version 3\.38\.0-pre\.16$/);
  assert.equal(statusNode(p).textContent, 'Updated to 3.38.0-pre.16. Restart Cursor to finish.');
  const title = p.root.querySelector('h1');
  title.textContent = 'Models';
  p.doc.mutated();
  await wait();
  title.textContent = 'Agents';
  p.doc.mutated();
  await wait(60);
  assert.match(row(), /Version 3\.38\.0-pre\.16, up to date/);
});

// ── Agent Harness: roster layout ──
const inRow = (p, name, cls) => harnessRow(p, name).querySelectorAll('*').filter((n) => hasClass(n, cls));

test('the default harness leads the grid, and the others follow it in server order', async () => {
  const p = await harnessMounted();
  const grid = p.panel('harness').querySelector('[role="radiogroup"]');
  assert.ok(hasClass(grid, 'ccas-grid'));
  assert.deepEqual(grid.children, NAMES.map((n) => harnessRow(p, n)), 'the grid holds the cells and nothing else');
  assert.deepEqual(NAMES.filter((n) => hasClass(harnessRow(p, n), 'ccas-lead')), ['Cursor Agent Harness']);
  const reversed = await harnessMounted(served((_h, state) => state.harnesses.reverse()));
  assert.ok(!NAMES.some((n) => hasClass(harnessRow(reversed, n), 'ccas-lead')), 'only the first cell can take the whole row');
});

test('the grid follows the width of the card: one column, then two, then three', () => {
  assert.match(SCRIPT, /\.ccas-roster\{container-type:inline-size;/);
  assert.match(SCRIPT, /\.ccas-grid\{display:grid;grid-template-columns:minmax\(0,1fr\);/);
  assert.match(SCRIPT, /@container \(min-width:540px\)\{\.ccas \.ccas-grid\{grid-template-columns:repeat\(2,/);
  assert.match(SCRIPT, /@container \(min-width:820px\)\{\.ccas \.ccas-grid\{grid-template-columns:repeat\(3,/);
});

test('the count comes from the loaded list and changes with it', async () => {
  const count = (p) => p.panel('harness').querySelectorAll('div').find((n) => hasClass(n, 'ccas-count'))?.textContent;
  const p = await harnessMounted();
  assert.equal(count(p), '5 of 7 installed');
  act(p, 'Install Codex').click();
  await wait();
  assert.equal(count(p), '6 of 7 installed');
  assert.equal(count(await harnessMounted(served((_h, state) => { delete state.harnesses; }))), '2 of 2 installed');
  const incompatible = await harnessMounted(served((h) => Object.assign(h.cursor, { available: false, compatible: false })));
  assert.equal(count(incompatible), '5 of 7 installed', 'installed, although it cannot be chosen');
  const unknown = await harnessMounted(served((h) => { delete h.opencode.available; delete h.opencode.installed; }));
  assert.equal(count(unknown), '7 harnesses', 'no number of installed ones while one of them is unknown');
  assert.equal(count(await harnessMounted({ respond: (path) => { if (path === '/ccursor/harness') throw new Error('refused'); } })), undefined);
});

test('every harness has its own mark, hidden from screen readers, and an unknown one gets a plain mark', async () => {
  const p = await harnessMounted(served((h) => { h.zcode.id = 'future'; }));
  const marks = NAMES.map((n) => harnessRow(p, n).querySelectorAll('svg'));
  for (const found of marks) assert.deepEqual([found.length, found[0].getAttribute('aria-hidden'), found[0].getAttribute('stroke')], [1, 'true', 'currentColor']);
  assert.equal(new Set(marks.map(([s]) => s.children[0].getAttribute('d'))).size, NAMES.length);
  assert.equal(marks[5][0].getAttribute('data-ccas-icon'), 'harness-other');
});

test('clicking the version, the footer or a button label never switches', async () => {
  const p = await harnessMounted(served((h) => Object.assign(h['claude-code'], { updateAvailable: true, latestVersion: '2.2.0' })));
  for (const cls of ['ccas-found', 'ccas-foot']) {
    const [node] = inRow(p, 'Claude Code', cls);
    assert.equal(node.closest('label'), null);
    node.children[0].click();
  }
  await wait();
  assert.equal(changes(p).length, 0);
  assert.deepEqual(inRow(p, 'Claude Code', 'ccas-pick')[0].querySelectorAll('button'), []);
});

test('Install is the primary button and Update is not', async () => {
  const p = await harnessMounted(served((h) => Object.assign(h.opencode, { updateAvailable: true, latestVersion: '2.8.0' })));
  assert.ok(hasClass(act(p, 'Install Codex'), 'ccas-primary'));
  assert.ok(!hasClass(act(p, 'Update opencode'), 'ccas-primary'));
  for (const name of ['Install Codex', 'Update opencode']) assert.ok(hasClass(act(p, name), 'ccas-act'));
});

test('the running action stays readable while the ones it blocks fade', async () => {
  const hold = held(INSTALL), p = await harnessMounted(hold);
  act(p, 'Install Codex').click();
  await wait();
  assert.ok(hasClass(act(p, 'Install Codex'), 'ccas-working'));
  assert.ok(!hasClass(act(p, 'Install ZCode'), 'ccas-working'));
  for (const name of ['Install Codex', 'Install ZCode']) assert.ok(isBusy(act(p, name)));
  await hold.release();
});

// ── Server not ready ──
test('retries until the local server answers', async () => {
  let n = 0;
  const p = mount({ respond: (path) => { if (path === '/ccursor/state' && n++ < 2) throw new Error('refused'); } });
  await wait(20);
  assert.match(p.panel('web').textContent, /refused/);
  await wait(250);
  assert.ok(n >= 3);
  assert.match(p.panel('web').textContent, /DuckDuckGo/);
});
