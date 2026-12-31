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
  const card = h('div', { 'data-card': '' }, row('Other'), searchRow, fetchRow, row('Last'));
  const context = h('div', {}, h('div', {}, 'Context and Tools'), card);
  const third = h('div', {}, h('div', {}, 'Third-Party Imports'), h('div', {}, row('Import')));
  const body = h('div', {}, h('div', {}, h('div', {}, 'Run Mode')), context, ...(thirdParty ? [third] : []));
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
      else if (path === '/ccursor/web-tools/test') out = { ok: true, result: { total: 3, diagnostics: [{ provider: 'duckduckgo', ok: true, elapsedMs: 41, count: 3, topDomain: 'example.com' }] } };
    }
    const copy = structuredClone(out);
    return { ok: true, status: 200, json: async () => copy };
  };
  const ctx = {
    document: doc, fetch: fetchImpl, console, navigator: { clipboard: { writeText: async (v) => { copied.push(v); } } }, innerWidth: 1000, innerHeight: 800,
    setTimeout: (f, ms) => setTimeout(f, (ms || 0) / 30), clearTimeout, setInterval: () => 0,
    addEventListener() {}, removeEventListener() {},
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
  const labelled = (k, label) => panel(k).querySelectorAll('*').find((x) => x.getAttribute('aria-label') === label);
  const type = (node, v) => { node.value = v; node.fire('input'); };
  return { doc, root, body, card, context, third, searchRow, fetchRow, calls, copied, server, h, run, panel, button, labelled, type, ctx, themeChanged: () => themeObservers.forEach((f) => f()) };
}

async function opened(kind, opts) {
  const p = mount(opts);
  await wait();
  p.button(kind, 'Configure').click();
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
    'listbox', 'combobox', 'aria-expanded', 'aria-activedescendant', 'ArrowDown', 'ArrowUp', 'Escape', ':focus-visible', 'radiogroup', 'aria-checked', 'prefers-reduced-motion',
  ]) assert.ok(SCRIPT.includes(s), s);
});

// ── Placement ──
test('panels sit under their rows and the section sits before Third-Party Imports', async () => {
  const p = mount();
  await wait();
  assert.equal(p.searchRow.nextElementSibling, p.panel('search'));
  assert.equal(p.fetchRow.nextElementSibling, p.panel('fetch'));
  assert.equal(p.context.nextElementSibling, p.panel('utility'));
  assert.equal(p.panel('utility').nextElementSibling, p.third);
});

test('section goes to the end of the tab body without Third-Party Imports', async () => {
  const p = mount({ thirdParty: false });
  await wait();
  assert.equal(p.body.lastElementChild, p.panel('utility'));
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
  const before = p.panel('search');
  p.card.appendChild(p.h('div', {}, 'noise'));
  await wait();
  assert.equal(p.panel('search'), before);
  before.parentNode.removeChild(before);
  await wait();
  assert.equal(p.searchRow.nextElementSibling, before);
  p.run();
  await wait();
  assert.equal(p.doc.querySelectorAll('[data-ccas-panel]').length, 3);
});

// ── Web tools ──
test('search summary lists enabled providers and expands to all nine', async () => {
  const p = mount();
  await wait();
  assert.match(p.panel('search').textContent, /DuckDuckGo/);
  assert.doesNotMatch(p.panel('search').textContent, /Tavily/);
  p.button('search', 'Configure').click();
  await wait();
  for (const n of ['DuckDuckGo', 'Exa', 'Tavily', 'Brave Search', 'Jina', 'Firecrawl', 'Serper', 'Bocha', 'SearXNG', 'Parallel search', 'Max results']) {
    assert.ok(p.panel('search').textContent.includes(n), n);
  }
  assert.ok(p.button('search', 'Collapse'));
});

test('enabling a provider reveals its secret input and keeps focus on the switch', async () => {
  const p = await opened('search');
  const box = p.labelled('search', 'Exa');
  assert.equal(box.getAttribute('role'), 'switch');
  assert.equal(box.getAttribute('aria-checked'), 'false');
  box.focus();
  box.click();
  await wait();
  assert.equal(p.labelled('search', 'Exa API key').type, 'password');
  assert.equal(p.doc.activeElement, p.labelled('search', 'Exa'));
  assert.notEqual(p.doc.activeElement, box);
  assert.equal(p.doc.activeElement.getAttribute('aria-checked'), 'true');
});

test('a rebuild waits until the pressed pointer is released', async () => {
  const p = await opened('search');
  const node = p.panel('search');
  const box = p.labelled('search', 'Exa');
  node.fire('pointerdown');
  box.click();
  await wait();
  assert.equal(p.panel('search'), node);
  node.fire('pointerup');
  await wait();
  assert.notEqual(p.panel('search'), node);
});

test('search and fetch edits share one draft and save together', async () => {
  const p = await opened('search');
  p.button('fetch', 'Configure').click();
  await wait();
  const box = p.labelled('search', 'Exa');
  box.click();
  await wait();
  p.type(p.labelled('search', 'Exa API key'), ' key-1 ');
  const radio = p.labelled('fetch', 'Firecrawl');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.type(p.labelled('fetch', 'Firecrawl API key'), 'fc');
  assert.match(p.panel('search').textContent, /Unsaved changes/);
  p.button('fetch', 'Save').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools');
  const exa = body.config.search.providers.find((x) => x.type === 'exa');
  assert.deepEqual([exa.enabled, exa.apiKey], [true, 'key-1']);
  assert.equal(body.config.fetch.provider, 'firecrawl');
  assert.equal(body.config.fetch.firecrawl.apiKey, 'fc');
  assert.doesNotMatch(p.panel('search').textContent, /Unsaved changes/);
});

test('saving fetch keeps search changes made elsewhere since load', async () => {
  const p = await opened('fetch');
  p.server.webTools.search.maxResults = 25;
  const radio = p.labelled('fetch', 'Jina Reader');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.button('fetch', 'Save').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools');
  assert.equal(body.config.search.maxResults, 25);
  assert.equal(body.config.fetch.provider, 'jina');
});

test('an enabled provider without its key is not saved', async () => {
  const p = await opened('search');
  const box = p.labelled('search', 'SearXNG');
  box.click();
  await wait();
  p.button('search', 'Save').click();
  await wait();
  assert.equal(posts(p, '/ccursor/web-tools').length, 0);
  assert.match(p.panel('search').textContent, /SearXNG needs a base URL/);
});

test('search test posts the draft and shows diagnostics', async () => {
  const p = await opened('search');
  assert.equal(p.button('search', 'Test').disabled, true);
  p.type(p.labelled('search', 'Test query'), 'hello');
  assert.equal(p.button('search', 'Test').disabled, false);
  p.button('search', 'Test').click();
  await wait();
  const [{ body }] = posts(p, '/ccursor/web-tools/test');
  assert.equal(body.query, 'hello');
  assert.ok(Array.isArray(body.search.providers));
  assert.match(p.panel('search').textContent, /DuckDuckGo.*3 results.*41 ms.*example\.com/);
});

test('a failed save shows the server error and keeps the draft', async () => {
  const p = await opened('fetch', { respond: (path) => (path === '/ccursor/web-tools' ? { ok: false, error: 'disk full' } : undefined) });
  const radio = p.labelled('fetch', 'Jina Reader');
  radio.checked = true;
  radio.fire('change');
  await wait();
  p.button('fetch', 'Save').click();
  await wait();
  assert.match(p.panel('fetch').textContent, /disk full/);
  assert.equal(p.labelled('fetch', 'Jina Reader').checked, true);
});

// ── Switches and secret inputs ──
test('no checkboxes are rendered and Parallel search flips in place', async () => {
  const p = await opened('search');
  assert.equal(p.doc.querySelectorAll('input[type="checkbox"]').length, 0);
  assert.equal(p.panel('search').querySelectorAll('[role="switch"]').length, 10);
  const node = p.panel('search');
  const parallel = p.labelled('search', 'Parallel search');
  parallel.click();
  await wait();
  assert.equal(p.panel('search'), node, 'no rebuild needed');
  assert.equal(parallel.getAttribute('aria-checked'), 'true');
  assert.match(node.textContent, /Unsaved changes/);
  parallel.click();
  assert.equal(parallel.getAttribute('aria-checked'), 'false');
  assert.doesNotMatch(node.textContent, /Unsaved changes/);
});

const iconOf = (b) => b.querySelector('svg').getAttribute('data-ccas-icon');

test('every key input has show and copy buttons inside its wrapper, hidden while empty', async () => {
  const p = await opened('search');
  p.button('fetch', 'Configure').click();
  await wait();
  const check = (kind, name) => {
    const label = name + ' API key';
    const input = p.labelled(kind, label);
    const eye = p.labelled(kind, 'Show ' + label);
    const copy = p.labelled(kind, 'Copy ' + label);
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
    p.labelled('search', n).click();
    await wait();
    check('search', n);
  }
  for (const n of ['Jina Reader', 'Firecrawl']) {
    p.labelled('fetch', n).fire('change');
    await wait();
    check('fetch', n);
  }
});

test('the eye shows the key, survives a rebuild, and resets on collapse', async () => {
  const p = await opened('search');
  p.labelled('search', 'Exa').click();
  await wait();
  const input = () => p.labelled('search', 'Exa API key');
  p.type(input(), 'secret');
  p.labelled('search', 'Show Exa API key').click();
  assert.equal(input().type, 'text');
  assert.equal(iconOf(p.labelled('search', 'Hide Exa API key')), 'eyeOff');
  p.labelled('search', 'Tavily').click();
  await wait();
  assert.deepEqual([input().type, input().value], ['text', 'secret']);
  p.labelled('search', 'Hide Exa API key').click();
  assert.equal(input().type, 'password');
  p.labelled('search', 'Show Exa API key').click();
  p.button('search', 'Collapse').click();
  await wait();
  p.button('search', 'Configure').click();
  await wait();
  assert.equal(input().type, 'password');
});

test('leaving the page hides shown keys', async () => {
  const p = await opened('search');
  p.labelled('search', 'Exa').click();
  await wait();
  p.type(p.labelled('search', 'Exa API key'), 'secret');
  p.labelled('search', 'Show Exa API key').click();
  const h1 = p.root.querySelector('h1');
  for (const title of ['Models', 'Agents']) {
    h1.textContent = title;
    p.doc.mutated();
    await wait();
  }
  assert.equal(p.labelled('search', 'Exa API key').type, 'password');
});

test('copy writes the key and shows a check for a moment', async () => {
  const p = await opened('search');
  p.labelled('search', 'Exa').click();
  await wait();
  p.type(p.labelled('search', 'Exa API key'), 'secret');
  const copy = p.labelled('search', 'Copy Exa API key');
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
  p.labelled('search', 'Exa').click();
  await wait();
  p.type(p.labelled('search', 'Exa API key'), 'secret');
  p.labelled('search', 'Copy Exa API key').click();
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
  for (const kind of ['search', 'fetch', 'utility']) {
    const { style } = p.panel(kind);
    const got = ['title-size', 'title-line', 'text', 'desc-size', 'muted', 'card-bg', 'card-border', 'card-radius', 'heading-size', 'switch-on', 'switch-off', 'switch-w', 'switch-h'].map((k) => style['--ccas-' + k]);
    assert.deepEqual(got, ['14px', '20px', 'rgb(1, 2, 3)', '11px', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)', '0', '9px', '15px', 'rgb(0, 200, 0)', 'rgb(90, 90, 90)', '32px', '20px'], kind);
  }
});

// ── Dropdown ──
test('dropdown works from the keyboard and closes on Escape and outside press', async () => {
  const p = await opened('search');
  const dd = () => p.labelled('search', 'Max results');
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
  const dd = p.labelled('search', 'Max results');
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

// ── Server not ready ──
test('retries until the local server answers', async () => {
  let n = 0;
  const p = mount({ respond: (path) => { if (path === '/ccursor/state' && n++ < 2) throw new Error('refused'); } });
  await wait(20);
  assert.match(p.panel('search').textContent, /refused/);
  await wait(250);
  assert.ok(n >= 3);
  assert.match(p.panel('search').textContent, /DuckDuckGo/);
});
