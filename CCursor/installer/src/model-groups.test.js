import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_GROUPS_SCRIPT } from './model-groups.js';

const BASE = 'http://127.0.0.1:39831';
const STORAGE_KEY = 'ccursor.modelGroups.expanded.v1';
const GROUPS = [
  { id: 'cloud-claude', name: 'Claude', type: 'claude-agent', models: [{ id: 'opus' }, { id: 'sonnet' }] },
  { id: 'cloud-ollama', name: 'Ollama Cloud', type: 'ollama-cloud', models: [{ id: 'gpt-oss' }] },
  { id: 'custom-1', name: 'My Provider', type: 'openai-chat', models: [{ id: 'my-a' }, { id: 'my-b' }] },
];

// Minimal DOM: only the selectors and APIs that the script uses.
class El {
  constructor(tag) {
    Object.assign(this, { tag, nodeType: 1, attrs: {}, style: {}, children: [], parentNode: null, listeners: {}, text: '' });
  }
  get tagName() { return this.tag.toUpperCase(); }
  get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  contains(n) { return n === this || this.children.some((c) => c.contains(n)); }
  closest(sel) { return this.matches(sel) ? this : this.parentNode?.closest(sel) ?? null; }
  cloneNode() {
    const c = el(this.tag, this.attrs, ...this.children.map((x) => x.cloneNode()));
    c.style = { ...this.style };
    return c;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? (k === 'title' ? this.title : undefined) ?? null; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.text = v; }
  get nextElementSibling() {
    const s = this.parentNode?.children ?? [];
    return s[s.indexOf(this) + 1] ?? null;
  }
  removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; }
  insertBefore(c, ref) {
    c.parentNode?.removeChild(c);
    this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, c);
    c.parentNode = this;
    return c;
  }
  appendChild(c) { return this.insertBefore(c, null); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, init = {}) {
    let stopped = false;
    const e = { target: this, preventDefault() {}, stopPropagation() { stopped = true; }, ...init };
    for (let n = this; n && !stopped; n = n.parentNode) for (const fn of n.listeners[type] ?? []) fn(e);
  }
  focus() { this.focused = true; }
  click() { if (!this.disabled) this.dispatch('click'); }
  matches(sel) {
    const [, tag, rest] = sel.match(/^([a-z]*)(.*)$/);
    if (tag && tag !== this.tag) return false;
    return [...rest.matchAll(/\[([\w-]+)(?:(\$?=)"([^"]*)")?\]/g)].every(([, k, op, v]) => {
      const a = this.getAttribute(k);
      return a !== null && (!op || (op === '=' ? a === v : a.endsWith(v)));
    });
  }
  querySelectorAll(sel) {
    const parts = sel.split(',');
    return this.children.flatMap((c) => [...(parts.some((p) => c.matches(p)) ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

const el = (tag, attrs = {}, ...children) => {
  const e = new El(tag.toLowerCase());
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  children.forEach((c) => e.appendChild(c));
  return e;
};

// nativeMore: 'works' or 'dead' renders the host's collapsed list (enabled rows + the first disabled one).
async function mount({ status = 200, onSwitch = (sw) => sw.toggle(), stored, switchTag = 'button', groups: input = GROUPS, unlisted = [], enabled = [], titles = {}, nativeMore } = {}) {
  let now = 0;
  let timers = [];
  let observe;
  const requests = [];
  const clicks = [];
  const store = new Map(stored ? [[STORAGE_KEY, stored]] : []);
  const groups = structuredClone(input);
  const switches = {};
  const rows = [...groups.flatMap((g) => g.models), ...unlisted.map((id) => ({ id }))].map(({ id }) => {
    const sw = el(switchTag, { role: 'switch', 'aria-label': `${titles[id] ?? id} enabled`, 'aria-checked': 'false', class: 'host-switch off', 'data-off': '' }, el('span', { class: 'host-thumb' }));
    sw.toggle = () => {
      const on = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', on);
      sw.setAttribute('class', `host-switch ${on ? 'on' : 'off'}`);
      sw.removeAttribute(on ? 'data-off' : 'data-on');
      sw.setAttribute(on ? 'data-on' : 'data-off', '');
      observe?.([{ type: 'attributes', target: sw }]);
    };
    sw.addEventListener('click', () => { clicks.push({ id, now }); onSwitch(sw); });
    switches[id] = sw;
    if (enabled.includes(id)) sw.toggle();
    return el('div', { 'data-settings-model-item': '' }, sw);
  });
  const search = el('input', { 'aria-label': 'Add or search model' });
  const native = el('button', { 'aria-label': 'Refresh model list' });
  native.addEventListener('click', () => requests.push('native'));
  const addCustom = el('button');
  addCustom.textContent = 'Add Custom Model';
  const apiKeys = el('button');
  apiKeys.textContent = 'API Keys';
  const searchBox = el('div', {}, search);
  const actions = el('div', {}, native);
  const toolbar = el('div', {}, searchBox, actions);
  const off = rows.filter((row) => row.children[0].getAttribute('aria-checked') !== 'true');
  const late = nativeMore ? off.slice(1) : [];
  const list = el('div', {}, ...rows.filter((row) => !late.includes(row)));
  const more = el('button');
  more.textContent = `Show ${late.length} more`;
  more.clicks = 0;
  more.addEventListener('click', () => {
    more.clicks++;
    if (nativeMore === 'dead') return;
    late.forEach((row) => list.appendChild(row));
    more.textContent = 'Show less';
    observe([{ type: 'childList', target: list, addedNodes: late, removedNodes: [] }]);
  });
  const decoy = el('button');
  decoy.textContent = 'Show 9 more';
  decoy.clicks = 0;
  decoy.addEventListener('click', () => decoy.clicks++);
  const page = el('div', {}, toolbar, el('div', {}, list, ...(nativeMore ? [more] : [])), addCustom, apiKeys);
  const body = el('body', {}, decoy, page);
  const head = el('head');
  const document = el('document', {}, head, body);
  Object.assign(document, { head, body, createElement: (t) => el(t), createElementNS: (_, t) => el(t) });
  let release = null;
  const env = {
    globalThis: {},
    window: el('window'),
    document,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    MutationObserver: class { constructor(cb) { observe = cb; } observe() {} },
    setInterval() {},
    setTimeout: (fn, ms) => timers.push({ fn, at: now + ms }),
    fetch: async (url, opts) => {
      requests.push(opts.method === 'POST' ? { url, body: JSON.parse(opts.body) } : 'groups');
      if (opts.method === 'POST' && ui.hold) await new Promise((r) => { release = r; });
      const ok = opts.method !== 'POST' || ui.status === 200;
      return { ok, json: async () => ({ groups }) };
    },
  };
  const ui = {
    groups, document, rows, list, more, decoy, switches, search, searchBox, actions, native, addCustom, apiKeys, toolbar, body, requests, clicks, store, status, hold: false,
    release: () => release(),
    pendingTimers: () => timers.length,
    mutate: (node) => observe([{ type: 'childList', target: node.parentNode ?? body, addedNodes: [node], removedNodes: [] }]),
    css: () => head.querySelector('style').textContent,
    part: (id, name) => ui.header(id).querySelector(`[data-ccursor-${name}]`),
    note: (id) => { const foot = body.querySelectorAll('[data-ccursor-model-foot]')[ui.headers().indexOf(id)]; return foot.getAttribute('data-note') ? foot.querySelector('[data-ccursor-note-text]').textContent : ''; },
    focusWindow: () => env.window.dispatch('focus'),
    header: (id) => body.querySelector(`[data-ccursor-model-group="${id}"]`),
    buttons: (scope = '') => body.querySelectorAll(`[data-ccursor-bulk-action][data-ccursor-bulk-scope="${scope}"]`),
    button: (action, scope = '') => body.querySelector(`[data-ccursor-bulk-action="${action}"][data-ccursor-bulk-scope="${scope}"]`),
    showMore: () => body.querySelector('[data-ccursor-show-more]'),
    foot: (id) => body.querySelectorAll('[data-ccursor-model-foot]')[ui.headers().indexOf(id)],
    footAction: (id) => ui.header(id).querySelector('[data-ccursor-note-action]'),
    headers: () => body.querySelectorAll('[data-ccursor-model-group]').map((h) => h.getAttribute('data-ccursor-model-group')),
    shown: () => Object.keys(switches).filter((id) => { const row = switches[id].parentNode; return row.parentNode && row.style.display !== 'none'; }),
    on: () => Object.keys(switches).filter((id) => switches[id].getAttribute('aria-checked') === 'true'),
    async run(ms) {
      const end = now + ms;
      for (;;) {
        await new Promise(setImmediate);
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    },
  };
  new Function(...Object.keys(env), MODEL_GROUPS_SCRIPT)(...Object.values(env));
  await ui.run(50);
  requests.length = 0;
  return ui;
}

test('script is valid, self-contained and Trusted Types safe', () => {
  assert.doesNotThrow(() => new Function(MODEL_GROUPS_SCRIPT));
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('__MODEL_GROUP_BRANDS__'));
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('`'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(MODEL_GROUPS_SCRIPT));
  assert.ok(!/(createElement|part)\(["']select["']/.test(MODEL_GROUPS_SCRIPT));
});

test('toolbar and every provider header show exactly one refresh icon and one switch', async () => {
  const ui = await mount();
  assert.equal(ui.native.style.display, 'none');
  assert.equal(ui.toolbar.querySelectorAll('button').filter((b) => b.style.display !== 'none').length, 2);
  for (const scope of ['', ...GROUPS.map((g) => g.id)]) {
    const root = scope ? ui.header(scope) : ui.toolbar;
    const suffix = scope ? ` (${GROUPS.find((g) => g.id === scope).name})` : '';
    assert.deepEqual(ui.buttons(scope).map((b) => b.getAttribute('data-ccursor-bulk-action')), ['refresh', 'toggle']);
    assert.equal(root.querySelectorAll('[role="switch"]').length, 1);
    assert.ok(ui.button('refresh', scope).querySelector('svg'));
    assert.equal(ui.button('refresh', scope).title, `Refresh models${suffix}`);
    const sw = ui.button('toggle', scope);
    assert.equal(sw.getAttribute('role'), 'switch');
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    assert.equal(sw.getAttribute('tabindex'), '0');
    assert.equal(sw.title, `Enable all models${suffix}`);
    for (const b of ui.buttons(scope)) assert.equal(b.getAttribute('aria-label'), b.title);
  }
  assert.ok(!MODEL_GROUPS_SCRIPT.includes('Disable all models'));
});

for (const switchTag of ['button', 'div']) {
  test(`switch copies the look of a host <${switchTag}> switch in the same state`, async () => {
    const ui = await mount({ switchTag });
    const look = (sw) => [sw.tag, sw.getAttribute('class'), sw.getAttribute('data-on'), sw.getAttribute('data-off'), sw.querySelectorAll('span').length];
    assert.deepEqual(look(ui.button('toggle')), look(ui.switches.opus));
    ui.button('toggle', 'cloud-claude').click();
    await ui.run(500);
    assert.deepEqual(look(ui.button('toggle', 'cloud-claude')), [switchTag, 'host-switch on', '', null, 1]);
    assert.deepEqual(look(ui.button('toggle')), [switchTag, 'host-switch off', null, '', 1]);
    assert.equal(ui.button('toggle', 'cloud-claude').title, 'Enable all models (Claude)');
  });
}

test('switch follows single model toggles and is checked only when the whole scope is on', async () => {
  const ui = await mount();
  const checked = (scope) => ui.button('toggle', scope).getAttribute('aria-checked');
  ui.switches.opus.click();
  await ui.run(50);
  assert.equal(checked('cloud-claude'), 'false');
  ui.switches.sonnet.click();
  await ui.run(50);
  assert.equal(checked('cloud-claude'), 'true');
  assert.equal(checked(''), 'false');
  ui.switches.opus.click();
  await ui.run(50);
  assert.equal(checked('cloud-claude'), 'false');
});

test('controls keep fixed sizes while the search box and provider name can shrink', async () => {
  const ui = await mount();
  assert.equal(ui.toolbar.style.maxWidth, '100%');
  assert.equal(ui.toolbar.style.boxSizing, 'border-box');
  assert.equal(ui.toolbar.style.paddingRight, '12px');
  assert.equal(ui.toolbar.style.columnGap, '8px');
  assert.equal(ui.actions.style.width, 'auto');
  assert.equal(ui.actions.style.flex, 'none');
  for (const n of [ui.search, ui.searchBox]) assert.equal(n.style.minWidth, '0');
  const css = ui.css();
  assert.match(css, /\[data-ccursor-model-group\]\{[^}]*width:100%;max-width:100%;min-width:0;min-height:52px/);
  assert.match(css, /\[data-ccursor-model-text\]\{[^}]*flex:1;min-width:0/);
  assert.match(css, /\[data-ccursor-model-name\],\[data-ccursor-model-meta\]\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/);
  assert.match(css, /\[data-ccursor-model-tile\]\{[^}]*flex:none;width:28px;height:28px/);
  assert.match(css, /\[data-ccursor-bulk-action='refresh'\]\{[^}]*flex:none;width:28px;height:28px/);
  assert.match(css, /\[data-ccursor-model-bulk\]\{[^}]*gap:8px;flex:none\}/);
});

test('a remounted host refresh button is hidden again without duplicating the toolbar', async () => {
  const ui = await mount();
  ui.toolbar.removeChild(ui.native);
  const fresh = ui.toolbar.appendChild(el('button', { title: 'Refreshing model list' }));
  ui.mutate(fresh);
  await ui.run(50);
  assert.equal(fresh.style.display, 'none');
  assert.equal(ui.buttons().length, 2);
});

test('global refresh posts {}, then clicks the host refresh, then reloads groups', async () => {
  const ui = await mount();
  ui.button('refresh').click();
  await ui.run(50);
  assert.deepEqual(ui.requests, [{ url: `${BASE}/ccursor/cloud/refresh-models`, body: {} }, 'native', 'groups']);
});

for (const type of ['claude-agent', 'chatgpt', 'ollama-cloud', 'google-ai-plan', 'github-copilot', 'anthropic', 'openai-chat', 'openai-responses', 'gemini']) {
  test(`provider refresh uses the right endpoint for ${type}, after the header is rebuilt`, async () => {
    const ui = await mount();
    const before = ui.header('custom-1');
    ui.groups[2].type = type;
    ui.focusWindow();
    ui.button('refresh').click();
    await ui.run(50);
    if (type !== 'openai-chat') assert.notEqual(ui.header('custom-1'), before);
    ui.requests.length = 0;
    ui.button('refresh', 'custom-1').click();
    await ui.run(50);
    const custom = ['anthropic', 'openai-chat', 'openai-responses', 'gemini'].includes(type);
    assert.deepEqual(ui.requests, [
      custom
        ? { url: `${BASE}/ccursor/providers/refresh-models`, body: { providerId: 'custom-1' } }
        : { url: `${BASE}/ccursor/cloud/refresh-models`, body: { provider: type } },
      'groups',
    ]);
  });
}

test('refresh button is busy only for its own scope while the request runs', async () => {
  const ui = await mount();
  ui.hold = true;
  ui.button('refresh', 'cloud-claude').click();
  await ui.run(50);
  assert.equal(ui.button('refresh', 'cloud-claude').disabled, true);
  assert.equal(ui.button('refresh', 'cloud-claude').getAttribute('aria-busy'), 'true');
  assert.equal(ui.button('refresh', 'cloud-ollama').disabled, false);
  assert.equal(ui.button('toggle').getAttribute('aria-disabled'), 'false');
  ui.release();
  await ui.run(50);
  assert.equal(ui.button('refresh', 'cloud-claude').disabled, false);
});

test('switch clicks every pending model switch synchronously, then turns all off', async () => {
  const ui = await mount();
  ui.switches.opus.toggle();
  ui.button('toggle').click();
  assert.deepEqual(ui.clicks.map((c) => c.id), ['sonnet', 'gpt-oss', 'my-a', 'my-b']);
  assert.equal(new Set(ui.clicks.map((c) => c.now)).size, 1);
  for (const scope of ['', 'custom-1']) assert.equal(ui.button('toggle', scope).getAttribute('aria-disabled'), 'true');
  assert.equal(ui.button('toggle').getAttribute('aria-busy'), 'true');
  assert.equal(ui.button('toggle', 'custom-1').getAttribute('aria-busy'), 'false');
  ui.button('toggle').click();
  await ui.run(500);
  assert.equal(ui.clicks.length, 4);
  assert.equal(ui.button('toggle').getAttribute('aria-disabled'), 'false');
  assert.equal(ui.button('toggle').getAttribute('aria-checked'), 'true');
  ui.button('toggle').click();
  assert.deepEqual(ui.on(), []);
});

test('provider switch only touches its own models, even while collapsed', async () => {
  const ui = await mount();
  ui.button('toggle', 'cloud-claude').click();
  await ui.run(500);
  assert.deepEqual(ui.on(), ['opus', 'sonnet']);
  ui.button('toggle').click();
  await ui.run(500);
  ui.button('toggle', 'custom-1').click();
  await ui.run(500);
  assert.deepEqual(ui.on(), ['opus', 'sonnet', 'gpt-oss']);
});

test('switch works with Enter and Space and ignores key repeat', async () => {
  const ui = await mount();
  const sw = ui.button('toggle', 'cloud-claude');
  sw.dispatch('keydown', { key: 'Enter' });
  await ui.run(500);
  assert.deepEqual(ui.on(), ['opus', 'sonnet']);
  sw.dispatch('keydown', { key: ' ', repeat: true });
  assert.deepEqual(ui.on(), ['opus', 'sonnet']);
  sw.dispatch('keydown', { key: ' ' });
  await ui.run(500);
  assert.deepEqual(ui.on(), []);
});

test('bulk toggle retries missed switches in batches and stops after 3 passes', async () => {
  const ui = await mount({ onSwitch() {} });
  ui.button('toggle').click();
  await ui.run(5000);
  assert.equal(ui.clicks.length, 15);
  assert.equal(new Set(ui.clicks.map((c) => c.now)).size, 3);
  assert.equal(ui.button('toggle').getAttribute('aria-disabled'), 'false');
});

test('locked model switches are skipped and do not keep the switch off', async () => {
  const ui = await mount();
  ui.switches.opus.setAttribute('aria-disabled', 'true');
  ui.button('toggle').click();
  await ui.run(500);
  assert.deepEqual(ui.on(), ['sonnet', 'gpt-oss', 'my-a', 'my-b']);
  assert.equal(ui.button('toggle').getAttribute('aria-checked'), 'true');
  ui.button('toggle').click();
  await ui.run(500);
  assert.deepEqual(ui.on(), []);
});

test('groups start collapsed, toggle by mouse and keyboard, and persist', async () => {
  const ui = await mount({ enabled: ['opus', 'gpt-oss'] });
  const header = ui.header('cloud-claude');
  assert.equal(header.tag, 'div');
  assert.equal(header.getAttribute('role'), 'button');
  assert.equal(header.getAttribute('tabindex'), '0');
  assert.ok(ui.rows.every((r) => r.style.display === 'none'));
  const steps = [() => header.click(), () => header.dispatch('keydown', { key: 'Enter' }), () => header.dispatch('keydown', { key: ' ' })];
  for (const [i, step] of steps.entries()) {
    step();
    await ui.run(50);
    assert.equal(header.getAttribute('aria-expanded'), String(i % 2 === 0));
  }
  assert.deepEqual(JSON.parse(ui.store.get(STORAGE_KEY)), { 'cloud-claude': true });
  assert.equal(ui.rows[0].style.display, '');
  assert.equal(ui.rows[2].style.display, 'none');

  const again = await mount({ stored: ui.store.get(STORAGE_KEY) });
  assert.equal(again.header('cloud-claude').getAttribute('aria-expanded'), 'true');
});

test('header controls never toggle their group', async () => {
  const ui = await mount();
  for (const b of ui.buttons('cloud-claude')) {
    b.click();
    b.dispatch('keydown', { key: 'Enter' });
    b.dispatch('keydown', { key: ' ' });
    await ui.run(500);
  }
  ui.header('cloud-claude').querySelector('[data-ccursor-model-bulk]').click();
  await ui.run(50);
  assert.equal(ui.header('cloud-claude').getAttribute('aria-expanded'), 'false');
  assert.equal(ui.store.has(STORAGE_KEY), false);
});

test('search forces groups open and removed host entries stay hidden', async () => {
  const ui = await mount();
  assert.equal(ui.addCustom.style.display, 'none');
  assert.equal(ui.apiKeys.style.display, 'none');
  ui.search.value = 'opus';
  ui.mutate(el('div'));
  await ui.run(50);
  assert.ok(ui.rows.every((r) => r.style.display === ''));
  assert.equal(ui.store.has(STORAGE_KEY), false);
});

test('observer ignores our own nodes and reacts to host nodes', async () => {
  const ui = await mount();
  for (const node of [ui.header('cloud-claude'), ui.toolbar.querySelector('[data-ccursor-model-bulk]'), ui.button('refresh', 'cloud-claude'), ui.button('toggle').children[0]]) ui.mutate(node);
  assert.equal(ui.pendingTimers(), 0);
  ui.mutate(el('div'));
  assert.equal(ui.pendingTimers(), 1);
});

const ALL_OPEN = JSON.stringify(Object.fromEntries(GROUPS.map((g) => [g.id, true])));

test('native Show N more is clicked once and hidden, and every provider gets its rows', async () => {
  const ui = await mount({ nativeMore: 'works', enabled: ['my-a'], stored: ALL_OPEN });
  assert.equal(ui.more.clicks, 1);
  assert.equal(ui.more.style.display, 'none');
  assert.equal(ui.decoy.clicks, 0);
  assert.notEqual(ui.decoy.style.display, 'none');
  assert.deepEqual(ui.headers(), ['cloud-claude', 'custom-1', 'cloud-ollama']);
  assert.ok(ui.rows.every((r) => r.parentNode === ui.list));
  assert.deepEqual(ui.shown(), ['my-a']);
  ui.mutate(el('div'));
  await ui.run(50);
  assert.equal(ui.more.clicks, 1);

  ui.more.textContent = 'Show 4 more';
  ui.mutate(el('div'));
  await ui.run(50);
  assert.equal(ui.more.clicks, 2, 'clicked again after the host collapses its list');
});

test('a native Show N more that does nothing is not clicked again, stays usable and hides no provider', async () => {
  const ui = await mount({ nativeMore: 'dead' });
  await ui.run(500);
  assert.notEqual(ui.more.style.display, 'none');
  for (let i = 0; i < 3; i++) {
    ui.mutate(el('div'));
    await ui.run(50);
  }
  assert.equal(ui.more.clicks, 1);
  assert.notEqual(ui.more.style.display, 'none');
  assert.deepEqual(ui.headers().sort(), GROUPS.map((g) => g.id).sort());
});

test('providers without rows still get a header, in provider order, without moving nodes on the next pass', async () => {
  const empty = (id) => ({ id, name: id, type: 'chatgpt', models: [] });
  const [a, b, c] = GROUPS;
  const ui = await mount({ groups: [empty('e1'), empty('e2'), a, empty('e3'), b, c, empty('e4')] });
  const order = ['e1', 'e2', a.id, 'e3', b.id, c.id, 'e4'];
  assert.deepEqual(ui.headers(), order);
  assert.equal(ui.header('e1').getAttribute('aria-label'), 'e1, no models');
  let moves = 0;
  const insert = ui.list.insertBefore;
  ui.list.insertBefore = function (...args) { moves++; return insert.apply(this, args); };
  ui.mutate(el('div'));
  await ui.run(50);
  assert.equal(moves, 0);

  ui.search.value = 'zzz';
  ui.rows.forEach((r) => ui.list.removeChild(r));
  ui.mutate(el('div'));
  await ui.run(50);
  assert.deepEqual(ui.headers(), order);
  ui.searchBox.removeChild(ui.search);
  ui.mutate(el('div'));
  await ui.run(50);
  assert.deepEqual(ui.headers(), [], 'nothing is left behind once the Models page is gone');
  assert.equal(ui.showMore(), null);
});

test('each provider foot shows and hides only its own disabled rows', async () => {
  const ui = await mount({ enabled: ['opus', 'my-a', 'auto'], unlisted: ['auto', 'old'], stored: JSON.stringify({ 'cloud-claude': true }) });
  assert.equal(ui.showMore(), null, 'no global show more control');
  assert.deepEqual(ui.shown(), ['opus', 'auto']);
  assert.equal(ui.footAction('cloud-claude').textContent, 'Show 1 disabled');
  assert.equal(ui.footAction('cloud-claude').style.display, '');
  assert.equal(ui.footAction('custom-1').style.display, 'none', 'collapsed provider hides its header action');

  ui.footAction('cloud-claude').click();
  await ui.run(50);
  assert.deepEqual(ui.shown(), ['opus', 'sonnet', 'auto']);
  assert.equal(ui.footAction('cloud-claude').textContent, 'Hide disabled');
  ui.footAction('cloud-claude').click();
  await ui.run(50);
  assert.deepEqual(ui.shown(), ['opus', 'auto']);
  assert.equal(ui.footAction('cloud-claude').textContent, 'Show 1 disabled');

  ui.header('custom-1').click();
  await ui.run(50);
  assert.equal(ui.footAction('custom-1').textContent, 'Show 1 disabled');
  ui.footAction('custom-1').click();
  await ui.run(50);
  assert.deepEqual(ui.shown(), ['opus', 'my-a', 'my-b', 'auto']);
  assert.equal(ui.footAction('cloud-claude').textContent, 'Show 1 disabled', 'other provider stays closed');

  ui.switches.sonnet.click();
  await ui.run(50);
  assert.ok(ui.shown().includes('sonnet'));
  assert.equal(ui.footAction('cloud-claude').style.display, 'none', 'no disabled models left');
});

test('search forces all rows visible and hides provider foot actions; nothing is disabled by a global control', async () => {
  const ui = await mount({ enabled: ['opus'], stored: ALL_OPEN });
  assert.equal(ui.showMore(), null);
  assert.notEqual(ui.footAction('cloud-claude').style.display, 'none');
  ui.search.value = 'o';
  ui.mutate(el('div'));
  await ui.run(50);
  assert.equal(ui.footAction('cloud-claude').style.display, 'none');
  assert.equal(ui.shown().length, 5);
  ui.search.value = '';
  ui.mutate(el('div'));
  await ui.run(50);
  assert.deepEqual(ui.shown(), ['opus']);
  ui.button('toggle').click();
  await ui.run(500);
  assert.equal(ui.shown().length, 5);
  assert.equal(ui.footAction('cloud-claude').style.display, 'none', 'no disabled models left');
});

test('bulk switch also reaches rows the host had not rendered', async () => {
  const ui = await mount({ nativeMore: 'works' });
  ui.button('toggle').click();
  assert.equal(new Set(ui.clicks.map((c) => c.now)).size, 1);
  assert.equal(ui.on().length, 5);
});

const OLLAMA_TITLES = [
  'gpt-oss:20b', '  GPT-OSS:20B ', 'ollama-cloud-gpt-oss:20b', 'GPT  OSS 20B',
  'gpt-oss:20b · Ollama Cloud', 'gpt-oss:20b (Ollama Cloud)', 'gpt-oss:20b - Ollama  Cloud', 'Ollama Cloud · gpt-oss:20b',
  'Ollama Cloud gpt-oss:20b', 'gpt-oss:20b Ollama Cloud', 'gpt-oss:20b · Pro', 'renamed-model (Ollama Cloud)',
  'gpt-oss', 'gpt-oss:latest', 'gpt-oss (Ollama Cloud)', 'Ollama Cloud gpt-oss',
];
const TAGGED = [GROUPS[0], { ...GROUPS[1], models: [{ id: 'ollama-cloud-gpt-oss:20b', apiModel: 'gpt-oss:20b', displayName: 'GPT OSS 20B' }, { id: 'glm-5' }] }, GROUPS[2]];

for (const title of OLLAMA_TITLES) {
  test(`row titled "${title}" belongs to Ollama Cloud for both grouping and its switch`, async () => {
    const id = 'ollama-cloud-gpt-oss:20b';
    const ui = await mount({ groups: TAGGED, titles: { [id]: title } });
    assert.equal(ui.header('cloud-ollama').nextElementSibling, ui.switches[id].parentNode);
    const sw = ui.button('toggle', 'cloud-ollama');
    assert.equal(sw.getAttribute('aria-disabled'), 'false');
    sw.click();
    assert.equal(new Set(ui.clicks.map((c) => c.now)).size, 1);
    await ui.run(500);
    assert.deepEqual(ui.on(), [id, 'glm-5']);
    assert.equal(ui.button('toggle', 'cloud-ollama').getAttribute('aria-checked'), 'true');
    ui.button('toggle', 'cloud-ollama').click();
    await ui.run(500);
    assert.deepEqual(ui.on(), []);
  });
}

test('rows that only resemble a provider or have an ambiguous tag base stay ungrouped', async () => {
  const models = (...ids) => ids.map((id) => ({ id }));
  const groups = [
    { id: 'claude', name: 'Claude', type: 'claude-agent', models: models('opus', 'qwen:1b') },
    { id: 'work', name: 'Work', type: 'openai-chat', models: models('gpt', 'qwen:2b') },
    { id: 'openai-work', name: 'OpenAI (Work)', type: 'openai-chat', models: models('x') },
  ];
  const ui = await mount({ groups, titles: { x: 'renamed · OpenAI (Work)' }, unlisted: ['Claude Opus 9', 'qwen', 'Claude: Opus'] });
  for (const scope of ['claude', 'work', 'openai-work']) {
    ui.button('toggle', scope).click();
    await ui.run(500);
  }
  assert.deepEqual(ui.on(), ['opus', 'qwen:1b', 'gpt', 'qwen:2b', 'x']);
  assert.equal(ui.header('openai-work').nextElementSibling, ui.switches.x.parentNode);
});

test('provider switch is disabled only without models or during a bulk toggle', async () => {
  const empty = { id: 'empty', name: 'Empty', type: 'chatgpt', models: [] };
  const ui = await mount({ groups: [...GROUPS, empty], enabled: ['my-a', 'my-b'] });
  const state = (scope, attr) => ui.button('toggle', scope).getAttribute(attr);
  ui.switches['gpt-oss'].setAttribute('aria-disabled', 'true');
  ui.switches['my-a'].disabled = true;
  ui.switches['my-b'].disabled = true;
  ui.list.removeChild(ui.switches.opus.parentNode);
  ui.list.removeChild(ui.switches.sonnet.parentNode);
  ui.mutate(el('div'));
  await ui.run(50);
  for (const g of GROUPS) {
    assert.equal(state(g.id, 'aria-disabled'), 'false', g.id);
    assert.equal(ui.button('toggle', g.id).style.opacity, '1', g.id);
  }
  assert.equal(state('empty', 'aria-disabled'), 'true');
  assert.equal(state('cloud-ollama', 'aria-checked'), 'false');
  assert.equal(state('custom-1', 'aria-checked'), 'true');

  ui.button('toggle', 'cloud-ollama').click();
  await ui.run(500);
  assert.deepEqual(ui.clicks, [], 'locked host switches are never clicked');
  assert.equal(state('cloud-ollama', 'aria-disabled'), 'false');
});

test('the stylesheet guards hover and motion, shows focus and has no hardcoded solid colors', async () => {
  const css = (await mount()).css();
  const guarded = css.match(/@media \(hover:hover\)\{(?:[^{}]*\{[^{}]*\})*\}/)[0];
  assert.equal(guarded.split(':hover').length, css.split(':hover').length);
  assert.ok(!/mouseenter|mouseleave/.test(MODEL_GROUPS_SCRIPT));
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{.*transition:none.*animation:none/);
  for (const part of ['model-group', 'bulk-action', 'note-action']) assert.ok(css.includes(`[data-ccursor-${part}]:focus-visible`), part);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(css));
  assert.equal(css.split('{').length, css.split('}').length);
});

test('any provider gets a header: brand mark, initials or a generic glyph in the same tile', async () => {
  const g = (id, name, type, models = []) => ({ id, name, type, models });
  const long = 'Internal Gateway For The Platform Engineering Team In Singapore';
  const ui = await mount({ groups: [
    g('claude', 'Claude Agent (Claude Code)', 'claude-agent', [{ id: 'opus' }]),
    g('long', long, 'something-new', [{ id: 'x1' }]),
    g('groq', 'groq', 'openai-chat'),
    g('azure', 'Azure OpenAI', 'openai-chat'),
    g('viet', 'điện toán', ''),
    g('emoji', '🚀', 'custom'),
    g('blank', '', ''),
  ] });
  const tile = (id) => ui.part(id, 'model-tile');
  assert.equal(ui.headers().length, 7);
  const look = Object.fromEntries(ui.headers().map((id) => [id, tile(id).textContent || (tile(id).querySelector('path').getAttribute('d').startsWith('M12 3.5') ? 'glyph' : 'brand')]));
  assert.deepEqual(look, { claude: 'brand', long: 'IG', groq: 'GR', azure: 'brand', viet: 'ĐT', emoji: 'glyph', blank: 'BL' });
  for (const id of ui.headers()) assert.equal(tile(id).getAttribute('aria-hidden'), 'true');
  assert.equal(ui.part('long', 'model-name').textContent, long);
  assert.equal(ui.part('long', 'model-name').title, long);
  assert.equal(ui.part('groq', 'model-meta').textContent, 'No models');
  assert.equal(ui.button('toggle', 'groq').getAttribute('aria-disabled'), 'true');
  assert.equal(ui.button('refresh', 'groq').disabled, false);
  ui.header('groq').click();
  await ui.run(50);
  assert.equal(ui.note('groq'), 'This provider has no models. Refresh to check again.');
});

test('a trailing parenthetical is dropped for display only, unless two providers would look the same', async () => {
  const g = (id, name) => ({ id, name, type: 'openai-chat', models: [{ id: `${id}-m` }] });
  const ui = await mount({
    groups: [g('a', 'Claude Agent (Claude Code)'), g('b', 'Router (Work)'), g('c', 'Router (Home)'), g('d', '(Local)')],
    titles: { 'a-m': 'renamed (Claude Agent (Claude Code))' },
  });
  assert.deepEqual(ui.headers().map((id) => ui.part(id, 'model-name').textContent), ['Claude Agent', 'Router (Work)', 'Router (Home)', '(Local)']);
  assert.equal(ui.part('a', 'model-name').title, 'Claude Agent (Claude Code)');
  assert.equal(ui.header('a').getAttribute('aria-label'), 'Claude Agent, 0 of 1 model on');
  assert.equal(ui.button('refresh', 'a').title, 'Refresh models (Claude Agent)');
  assert.equal(ui.button('toggle', 'a').title, 'Enable all models (Claude Agent)');
  assert.equal(ui.header('a').nextElementSibling, ui.switches['a-m'].parentNode, 'matching still uses the full name');
});

test('header count follows single toggles and is not claimed while rows are missing', async () => {
  const ui = await mount({ enabled: ['opus'] });
  const meta = () => ui.part('cloud-claude', 'model-meta').textContent;
  assert.equal(meta(), '1 of 2 on');
  ui.switches.sonnet.click();
  await ui.run(50);
  assert.equal(meta(), '2 of 2 on');
  ui.list.removeChild(ui.switches.sonnet.parentNode);
  ui.mutate(el('div'));
  await ui.run(50);
  assert.equal(meta(), '2 models');
});

test('an open group whose models are all off says so and can show them', async () => {
  const ui = await mount({ enabled: ['gpt-oss'], stored: ALL_OPEN });
  assert.equal(ui.note('cloud-claude'), 'Every model here is off.');
  assert.equal(ui.note('cloud-ollama'), '');
  const foot = ui.rows[1].nextElementSibling;
  assert.equal(foot.getAttribute('data-ccursor-model-foot'), '1');
  assert.equal(foot.querySelector('button'), null, 'the toggle lives in the provider header');
  ui.footAction('cloud-claude').click();
  await ui.run(50);
  assert.equal(ui.note('cloud-claude'), '');
  assert.ok(ui.shown().includes('opus'));
  assert.equal(ui.footAction('cloud-claude').textContent, 'Hide disabled');
});

test('a failed refresh is shown on its own provider until the next refresh', async () => {
  const ui = await mount({ status: 500 });
  const meta = (id) => ui.part(id, 'model-meta').textContent;
  ui.button('refresh', 'custom-1').click();
  await ui.run(50);
  assert.equal(meta('custom-1'), 'Refresh failed');
  assert.equal(meta('cloud-claude'), '0 of 2 on');
  assert.equal(ui.button('refresh', 'custom-1').title, 'Refresh models (My Provider). Last refresh failed');
  ui.status = 200;
  ui.hold = true;
  ui.button('refresh', 'custom-1').click();
  await ui.run(50);
  assert.equal(meta('custom-1'), 'Refreshing');
  ui.release();
  await ui.run(50);
  assert.equal(meta('custom-1'), '0 of 2 on');
  assert.equal(ui.button('refresh', 'custom-1').title, 'Refresh models (My Provider)');
});

test('a click beside a small switch, on its slot, counts as a click on the switch', async () => {
  const ui = await mount();
  ui.button('toggle', 'cloud-claude').parentNode.click();
  await ui.run(500);
  assert.deepEqual(ui.on(), ['opus', 'sonnet']);
  assert.equal(ui.header('cloud-claude').getAttribute('aria-expanded'), 'false');
});

test('a remounted native Show N more is tried again, at most 6 times', async () => {
  const ui = await mount({ nativeMore: 'dead' });
  let clicks = ui.more.clicks;
  let last = ui.more;
  for (let i = 0; i < 8; i++) {
    const fresh = el('button');
    fresh.textContent = last.textContent;
    fresh.addEventListener('click', () => clicks++);
    last.parentNode.insertBefore(fresh, last);
    last.parentNode.removeChild(last);
    last = fresh;
    ui.mutate(fresh);
    await ui.run(500);
  }
  assert.equal(clicks, 6);
  assert.notEqual(last.style.display, 'none');
});
