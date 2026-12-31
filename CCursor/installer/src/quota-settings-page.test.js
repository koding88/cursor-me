import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUOTA_SETTINGS_PAGE_SCRIPT } from './quota-settings-page.js';

const has = (text) => assert.ok(QUOTA_SETTINGS_PAGE_SCRIPT.includes(text), `missing: ${text}`);
const hasNot = (text) => assert.ok(!QUOTA_SETTINGS_PAGE_SCRIPT.includes(text), `unexpected: ${text}`);

test('page replaces Plan & Usage with Providers & Quota', () => {
  has('__ccursorQuotaSettingsPage');
  has('data-component="glass-settings-tab"');
  has('data-ccursor-quota-view');
  has('PAGE_TITLE="Providers & Quota"');
  has('OLD_TITLES=["Quota & Usage","Plan & Usage"]');
});

test('page keeps the overview, cloud subscriptions and custom providers', () => {
  has('Quota overview');
  has('Refresh all');
  has('Cloud Subscriptions');
  has('Claude Agent');
  has('ChatGPT / Codex');
  has('Ollama Cloud');
  has('claude-agent');
  has('ollama-cloud');
  has('All models');
  has('Fable');
  has('percentRemaining');
  has('Add provider');
  hasNot('Refresh models');
});

test('Utility Model and Web Tools are gone', () => {
  hasNot('Utility Model');
  hasNot('Web Tools');
  hasNot('Scenario tests');
  hasNot('/ccursor/utility-model');
  hasNot('/ccursor/web-tools');
  assert.doesNotMatch(QUOTA_SETTINGS_PAGE_SCRIPT, /utility|webTools|SEARCH_PROVIDERS|FETCH_PROVIDERS/i);
});

test('page calls the existing server endpoints', () => {
  has('/ccursor/state');
  has('/ccursor/quota');
  has('?refresh=1');
  has('/ccursor/cloud/connect');
  has('/ccursor/cloud/cancel');
  has('/ccursor/cloud/disconnect');
  has('/ccursor/providers/save');
  has('/ccursor/providers/fetch-models');
  has('/ccursor/providers/test-model');
  has('/ccursor/providers/test-proxy');
});

test('dropdowns are custom and accessible, with no native select', () => {
  assert.doesNotMatch(QUOTA_SETTINGS_PAGE_SCRIPT, /el\("(select|option)"/);
  hasNot('<select');
  has('function makeDropdown(');
  has('"aria-haspopup","listbox"');
  has('aria-expanded');
  has('"role","listbox"');
  has('"role","option"');
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) has(`"${key}"`);
  has('"Provider type"');
  has('"Auth kind"');
});

test('focus rings stay visible', () => {
  has(':focus-visible');
  assert.doesNotMatch(QUOTA_SETTINGS_PAGE_SCRIPT, /outline:\s*(none|0)/);
});

test('form marks required fields and reports errors', () => {
  has('aria-required');
  has('aria-invalid');
  has('Fields marked * are required.');
  has('ccq-summary');
  has('DEFAULT_CONTEXT=128000, DEFAULT_OUTPUT=8192');
});

test('draft validation accepts complete providers only', () => {
  const start = QUOTA_SETTINGS_PAGE_SCRIPT.indexOf('  function filled(v)');
  const end = QUOTA_SETTINGS_PAGE_SCRIPT.indexOf('  function providerErrors(');
  assert.ok(start > 0 && end > start);
  const draftErrors = new Function(
    `function isCustomType(t){return ["anthropic","openai-chat"].includes(t);}
     ${QUOTA_SETTINGS_PAGE_SCRIPT.slice(start, end)}
     return draftErrors;`,
  )();
  const model = { id: 'm', displayName: 'M', apiModel: 'm-1', contextTokenLimit: 128000, maxOutputTokens: 8192 };
  const keys = (change, raw = '', saved = [], needBaseUrl = false) =>
    draftErrors(
      { id: 'p', name: 'P', type: 'anthropic', baseUrl: '', auth: { kind: 'apiKey', value: 'k' }, models: [model], ...change },
      raw,
      saved,
      needBaseUrl,
    ).map((e) => e.key);

  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ baseUrl: 'https://api.example.com' }, '{"a":"b"}'), []);
  assert.deepEqual(keys({ name: ' ', auth: { kind: 'apiKey', value: '' }, models: [] }), ['name', 'authValue', 'models']);
  assert.deepEqual(keys({}, '', [], true), ['baseUrl']);
  assert.deepEqual(keys({ type: 'nope' }), ['type']);
  assert.deepEqual(keys({ baseUrl: 'localhost:3000' }), ['baseUrl']);
  assert.deepEqual(keys({}, '{bad'), ['headers']);
  assert.deepEqual(keys({}, '[1]'), ['headers']);
  assert.deepEqual(keys({}, '', [{ id: 'q', name: 'p', type: 'anthropic' }]), ['name']);
  assert.deepEqual(keys({ models: [{ ...model, displayName: '', apiModel: ' ' }] }), ['model:m:displayName', 'model:m:apiModel']);
  assert.deepEqual(keys({ proxyUrl: '127.0.0.1:8080' }), ['proxyUrl']);
  assert.deepEqual(keys({ proxyUrl: 'ftp://127.0.0.1' }), ['proxyUrl']);
  for (const proxyUrl of ['', ' ', 'http://127.0.0.1:8080', 'socks5://127.0.0.1:1080']) assert.deepEqual(keys({ proxyUrl }), [], proxyUrl);
  for (const bad of ['', 0, -1, 1.5, undefined]) {
    assert.deepEqual(keys({ models: [{ ...model, contextTokenLimit: bad, maxOutputTokens: bad }] }), [
      'model:m:contextTokenLimit',
      'model:m:maxOutputTokens',
    ]);
  }
});

test('script is self-contained, parses, and is Trusted Types safe', () => {
  hasNot('__QUOTA_PAGE_BRANDS__');
  hasNot('`');
  hasNot('innerHTML');
  hasNot('outerHTML');
  hasNot('insertAdjacentHTML');
  has('createElement(');
  has('createElementNS');
  has('textContent');
  assert.doesNotThrow(() => new Function(QUOTA_SETTINGS_PAGE_SCRIPT));
});

// ── Behavior: runs the real script against a small fake DOM ──
class FakeNode {
  constructor(doc, tag) {
    Object.assign(this, { doc, tagName: tag.toUpperCase(), children: [], parentNode: null, attrs: {}, listeners: {}, style: {}, own: '' });
    Object.assign(this, { className: '', id: '', value: '', hidden: false, disabled: false });
    this.classList = {
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, on) => {
        const rest = this.className.split(' ').filter((x) => x && x !== c);
        this.className = (on ? [...rest, c] : rest).join(' ');
      },
    };
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.own = String(v);
  }
  get isConnected() { return this === this.doc.body || !!this.parentNode?.isConnected; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(n) { n.parentNode?.removeChild(n); n.parentNode = this; this.children.push(n); return n; }
  removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; return n; }
  replaceChild(n, old) { this.children[this.children.indexOf(old)] = n; n.parentNode = this; old.parentNode = null; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(sel) {
    const m = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(sel);
    if (!m) return this.tagName === sel.toUpperCase();
    return m[2] === undefined ? this.attrs[m[1]] !== undefined : this.attrs[m[1]] === m[2];
  }
  querySelectorAll(sel) { return this.all().filter((n) => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) { return this.matches(sel) ? this : (this.parentNode?.closest(sel) ?? null); }
  contains(n) { return n === this || this.all().includes(n); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  emit(type) { for (const fn of this.listeners[type] ?? []) fn({ type, target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() {
    if (this.disabled || this.doc.activeElement === this) return;
    this.doc.activeElement.emit('blur');
    this.doc.active = this;
  }
  click() { if (!this.disabled) this.emit('click'); }
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, bottom: 0 }; }
}

const savedProvider = (change) => ({
  id: 'p1',
  name: 'Acme',
  type: 'anthropic',
  baseUrl: 'https://api.acme.dev',
  auth: { kind: 'apiKey', value: 'k' },
  models: [{ id: 'm1', apiModel: 'old', displayName: 'Old', thinking: false, defaultOn: true, contextTokenLimit: 1000, maxOutputTokens: 100 }],
  ...change,
});

async function openPage(providers, replies = {}) {
  const doc = { activeElement: null, adoptedStyleSheets: [], hasFocus: () => true, addEventListener() {} };
  doc.createElement = (tag) => new FakeNode(doc, tag);
  doc.createElementNS = (_ns, tag) => new FakeNode(doc, tag);
  doc.createTreeWalker = () => ({ nextNode: () => null });
  doc.body = doc.active = new FakeNode(doc, 'body');
  Object.defineProperty(doc, 'activeElement', { get: () => (doc.active.isConnected ? doc.active : doc.body) });
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  const root = doc.body.appendChild(doc.createElement('div'));
  root.setAttribute('data-component', 'glass-settings-tab');
  root.appendChild(doc.createElement('h1')).textContent = 'Plan & Usage';
  root.appendChild(doc.createElement('div'));

  const calls = [];
  const clipboard = { text: null, error: null };
  const fakeFetch = async (url, opts = {}) => {
    const path = url.replace('http://127.0.0.1:39831', '').split('?')[0];
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    const defaults = {
      '/ccursor/state': () => ({ providers, cloud: {} }),
      '/ccursor/quota': () => ({ providers: {} }),
      '/ccursor/providers/save': () => { providers = body.providers; return { ok: true }; },
    };
    assert.ok(replies[path] || defaults[path], 'unexpected request: ' + url);
    calls.push({ path, method: opts.method, body });
    const reply = await (replies[path] ?? defaults[path])(body);
    const status = reply.status ?? 200;
    return { ok: status < 400, status, json: async () => reply.json ?? reply };
  };
  let timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  const clearTimer = (t) => { timers = timers.filter((x) => x !== t); };
  // Runs render timers only; retry and polling delays never fire.
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setImmediate(r));
      const due = timers.filter((t) => t.ms <= 50);
      timers = timers.filter((t) => t.ms > 50);
      for (const t of due) t.fn();
    }
  };
  let observerCb = null;
  new Function(
    'globalThis', 'document', 'window', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'CSSStyleSheet', 'MutationObserver', 'NodeFilter', 'navigator',
    QUOTA_SETTINGS_PAGE_SCRIPT,
  )(
    {}, doc, { addEventListener() {}, innerHeight: 800 }, fakeFetch, setTimer, clearTimer, () => 0,
    class { replaceSync() {} }, class { constructor(cb) { observerCb = cb; } observe() {} }, { SHOW_TEXT: 4 },
    { clipboard: { writeText: async (text) => { if (clipboard.error) throw clipboard.error; clipboard.text = text; } } },
  );
  await settle();

  const maybe = (key) => doc.body.all().find((n) => n.getAttribute('data-ccq-key') === key);
  const page = {
    calls,
    clipboard,
    settle,
    root,
    body: root.children[1],
    doc,
    triggerObserver: () => observerCb && observerCb(),
    runTimers: (ms) => {
      const due = timers.filter((t) => t.ms === ms);
      timers = timers.filter((t) => t.ms !== ms);
      for (const t of due) t.fn();
    },
    text: () => doc.body.textContent,
    hint: () => { const n = page.action('save-hint'); return n.hidden ? '' : n.textContent; },
    proxyStatus: () => { const n = page.action('proxy-status'); return n.hidden ? '' : n.textContent; },
    modelsHint: () => { const n = page.action('models-hint'); return n.hidden ? '' : n.textContent; },
    modelButtons: () => ({ fetch: !page.action('fetch').disabled, add: !page.action('add-model').disabled }),
    // Emits the event directly as well, so the handlers are checked and not only the disabled property.
    pressBlocked: async (name) => { const n = page.action(name); assert.equal(n.disabled, true, name); n.click(); n.emit('click'); await settle(); },
    pid: 'p1',
    active: () => doc.activeElement.getAttribute('data-ccq-key'),
    maybe,
    get: (key) => maybe(key) ?? assert.fail('missing control: ' + key),
    field: (name) => page.get('field:' + page.pid + ':' + name),
    action: (name) => page.get(name + ':' + page.pid),
    click: async (node) => { assert.equal(node.disabled, false, 'button is disabled'); node.focus(); node.click(); await settle(); },
    type: (name, value) => { const n = page.field(name); n.focus(); n.value = value; n.emit('input'); },
    choose: async (name, label) => {
      const trigger = page.field(name);
      await page.click(trigger);
      const option = trigger.parentNode.all().find((n) => n.getAttribute('role') === 'option' && n.textContent === label);
      option.click();
      await settle();
    },
    error: (name) => {
      const id = page.field(name).getAttribute('aria-describedby').split(' ').at(-1);
      const node = doc.body.all().find((n) => n.id === id);
      return node.hidden ? '' : node.textContent;
    },
    sent: (path) => calls.filter((c) => c.path === '/ccursor/providers/' + path),
    status: () => page.action('test-status').textContent,
    openNew: async () => {
      await page.click(page.get('add-provider'));
      page.pid = doc.activeElement.getAttribute('data-ccq-key').split(':')[1];
    },
    openModelForm: async (apiModel = 'claude-x', displayName = 'Claude X') => {
      await page.click(page.action('add-model'));
      page.type('new:apiModel', apiModel);
      page.type('new:displayName', displayName);
    },
  };
  if (providers.length) await page.click(page.action('head'));
  return page;
}
const passes = { '/ccursor/providers/test-model': () => ({ ok: true, text: 'hi', durationMs: 412 }) };

const BOTH = { fetch: true, add: true };
const NEITHER = { fetch: false, add: false };

test('disabled buttons are dimmed and have no hover', () => {
  has('.ccq .ccq-btn:disabled,.ccq .ccq-btn[aria-disabled=true],.ccq .ccq-input:disabled{opacity:0.5;cursor:default}');
  has('.ccq .ccq-btn:hover:not(:disabled,[aria-disabled=true]){');
});

test('cards use the native settings surface and nested boxes add no second background', () => {
  has('--ccq-card:var(--cursor-bg-quaternary,color-mix(in srgb,var(--ccq-text) 4%,transparent));');
  has('--ccq-line:var(--cursor-stroke-tertiary,');
  hasNot('--cursor-bg-secondary');
  const rule = (selector) => {
    const start = QUOTA_SETTINGS_PAGE_SCRIPT.indexOf(`"${selector}{`);
    assert.ok(start > 0, `missing rule: ${selector}`);
    return QUOTA_SETTINGS_PAGE_SCRIPT.slice(start, QUOTA_SETTINGS_PAGE_SCRIPT.indexOf('}', start));
  };
  assert.match(rule('.ccq .ccq-card'), /border:1px solid var\(--ccq-line\);border-radius:8px;background:var\(--ccq-card\)/);
  for (const name of ['remote', 'panel', 'summary']) {
    assert.match(rule('.ccq .ccq-' + name), /border-radius:8px/, name);
    assert.doesNotMatch(rule('.ccq .ccq-' + name), /background/, name);
  }
  for (const selector of ['.ccq', '.ccq .ccq-pad', '.ccq .ccq-provider-body', '.ccq .ccq-model']) assert.doesNotMatch(rule(selector), /background/, selector);
});

const ollamaPage = (account, snapshotAccount, key = 'ollama-cloud') =>
  openPage([], {
    '/ccursor/state': () => ({ providers: [], cloud: { [key]: { connected: true, account } } }),
    '/ccursor/quota': () => ({ providers: { [key]: { plan: 'max', windows: [], account: snapshotAccount } } }),
  });

test('Ollama Cloud shows the account email next to the plan', async () => {
  const saved = 'API key saved';
  for (const [account, snapshot, label] of [
    [{ email: 'state@x.dev', login: 'login' }, { email: 'quota@x.dev' }, 'state@x.dev'],
    [{ login: 'login', name: saved }, { email: 'quota@x.dev' }, 'login'],
    [{ name: saved }, { email: 'quota@x.dev', name: 'Quota Name' }, 'quota@x.dev'],
    [{ email: saved }, { email: 'quota@x.dev' }, 'quota@x.dev'],
    [{ login: saved }, { name: 'Quota Name' }, 'Quota Name'],
    [undefined, { email: 'quota@x.dev' }, 'quota@x.dev'],
    [{ name: 'State Name' }, undefined, 'State Name'],
    [{ name: saved }, undefined, saved],
    [{ name: saved }, { email: ' ', name: saved }, saved],
  ]) {
    const page = await ollamaPage(account, snapshot);
    const text = page.text();
    assert.ok(text.includes(`Ollama Cloud${label} · Max`), `${JSON.stringify([account, snapshot])}: ${text}`);
  }
  assert.ok((await ollamaPage(undefined, undefined)).text().includes('Ollama CloudMax'));
});

test('other subscriptions keep using the account from the state', async () => {
  const page = await ollamaPage({ name: 'State Name' }, { email: 'quota@x.dev' }, 'claude-agent');
  assert.ok(page.text().includes('Claude AgentState Name · Max'));
});

test('Fetch models is disabled until the name, auth value and Base URL are valid', async () => {
  const page = await openPage([], { '/ccursor/providers/fetch-models': () => ({ models: [] }) });
  await page.openNew();
  const button = page.action('fetch');
  assert.equal(page.modelsHint(), 'To fetch or add models: complete or fix Name, Auth value. Fetching also needs a Base URL.');
  assert.equal(button.getAttribute('aria-describedby'), page.action('models-hint').id);
  await page.pressBlocked('fetch');

  page.type('name', 'Acme');
  await page.pressBlocked('fetch');
  page.type('authValue', ' k ');
  assert.equal(page.modelsHint(), 'To fetch models: enter a Base URL.');
  await page.pressBlocked('fetch');
  page.type('baseUrl', 'localhost:3000');
  assert.equal(page.modelsHint(), 'To fetch or add models: complete or fix Base URL.');
  await page.pressBlocked('fetch');
  assert.equal(page.sent('fetch-models').length, 0);

  const input = page.field('baseUrl');
  page.type('baseUrl', 'https://api.acme.dev');
  assert.deepEqual(page.modelButtons(), BOTH);
  assert.equal(page.modelsHint(), '');
  assert.equal(page.action('fetch'), button, 'typing must not rebuild the form');
  assert.equal(page.field('baseUrl'), input);
  assert.match(page.active(), /:baseUrl$/);

  page.type('headers', '{"X-Team":"a"}');
  await page.click(page.action('fetch'));
  const [{ body, method }] = page.sent('fetch-models');
  assert.equal(method, 'POST');
  assert.equal(body.draft.auth.value, 'k');
  assert.deepEqual(body.draft.headers, { 'X-Team': 'a' });
});

test('Fetch models stays disabled while a fetch is running', async () => {
  let answer;
  const page = await openPage([savedProvider()], { '/ccursor/providers/fetch-models': () => new Promise((r) => { answer = r; }) });
  await page.click(page.action('fetch'));
  page.type('name', 'Acme 2');
  assert.deepEqual(page.modelButtons(), { fetch: false, add: true });
  assert.equal(page.action('fetch').textContent, 'Fetching…');
  const input = page.field('name');
  answer({ models: [] });
  await page.settle();
  assert.deepEqual(page.modelButtons(), BOTH);
  assert.equal(page.action('fetch').textContent, 'Fetch models');
  assert.equal(page.field('name'), input, 'the focused field is not rebuilt');
});

test('a Base URL is needed to fetch but not to add a model or save', async () => {
  const page = await openPage([savedProvider({ baseUrl: '' })]);
  assert.deepEqual(page.modelButtons(), { fetch: false, add: true });
  await page.pressBlocked('fetch');
  assert.equal(page.sent('fetch-models').length, 0);
  await page.click(page.action('save'));
  assert.equal(page.sent('save').length, 1);
});

test('each invalid provider field disables both model buttons', async () => {
  const page = await openPage([savedProvider()]);
  assert.deepEqual(page.modelButtons(), BOTH);
  const cases = [['name', ' ', 'Acme', 'Name'], ['authValue', '', 'k', 'Auth value'], ['baseUrl', 'nope', 'https://b.dev', 'Base URL'], ['headers', '{bad', '', 'Custom headers'], ['proxyUrl', '127.0.0.1:1', '', 'Proxy URL']];
  for (const [name, bad, good, label] of cases) {
    page.type(name, bad);
    assert.deepEqual(page.modelButtons(), NEITHER, name);
    assert.equal(page.modelsHint(), 'To fetch or add models: complete or fix ' + label + '.');
    await page.pressBlocked('fetch');
    await page.pressBlocked('add-model');
    page.type(name, good);
    assert.deepEqual(page.modelButtons(), BOTH, name);
    assert.equal(page.modelsHint(), '');
  }
  assert.equal(page.sent('fetch-models').length, 0);
  assert.equal(page.maybe('field:p1:new:apiModel'), undefined);
});

test('an unknown provider type blocks both model buttons', () => {
  const start = QUOTA_SETTINGS_PAGE_SCRIPT.indexOf('  function providerErrors(');
  const end = QUOTA_SETTINGS_PAGE_SCRIPT.indexOf('  // Why the provider cannot be saved yet');
  assert.ok(start > 0 && end > start);
  const modelBlockers = new Function(
    `var drafts={p:{}}, state=null;
     function headersRaw(){return "";}
     function filled(v){return !!v;}
     function draftErrors(){return [{key:"type"},{key:"models"},{key:"model:m:apiModel"}];}
     ${QUOTA_SETTINGS_PAGE_SCRIPT.slice(start, end)}
     return modelBlockers;`,
  )();
  assert.deepEqual(modelBlockers('p'), ['complete or fix Type']);
  assert.deepEqual(modelBlockers('p', true), ['complete or fix Type']);
});

test('a proxy must pass its test before models can be fetched or added', async () => {
  const answers = [];
  const page = await openPage([savedProvider()], { '/ccursor/providers/test-proxy': () => new Promise((r) => answers.push(r)) });
  const button = page.action('add-model');
  page.type('proxyUrl', 'http://127.0.0.1:1');
  assert.deepEqual(page.modelButtons(), NEITHER);
  assert.equal(page.modelsHint(), 'To fetch or add models: test the proxy in Advanced options.');
  await page.click(page.action('test-proxy'));
  assert.equal(page.modelsHint(), 'To fetch or add models: wait for the proxy test.');
  await page.pressBlocked('fetch');
  await page.pressBlocked('add-model');
  answers[0]({ ok: false, error: 'refused' });
  await page.settle();
  assert.deepEqual(page.modelButtons(), NEITHER);
  await page.click(page.action('test-proxy'));
  answers[1]({ ok: true, latencyMs: 1 });
  await page.settle();
  assert.deepEqual(page.modelButtons(), BOTH);
  assert.equal(page.modelsHint(), '');
  page.type('proxyUrl', 'http://127.0.0.1:2');
  assert.deepEqual(page.modelButtons(), NEITHER);
  page.type('proxyUrl', '');
  assert.deepEqual(page.modelButtons(), BOTH);
  assert.equal(page.action('add-model'), button, 'the form was never rebuilt');
  assert.equal(page.sent('fetch-models').length, 0);
});

test('fetched models are added directly and hidden once the connection changes', async () => {
  const page = await openPage([savedProvider()], { '/ccursor/providers/fetch-models': () => ({ models: [{ id: 'a' }, { id: 'b' }] }) });
  await page.click(page.action('fetch'));
  await page.click(page.get('remote:p1:a'));
  assert.equal(page.get('remote:p1:a').disabled, true);
  const list = page.get('remote:p1:b').closest('[data-ccq-scroll]');
  assert.equal(list.hidden, false);
  page.type('baseUrl', 'https://other.dev');
  assert.equal(list.hidden, true);
  await page.click(page.action('save'));
  assert.deepEqual(page.sent('save')[0].body.providers[0].models.map((m) => m.apiModel), ['old', 'a']);
});

test('Add model is disabled while the provider is invalid', async () => {
  const page = await openPage([]);
  await page.openNew();
  page.type('baseUrl', 'nope');
  page.type('headers', '{bad');
  assert.equal(page.modelsHint(), 'To fetch or add models: complete or fix Name, Base URL, Auth value, Custom headers.');
  await page.pressBlocked('add-model');
  assert.equal(page.maybe('field:' + page.pid + ':new:apiModel'), undefined);

  page.type('name', 'Acme');
  page.type('authValue', 'k');
  page.type('baseUrl', '');
  page.type('headers', '');
  await page.click(page.action('add-model'));
  assert.match(page.active(), /:new:apiModel$/);
  assert.equal(page.action('add-model').disabled, true, 'the form is already open');
  assert.equal(page.action('confirm-model').disabled, true);
});

test('Test model reports provider fields that became invalid', async () => {
  const page = await openPage([savedProvider()], passes);
  await page.openModelForm();
  page.type('name', '');
  page.type('headers', '{bad');
  await page.click(page.action('test-model'));
  for (const name of ['name', 'headers']) assert.notEqual(page.error(name), '', name);
  assert.equal(page.active(), 'field:p1:name');
  assert.equal(page.sent('test-model').length, 0);

  await page.click(page.action('cancel-model'));
  assert.equal(page.action('add-model').disabled, true);
  assert.equal(page.active(), 'head:p1', 'focus must not be lost when Add model is disabled');
});

test('a model is added only after its test passes', async () => {
  let answer;
  const page = await openPage([savedProvider({ headers: { a: 'b' } })], {
    '/ccursor/providers/test-model': () => new Promise((r) => { answer = r; }),
  });
  await page.click(page.action('add-model'));
  await page.click(page.action('test-model'));
  assert.notEqual(page.error('new:apiModel'), '');
  assert.notEqual(page.error('new:displayName'), '');
  assert.match(page.active(), /:new:apiModel$/);
  assert.equal(page.sent('test-model').length, 0);

  page.type('new:apiModel', ' claude-x ');
  page.type('new:displayName', 'Claude X');
  await page.click(page.action('test-model'));
  assert.match(page.status(), /^Testing/);
  assert.equal(page.action('confirm-model').disabled, true);
  await page.click(page.action('test-model'));
  assert.equal(page.sent('test-model').length, 1, 'one request at a time');
  assert.deepEqual(page.sent('test-model')[0].body, {
    draft: savedProvider({ headers: { a: 'b' } }),
    model: { apiModel: 'claude-x', displayName: 'Claude X' },
  });

  const input = page.field('new:displayName');
  input.focus();
  answer({ ok: true, text: 'hi', durationMs: 412 });
  await page.settle();
  assert.equal(page.status(), 'Connection OK · 412 ms');
  assert.equal(page.field('new:displayName'), input, 'the result must not rebuild the form');

  await page.click(page.action('confirm-model'));
  assert.equal(page.maybe('confirm-model:p1'), undefined);
  assert.equal(page.active(), 'add-model:p1');
  await page.click(page.action('save'));
  const added = page.sent('save')[0].body.providers[0].models[1];
  assert.match(added.id, /^model-/);
  assert.deepEqual(added, {
    id: added.id, apiModel: 'claude-x', displayName: 'Claude X', thinking: false, defaultOn: true, contextTokenLimit: 128000, maxOutputTokens: 8192,
  });
});

test('changing any tested value requires a new test', async () => {
  const page = await openPage([savedProvider()], passes);
  await page.openModelForm();
  const changes = {
    apiModel: () => page.type('new:apiModel', 'claude-y'),
    displayName: () => page.type('new:displayName', 'Claude Y'),
    baseUrl: () => page.type('baseUrl', 'https://b.dev'),
    authValue: () => page.type('authValue', 'k2'),
    proxyUrl: () => page.type('proxyUrl', 'http://127.0.0.1:1'),
    headers: () => page.type('headers', '{"a":"b"}'),
    authKind: () => page.choose('authKind', 'Bearer token'),
    type: () => page.choose('type', 'OpenAI Responses'),
  };
  for (const [name, change] of Object.entries(changes)) {
    await page.click(page.action('test-model'));
    assert.equal(page.action('confirm-model').disabled, false, name);
    await change();
    assert.equal(page.action('confirm-model').disabled, true, name);
    assert.doesNotMatch(page.status(), /OK/, name);
  }
  await page.click(page.action('test-model'));
  page.type('new:contextTokenLimit', '5');
  assert.equal(page.action('confirm-model').disabled, false, 'limits are not part of the test');
});

test('a late answer for old values is ignored, even if they are typed back', async () => {
  const answers = [];
  const page = await openPage([savedProvider()], { '/ccursor/providers/test-model': () => new Promise((r) => answers.push(r)) });
  await page.openModelForm();
  await page.click(page.action('test-model'));
  page.type('new:apiModel', 'other');
  page.type('new:apiModel', 'claude-x');
  answers[0]({ ok: true, durationMs: 1 });
  await page.settle();
  assert.equal(page.action('confirm-model').disabled, true);
  assert.doesNotMatch(page.status(), /OK/);
});

test('a failed test shows the server error and can be retried', async () => {
  const replies = [{ status: 400, json: { ok: false, error: 'model not found', durationMs: 9 } }, { ok: false, error: 'nope' }, { ok: true, durationMs: null }];
  const page = await openPage([savedProvider()], { '/ccursor/providers/test-model': () => replies.shift() });
  await page.openModelForm();
  await page.click(page.action('test-model'));
  assert.match(page.status(), /model not found/);
  assert.equal(page.action('confirm-model').disabled, true);
  await page.click(page.action('test-model'));
  assert.match(page.status(), /nope/);
  assert.equal(page.action('confirm-model').disabled, true);
  await page.click(page.action('test-model'));
  assert.equal(page.status(), 'Connection OK');
});

test('model limits are optional but must be positive whole numbers', async () => {
  const page = await openPage([savedProvider()], passes);
  await page.openModelForm();
  await page.click(page.action('test-model'));
  page.type('new:contextTokenLimit', '-1');
  page.type('new:maxOutputTokens', '');
  await page.click(page.action('confirm-model'));
  assert.notEqual(page.error('new:contextTokenLimit'), '');
  assert.equal(page.error('new:maxOutputTokens'), '');
  page.type('new:contextTokenLimit', '5000');
  await page.click(page.action('confirm-model'));
  await page.click(page.action('save'));
  const { contextTokenLimit, maxOutputTokens } = page.sent('save')[0].body.providers[0].models[1];
  assert.deepEqual([contextTokenLimit, maxOutputTokens], [5000, 8192]);
});

test('Cancel closes the model form without adding, and reopening starts clean', async () => {
  const page = await openPage([savedProvider()], passes);
  await page.openModelForm();
  await page.click(page.action('test-model'));
  await page.click(page.action('cancel-model'));
  assert.equal(page.maybe('confirm-model:p1'), undefined);
  assert.equal(page.active(), 'add-model:p1');
  await page.click(page.action('add-model'));
  assert.equal(page.field('new:apiModel').value, '');
  assert.equal(page.error('new:apiModel'), '');
  assert.equal(page.action('confirm-model').disabled, true);
});

test('saving the provider keeps an unfinished model form open', async () => {
  const page = await openPage([savedProvider()], passes);
  await page.openModelForm();
  page.type('name', 'Acme 2');
  await page.click(page.action('save'));
  assert.equal(page.sent('save')[0].body.providers[0].models.length, 1);
  assert.equal(page.field('new:apiModel').value, 'claude-x');
});

test('a provider without models cannot be added', async () => {
  const page = await openPage([]);
  await page.openNew();
  page.type('name', 'Acme');
  page.type('authValue', 'k');
  assert.equal(page.action('save').disabled, true);
  assert.equal(page.hint(), 'To add this provider: add at least one model.');
  page.action('save').click();
  await page.settle();
  assert.equal(page.sent('save').length, 0);
});

test('the auth value can be shown and hidden', async () => {
  const page = await openPage([savedProvider()]);
  const input = page.field('authValue');
  const eye = page.action('reveal');
  assert.equal(input.parentNode, eye.parentNode.parentNode, 'the buttons sit in the input wrapper');
  assert.equal(input.type, 'password');
  assert.equal(eye.tagName, 'BUTTON');
  assert.equal(eye.getAttribute('aria-label'), 'Show auth value');
  await page.click(eye);
  assert.equal(input.type, 'text');
  assert.equal(eye.getAttribute('aria-label'), 'Hide auth value');
  await page.click(eye);
  assert.equal(input.type, 'password');
});

test('the auth value can be copied, with a brief confirmation', async () => {
  const page = await openPage([savedProvider()]);
  const copy = page.action('copy');
  const icon = () => copy.querySelector('path').getAttribute('d');
  const idle = icon();
  page.type('authValue', 'k2');
  await page.click(copy);
  assert.equal(page.clipboard.text, 'k2');
  assert.equal(copy.getAttribute('aria-label'), 'Copied');
  assert.notEqual(icon(), idle);
  page.runTimers(1500);
  assert.equal(copy.getAttribute('aria-label'), 'Copy auth value');
  assert.equal(icon(), idle);

  page.clipboard.error = new Error('denied');
  await page.click(copy);
  assert.equal(copy.getAttribute('aria-label'), 'Copy auth value');
  assert.match(page.text(), /Couldn't copy the auth value: denied/);
});

test('auth buttons are disabled while the value is empty, and its error still shows', async () => {
  const page = await openPage([savedProvider()]);
  page.type('authValue', '');
  for (const name of ['reveal', 'copy']) assert.equal(page.action(name).disabled, true, name);
  page.field('name').focus();
  assert.notEqual(page.error('authValue'), '');
  assert.equal(page.field('authValue').getAttribute('aria-invalid'), 'true');
  page.type('authValue', 'x');
  for (const name of ['reveal', 'copy']) assert.equal(page.action(name).disabled, false, name);
});

test('a proxy must pass its test before saving, and again after a change', async () => {
  const answers = [];
  const page = await openPage([savedProvider()], { '/ccursor/providers/test-proxy': () => new Promise((r) => answers.push(r)) });
  assert.equal(page.action('test-proxy').disabled, true);
  assert.equal(page.action('save').disabled, false, 'no proxy, no test');

  page.type('proxyUrl', ' http://127.0.0.1:8080 ');
  assert.equal(page.action('save').disabled, true);
  assert.equal(page.hint(), 'To save: test the proxy in Advanced options.');
  await page.click(page.action('test-proxy'));
  assert.equal(page.proxyStatus(), 'Testing proxy…');
  assert.equal(page.hint(), 'To save: wait for the proxy test.');
  await page.click(page.action('test-proxy'));
  assert.equal(page.sent('test-proxy').length, 1, 'one request at a time');
  const [{ method, body }] = page.sent('test-proxy');
  assert.equal(method, 'POST');
  assert.deepEqual(body, { proxyUrl: 'http://127.0.0.1:8080', baseUrl: 'https://api.acme.dev' });
  answers[0]({ json: { ok: true, status: 401, latencyMs: 87.4 } });
  await page.settle();
  assert.equal(page.proxyStatus(), 'Proxy OK · 87 ms · HTTP 401');
  assert.equal(page.action('save').disabled, false);
  assert.equal(page.hint(), '');

  for (const [name, value] of [['proxyUrl', 'http://127.0.0.1:9090'], ['baseUrl', 'https://b.dev']]) {
    page.type(name, value);
    assert.equal(page.action('save').disabled, true, name);
    assert.doesNotMatch(page.proxyStatus(), /OK/, name);
    await page.click(page.action('test-proxy'));
    answers.at(-1)({ ok: true, latencyMs: 5 });
    await page.settle();
    assert.equal(page.proxyStatus(), 'Proxy OK · 5 ms');
  }

  await page.click(page.action('save'));
  assert.equal(page.sent('save')[0].body.providers[0].proxyUrl, 'http://127.0.0.1:9090');
  assert.equal(page.active(), 'save:p1', 'the passed test still holds, so Save keeps focus');
});

test('a failed proxy test shows the server error and keeps Save disabled', async () => {
  const replies = [{ status: 400, json: { ok: false, error: 'connect ECONNREFUSED', durationMs: 3 } }, { ok: true, latencyMs: 9 }];
  const page = await openPage([savedProvider({ proxyUrl: 'http://127.0.0.1:1' })], { '/ccursor/providers/test-proxy': () => replies.shift() });
  assert.equal(page.action('save').disabled, true, 'a saved proxy needs a test too');
  await page.click(page.action('test-proxy'));
  assert.match(page.proxyStatus(), /connect ECONNREFUSED/);
  assert.equal(page.action('save').disabled, true);
  await page.click(page.action('test-proxy'));
  assert.equal(page.action('save').disabled, false);
  page.type('proxyUrl', '');
  assert.equal(page.proxyStatus(), '');
  assert.equal(page.action('save').disabled, false);
});

test('an invalid proxy URL is reported without calling the server', async () => {
  const page = await openPage([savedProvider()]);
  page.type('proxyUrl', '127.0.0.1:8080');
  await page.click(page.action('test-proxy'));
  assert.notEqual(page.error('proxyUrl'), '');
  assert.match(page.active(), /:proxyUrl$/);
  assert.equal(page.sent('test-proxy').length, 0);
  assert.equal(page.action('save').disabled, true);
  assert.equal(page.hint(), 'To save: complete or fix Proxy URL.');
});

test('a late proxy answer for an old URL is ignored', async () => {
  let answer;
  const page = await openPage([savedProvider({ proxyUrl: 'http://a:1' })], { '/ccursor/providers/test-proxy': () => new Promise((r) => { answer = r; }) });
  await page.click(page.action('test-proxy'));
  page.type('proxyUrl', 'http://b:1');
  page.type('proxyUrl', 'http://a:1');
  answer({ ok: true, latencyMs: 1 });
  await page.settle();
  assert.doesNotMatch(page.proxyStatus(), /OK/);
  assert.equal(page.action('save').disabled, true);
});

test('Add provider is enabled only when every check passes, and says why not', async () => {
  const page = await openPage([], { ...passes, '/ccursor/providers/test-proxy': () => ({ ok: true, latencyMs: 2 }) });
  await page.openNew();
  const blocked = (reason) => {
    assert.equal(page.action('save').disabled, true, reason);
    assert.equal(page.hint(), 'To add this provider: ' + reason + '.');
  };
  blocked('complete or fix Name, Auth value; add at least one model');
  page.type('name', 'Acme');
  page.type('baseUrl', 'nope');
  page.type('authValue', 'k');
  page.type('headers', '{bad');
  blocked('complete or fix Base URL, Custom headers; add at least one model');
  page.type('baseUrl', '');
  page.type('headers', '');
  page.type('proxyUrl', 'http://127.0.0.1:1');
  blocked('test the proxy in Advanced options; add at least one model');
  await page.click(page.action('test-proxy'));
  await page.openModelForm();
  blocked('test the new model, then add it');
  await page.click(page.action('test-model'));
  blocked('click Add model to add the tested model');
  await page.click(page.action('confirm-model'));
  assert.equal(page.action('save').disabled, false);
  assert.equal(page.hint(), '');

  const limit = page.get('add-provider').doc.body.all().find((n) => /:maxOutputTokens$/.test(n.getAttribute('data-ccq-key') ?? ''));
  limit.focus();
  limit.value = '0';
  limit.emit('input');
  blocked('complete or fix Model 1');
  limit.value = '10';
  limit.emit('input');
  await page.click(page.action('save'));
  assert.equal(page.sent('save').length, 1);
});

test('leaving an invalid field shows it inline and in the summary', async () => {
  const page = await openPage([savedProvider()]);
  assert.doesNotMatch(page.text(), /Fix this problem/);
  page.type('name', '');
  assert.equal(page.error('name'), '');
  page.field('baseUrl').focus();
  assert.notEqual(page.error('name'), '');
  assert.match(page.text(), /Fix this problem to save:Enter a provider name\./);
  page.type('name', 'Acme');
  assert.doesNotMatch(page.text(), /Fix this problem/);
});


test('a re-rendered native Plan & Usage page is replaced before the next paint', async () => {
  const page = await openPage([]);
  assert.equal(page.root.querySelector('h1').textContent, 'Providers & Quota');
  assert.ok(page.body.querySelector('[data-ccursor-quota-view="1"]'));
  // React re-creates the native page body after the user clicks quickly.
  const native = page.doc.createElement('div');
  native.textContent = 'Native plan usage';
  page.body.textContent = '';
  page.body.appendChild(native);
  page.triggerObserver();
  assert.equal(native.style.display, 'none');
  assert.equal(native.getAttribute('data-ccursor-quota-native'), '1');
  assert.ok(page.body.querySelector('[data-ccursor-quota-view="1"]'));
});
