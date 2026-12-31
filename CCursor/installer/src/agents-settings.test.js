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
  setAttribute(k, v) { this.attrs[k] = String(v); }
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
  utilityTestCases: [
    { id: 'commit', title: 'Commit message', description: 'Writes a commit message' },
    { id: 'branch', title: 'Branch name', description: 'Writes a branch name' },
  ],
  webTools: {
    search: { providers: [{ id: 'd', type: 'duckduckgo', enabled: true }], parallel: false, maxResults: 10 },
    fetch: { provider: 'builtin' },
  },
};
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mount({ thirdParty = true, title = 'Agents', respond } = {}) {
  const observers = [];
  const themeObservers = [];
  const doc = { docListeners: {}, adoptedStyleSheets: [], mutated: () => observers.forEach((f) => queueMicrotask(f)) };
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
  const row = (label) => h('div', { 'data-row': label }, h('div', {}, h('div', {}, label), h('div', {}, 'Description')), h('div', {}, h('button', { role: 'switch' })));
  const searchRow = row('Web Search Tool');
  const fetchRow = row('Web Fetch Tool');
  const syncRow = row('Sync Skills for Cloud Agents');
  const card = h('div', { 'data-card': '' }, row('Other'), searchRow, fetchRow, syncRow, row('Last'));
  const context = h('div', {}, h('div', {}, 'Context and Tools'), card);
  const third = h('div', {}, h('div', {}, 'Third-Party Imports'), h('div', {}, row('Import')));
  const nativeButton = () => h('button', { role: 'combobox', 'data-native': '' }, 'Grok Build Default');
  const defaultRow = h('div', {}, h('div', {}, h('div', {}, 'Default Model'), h('div', {}, 'What model new agents use by default')), h('div', {}, nativeButton()));
  const body = h('div', {}, h('div', {}, h('div', {}, 'Run Mode'), h('div', {}, row('Auto-Run'), defaultRow)), context, ...(thirdParty ? [third] : []));
  const root = h('div', { 'data-component': 'glass-settings-tab' }, h('h1', {}, title), body);
  doc.body.appendChild(root);

  const server = structuredClone(STATE);
  const calls = [];
  const copied = [];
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
      else if (path === '/ccursor/web-tools/test') out = { ok: true, result: { total: 3, diagnostics: [{ provider: 'duckduckgo', ok: true, elapsedMs: 41, count: 3, topDomain: 'example.com' }] } };
    }
    const copy = structuredClone(out);
    return { ok: true, status: 200, json: async () => copy };
  };
  const windowListeners = {};
  const ctx = {
    document: doc, fetch: fetchImpl, console, navigator: { clipboard: { writeText: async (v) => { copied.push(v); } } }, innerWidth: 1000, innerHeight: 800,
    setTimeout: (f, ms) => setTimeout(f, (ms || 0) / 30), clearTimeout, setInterval: () => 0,
    addEventListener: (t, f) => (windowListeners[t] ??= []).push(f), removeEventListener() {},
    getComputedStyle: (n) => ({ display: 'block', flexDirection: 'row', paddingLeft: '12px', paddingRight: '12px', marginTop: '0px', marginBottom: '0px', ...n.computed }),
    MutationObserver: class { constructor(f) { this.f = f; } observe(_n, o) { (o.childList ? observers : themeObservers).push(this.f); } },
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
  return { doc, root, body, card, context, third, searchRow, fetchRow, syncRow, defaultRow, nativeButton, row, calls, copied, server, h, run, panel, button, labelled, type, ctx, refresh: () => windowListeners.focus.forEach((f) => f()), themeChanged: () => themeObservers.forEach((f) => f()) };
}

// 'search' and 'fetch' are tabs of the one Web Tools section; 'utility' expands its own section.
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
    '__ccursorAgentsSettings', 'glass-settings-tab', 'Web Search Tool', 'Web Fetch Tool',
    'Context and Tools', 'Third-Party Imports', 'Utility Model', 'MutationObserver',
    '/ccursor/state', '/ccursor/web-tools', '/ccursor/web-tools/test', '/ccursor/utility-model', '/ccursor/utility-model/test',
    'listbox', 'combobox', 'aria-expanded', 'aria-activedescendant', 'ArrowDown', 'ArrowUp', 'Escape', ':focus-visible', 'radiogroup', 'tablist', 'tabpanel', 'aria-checked', 'prefers-reduced-motion',
  ]) assert.ok(SCRIPT.includes(s), s);
});

// ── Placement ──
test('the sections sit between Context and Tools and Third-Party Imports', async () => {
  const p = mount();
  await wait();
  assert.equal(p.context.nextElementSibling, p.panel('utility'));
  assert.equal(p.panel('utility').nextElementSibling, p.panel('web'));
  assert.equal(p.panel('web').nextElementSibling, p.third);
  assert.deepEqual(['utility', 'web'].map((k) => p.panel(k).children[0].textContent), ['Utility Model', 'Web Tools']);
});

test('the native web tool rows and their card are left untouched', async () => {
  const p = mount();
  const rows = [...p.card.children];
  const text = p.card.textContent;
  await wait();
  assert.deepEqual(p.card.children, rows);
  assert.equal(p.searchRow.nextElementSibling, p.fetchRow);
  assert.equal(p.card.querySelectorAll('[data-ccas-panel]').length, 0);
  assert.equal(p.card.textContent, text);
  for (const n of [p.card, p.searchRow, p.fetchRow]) assert.deepEqual(Object.keys(n.style), ['getPropertyValue', 'setProperty']);
});

test('sections go to the end of the tab body without Third-Party Imports', async () => {
  const p = mount({ thirdParty: false });
  await wait();
  assert.equal(p.body.lastElementChild, p.panel('web'));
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
  assert.equal(p.doc.querySelectorAll('[data-ccas-panel]').length, 3, 'web, utility and the default model control');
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

// ── Switches and secret inputs ──
test('no checkboxes are rendered and Parallel search flips in place', async () => {
  const p = await opened('search');
  assert.equal(p.doc.querySelectorAll('input[type="checkbox"]').length, 0);
  assert.equal(p.panel('web').querySelectorAll('[role="switch"]').length, 10);
  const node = p.panel('web');
  const parallel = p.labelled('web', 'Parallel search');
  parallel.click();
  await wait();
  assert.equal(p.panel('web'), node, 'no rebuild needed');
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
  for (const kind of ['web', 'utility']) {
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
  for (const kind of ['web', 'utility']) {
    const { style } = p.panel(kind);
    assert.equal(style['--ccas-card-bg'], 'linear-gradient(rgba(255, 255, 255, 0.04),rgba(255, 255, 255, 0.04)),rgb(20, 20, 20)', kind);
    assert.deepEqual(['card-border', 'card-pad', 'row-x', 'heading-top', 'heading-gap'].map((k) => style['--ccas-' + k]), ['1px solid rgb(9, 9, 9)', '0px 4px 0px 4px', '12px', '5px', '10px'], kind);
    assert.deepEqual([style['margin-top'], style['padding-top']], ['6px', '3px'], kind);
  }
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
  assert.equal(p.doc.activeElement, dd());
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
  assert.match(p.panel('utility').textContent, /Auto One \(Acme\).*Automatic/);
  p.labelled('utility', 'Utility model').click();
  assert.deepEqual(p.doc.querySelectorAll('[role="option"]').map((o) => o.textContent), ['Automatic', 'Model One (Acme)', 'm2 (Beta) (disabled)']);
  assert.match(p.panel('utility').textContent, /0\/2 passed/);
  assert.equal(p.button('utility', 'Use automatic'), undefined);
});

test('active model text is stacked on separate lines, with the button beside it', async () => {
  const p = mount();
  await wait();
  const [heading, card] = p.panel('utility').children;
  assert.equal(heading.getAttribute('role'), 'heading');
  const [text, toggle] = card.children[0].children;
  assert.equal(text.className, 'ccas-text');
  assert.deepEqual(text.children.map((n) => n.textContent), [
    'Active model',
    'Writes commit messages, branch names, tab titles, prompt hooks, and transcript overviews.',
    'Auto One (Acme)Automatic',
  ]);
  assert.equal(text.children[2].children.length, 2, 'model and status are separate, gapped items');
  assert.equal(toggle.textContent, 'Configure');
  const css = p.doc.adoptedStyleSheets[0].css;
  assert.match(css, /\.ccas-text\{display:flex;flex-direction:column/);
  assert.doesNotMatch(css, /line-height:0|margin[a-z-]*:-/);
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
  assert.match(p.panel('utility').textContent, /Failed.*bad format.*Passed/);
  assert.equal(p.button('utility', 'Save').disabled, true);
});

// ── Native rows: Sync Skills and Default Model ──
const NATIVE = 'Grok Build Default';
const SYNC = 'Sync Skills for Cloud AgentsDescription';
const hiddenNodes = (p) => p.doc.querySelectorAll('[data-ccas-hidden]').map((n) => n.textContent);
const nativeDefault = (p) => p.defaultRow.querySelector('[data-native]');
const defaultTrigger = (p) => p.labelled('default', 'Default model');
const optionTexts = (p) => p.doc.querySelectorAll('[role="option"]').map((o) => o.textContent);
const pickDefault = async (p, label) => {
  defaultTrigger(p).click();
  p.doc.querySelectorAll('[role="option"]').find((o) => o.textContent === label).click();
  await wait();
};

test('only the Sync Skills row and the native Default Model control are hidden', async () => {
  const p = mount();
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE, SYNC]);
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
  assert.deepEqual(hiddenNodes(p), [NATIVE, SYNC]);
});

test('a hidden row that React reuses for another setting is shown again', async () => {
  const p = mount();
  await wait();
  p.syncRow.children[0].children[0].textContent = 'Another Setting';
  p.doc.mutated();
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE]);
});

test('nothing else is hidden when the Sync Skills row is missing or has no control', async () => {
  const p = mount();
  p.syncRow.removeChild(p.syncRow.children[1]);
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE]);
  p.card.removeChild(p.syncRow);
  await wait();
  assert.deepEqual(hiddenNodes(p), [NATIVE]);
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
