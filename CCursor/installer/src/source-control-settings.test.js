import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { SOURCE_CONTROL_SETTINGS_SCRIPT as SCRIPT } from './source-control-settings.js';

const SOURCE = readFileSync(new URL('./source-control-settings.js', import.meta.url), 'utf8');
const ATTR = 'data-ccas-settings-hidden';
const PANEL = 'data-ccsb-attribution';

test('script parses, has no backticks or HTML sinks, and guards hover', () => {
  assert.doesNotThrow(() => new Function(SCRIPT));
  assert.ok(!SCRIPT.includes('`'));
  assert.equal(SOURCE.split('`').length - 1, 2);
  assert.doesNotMatch(SCRIPT, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.match(SCRIPT, /@media \(hover:hover\)/);
  assert.ok(SCRIPT.includes('noreply@provider'));
});

class FakeNode {
  constructor(doc, tag, text = '') {
    this.doc = doc; this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null;
    this.attrs = {}; this.own = text; this.className = ''; this.value = ''; this.disabled = false; this.hidden = false; this.listeners = {};
  }
  get childNodes() { return [{ nodeType: 3, nodeValue: this.own }, ...this.children]; }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.own = String(v); for (const c of this.children) c.parentElement = null; this.children = []; }
  get nextSibling() { if (!this.parentElement) return null; const i = this.parentElement.children.indexOf(this); return this.parentElement.children[i + 1] || null; }
  get previousElementSibling() { if (!this.parentElement) return null; const i = this.parentElement.children.indexOf(this); return this.parentElement.children[i - 1] || null; }
  appendChild(child) { if (child.parentElement) child.parentElement.removeChild(child); child.parentElement = this; this.children.push(child); return child; }
  insertBefore(child, ref) { if (child.parentElement) child.parentElement.removeChild(child); child.parentElement = this; const i = ref ? this.children.indexOf(ref) : this.children.length; this.children.splice(i < 0 ? this.children.length : i, 0, child); return child; }
  removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) { this.children.splice(i, 1); child.parentElement = null; } return child; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type) { for (const fn of this.listeners[type] || []) fn({ target: this }); }
  click() { if (!this.disabled) this.dispatch('click'); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  contains(other) { for (let n = other; n; n = n.parentElement) if (n === this) return true; return false; }
  matches(sel) {
    return sel.split(',').map(s => s.trim()).some(part => {
      if (part === '*') return true;
      const attr = /^([a-z]+)?\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
      if (attr) {
        if (attr[1] && this.tagName !== attr[1].toUpperCase()) return false;
        if (!Object.prototype.hasOwnProperty.call(this.attrs, attr[2])) return false;
        return attr[3] === undefined || this.attrs[attr[2]] === attr[3];
      }
      const cls = /^\.([\w-]+)$/.exec(part);
      if (cls) return this.className.split(/\s+/).includes(cls[1]);
      return this.tagName === part.toUpperCase();
    });
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (c.matches && c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n; n = n.parentElement) if (n.matches && n.matches(sel)) return n; return null; }
}

function h(doc, tag, ...children) {
  const n = new FakeNode(doc, tag);
  for (const c of children) n.appendChild(typeof c === 'string' ? new FakeNode(doc, 'span', c) : c);
  return n;
}
function controlRow(doc, label, control = 'switch') {
  const ctl = new FakeNode(doc, control === 'button' ? 'button' : 'div', '');
  if (control !== 'button') ctl.setAttribute('role', control);
  if (control === 'switch') {
    ctl.setAttribute('aria-checked', 'true');
    ctl.addEventListener('click', () => ctl.setAttribute('aria-checked', ctl.getAttribute('aria-checked') === 'true' ? 'false' : 'true'));
  }
  return h(doc, 'div', h(doc, 'div', label), ctl);
}
function group(doc, name, rows) {
  return h(doc, 'div', h(doc, 'div', name), h(doc, 'div', ...rows));
}

function mount(title = 'Source Control') {
  const doc = { adoptedStyleSheets: [] };
  doc.createElement = (tag) => new FakeNode(doc, tag);
  doc.createElementNS = (_ns, tag) => new FakeNode(doc, tag);
  doc.body = new FakeNode(doc, 'body');
  const root = doc.body.appendChild(new FakeNode(doc, 'div'));
  root.setAttribute('data-component', 'glass-settings-tab');
  root.appendChild(h(doc, 'h1', title));
  const page = root.appendChild(new FakeNode(doc, 'div'));
  const pull = page.appendChild(group(doc, 'Pull Requests', [
    controlRow(doc, 'Review Provider', 'combobox'),
    controlRow(doc, 'PR Link Destination', 'combobox'),
    h(doc, 'div', h(doc, 'button', 'Manage Origin Settings')),
  ]));
  const review = page.appendChild(group(doc, 'Agent Review', [
    controlRow(doc, 'Start Agent Review on Commit'),
    controlRow(doc, 'Include Submodules in Agent Review'),
    controlRow(doc, 'Include Untracked Files in Agent Review'),
    controlRow(doc, 'Default Approach', 'combobox'),
  ]));
  const attribution = page.appendChild(group(doc, 'Attribution', [
    controlRow(doc, 'Commit Attribution'),
    controlRow(doc, 'PR Attribution'),
  ]));
  const branches = page.appendChild(group(doc, 'Branches', [controlRow(doc, 'Branch Prefix', 'text')]));
  const worktrees = page.appendChild(group(doc, 'Worktree Cleanup', [
    controlRow(doc, 'Max Worktrees', 'text'),
    controlRow(doc, 'Max Total Size (GB)', 'text'),
    controlRow(doc, 'Cursor-Managed Worktrees'),
  ]));
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  let observerCb = null;
  const calls = [];
  const attributionState = { commitText: '', prText: '' };
  const fakeFetch = async (url, init = {}) => {
    const path = url.replace('http://127.0.0.1:39831', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method || 'GET', body });
    if (path === '/ccursor/attribution' && init.method === 'POST') {
      attributionState.commitText = body.commitText;
      attributionState.prText = body.prText;
    }
    return { ok: true, status: 200, json: async () => ({ ...attributionState }) };
  };
  const ctx = {
    document: doc,
    window: {},
    fetch: fakeFetch,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout() {},
    CSSStyleSheet: class { replaceSync(css) { this.css = css; } },
    MutationObserver: class { constructor(cb) { observerCb = cb; } observe() {} },
    NodeFilter: { SHOW_TEXT: 4 },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SCRIPT, ctx);
  const hidden = (node) => node.getAttribute(ATTR) !== null;
  return {
    doc, root, page, pull, review, attribution, branches, worktrees, hidden, calls, attributionData: attributionState,
    run: () => observerCb && observerCb(),
    panel: () => doc.querySelector(`[${PANEL}]`),
  };
}

const tick = () => new Promise(r => setImmediate(r));

test('hides cloud-only Source Control sections and replaces the native Attribution card', () => {
  const p = mount();
  for (const section of [p.pull, p.review, p.attribution]) assert.equal(p.hidden(section), true, section.textContent.slice(0, 30));
  for (const section of [p.branches, p.worktrees]) assert.equal(p.hidden(section), false, section.textContent.slice(0, 30));
  const panel = p.panel();
  assert.ok(panel);
  assert.equal(panel.previousElementSibling, p.attribution);
  assert.equal(panel.querySelector('.ccsb-head').textContent, 'Attribution');
  assert.equal(panel.querySelectorAll('.ccsb-item').length, 2);
  assert.equal(p.root.querySelectorAll(`[${PANEL}]`).length, 1);
});

test('unified card shows switches and fields, preview updates, and Save persists custom text', async () => {
  const p = mount();
  await tick();
  const panel = p.panel();
  assert.equal(p.calls[0].path, '/ccursor/attribution');
  const cs = panel.querySelector('[data-ccsb-switch="commit"]');
  const ps = panel.querySelector('[data-ccsb-switch="pr"]');
  assert.equal(cs.getAttribute('aria-checked'), 'true');
  assert.equal(ps.getAttribute('aria-checked'), 'true');
  const cf = panel.querySelector('[data-ccsb-field="commit"]');
  assert.equal(cf.hidden, false);
  const ci = panel.querySelector('[data-ccsb-input="commit"]');
  const pi = panel.querySelector('[data-ccsb-input="pr"]');
  const btn = panel.querySelector('.ccsb-btn');
  assert.equal(btn.disabled, true);

  ci.value = 'Claude Opus 5 <noreply@anthropic.com>';
  ci.dispatch('input');
  assert.equal(panel.querySelector('[data-ccsb-preview="commit"]').textContent, 'Appends: Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>');
  assert.equal(btn.disabled, false);
  assert.equal(panel.querySelector('.ccsb-status').textContent, 'Unsaved changes');
  pi.value = 'Generated by Acme';
  pi.dispatch('input');
  assert.equal(panel.querySelector('[data-ccsb-preview="pr"]').textContent, 'Adds: Generated by Acme');
  btn.dispatch('click');
  await tick();
  assert.deepEqual(p.calls.filter(c => c.method === 'POST')[0].body, { commitText: 'Claude Opus 5 <noreply@anthropic.com>', prText: 'Generated by Acme' });
  assert.equal(p.attributionData.commitText, 'Claude Opus 5 <noreply@anthropic.com>');
  assert.equal(panel.querySelector('.ccsb-status').textContent, 'Saved.');
  assert.equal(btn.disabled, true);
});

test('custom switch clicks the hidden native switch and hides its field when off', async () => {
  const p = mount();
  await tick();
  const panel = p.panel();
  const nativeCommit = p.attribution.querySelector('[role="switch"]');
  const cs = panel.querySelector('[data-ccsb-switch="commit"]');
  cs.dispatch('click');
  assert.equal(nativeCommit.getAttribute('aria-checked'), 'false');
  assert.equal(cs.getAttribute('aria-checked'), 'false');
  assert.equal(panel.querySelector('[data-ccsb-field="commit"]').hidden, true);
  assert.equal(panel.querySelector('[data-ccsb-field="pr"]').hidden, false);
});

test('re-hides after React re-creates sections and leaves other tabs alone', () => {
  const p = mount();
  const native = p.page.appendChild(group(p.doc, 'Pull Requests', [controlRow(p.doc, 'Review Provider', 'combobox'), controlRow(p.doc, 'PR Link Destination', 'combobox')]));
  p.run();
  assert.equal(p.hidden(native), true);
  assert.equal(p.hidden(p.branches), false);
  const other = mount('Models');
  assert.equal(other.doc.querySelectorAll(`[${ATTR}]`).length, 0);
  assert.equal(other.panel(), null);
});

test('leaving the Source Control tab clears hidden marks and removes the card', async () => {
  const p = mount();
  await tick();
  assert.ok(p.pull.getAttribute(ATTR) !== null);
  const h1 = p.root.querySelector('h1');
  h1.own = 'Models';
  p.run();
  assert.equal(p.doc.querySelectorAll(`[${ATTR}]`).length, 0);
  assert.equal(p.panel(), null);
});
