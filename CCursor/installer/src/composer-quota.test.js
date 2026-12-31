import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";

import { COMPOSER_QUOTA_HELPERS as H, COMPOSER_QUOTA_SCRIPT } from "./composer-quota.js";

const MOCK = "SpaceX Models: 30% used · Other Models: 20% used";
const HOST = "data-composer-react-lifecycle-host";
const MARK = "data-ccursor-composer-quota";

const STATE = {
  providers: [
    { id: "c", name: "My Claude", type: "claude-agent", models: [{ id: "opus", apiModel: "claude-opus-5", displayName: "Opus 5" }] },
    { id: "g", name: "My GPT", type: "chatgpt", models: [{ id: "gpt-5", apiModel: "gpt-5", displayName: "GPT-5" }] },
    { id: "o", name: "My Ollama", type: "ollama-cloud", models: [{ id: "ds", apiModel: "deepseek-v4.1-flash", displayName: "deepseek-v4.1-flash:1214" }] },
    { id: "x", name: "Acme", type: "openai-chat", models: [{ id: "m", apiModel: "acme-large", displayName: "GPT-5 Acme" }] },
  ],
};
const QUOTA = {
  updatedAt: 1,
  providers: {
    "claude-agent": {
      connected: true,
      windows: [
        { key: "seven_day", label: "x", percentRemaining: 87 },
        { key: "weekly_fable", label: "x", percentRemaining: 100 },
      ],
    },
    chatgpt: { connected: false, windows: [] },
    "ollama-cloud": {
      connected: true,
      windows: [
        { key: "five_hour", percentRemaining: 98 },
        { key: "seven_day", percentRemaining: 84 },
      ],
    },
  },
};

class FakeText {
  nodeType = 3;
  parentElement = null;
  constructor(value) {
    this.nodeValue = value;
  }
  get textContent() {
    return this.nodeValue;
  }
}

class FakeElement {
  nodeType = 1;
  parentElement = null;
  visible = true;
  constructor(attrs = {}, ...children) {
    this.attrs = { ...attrs };
    this.childNodes = [];
    this.append(...children);
  }
  append(...children) {
    for (const child of children) {
      const node = typeof child === "string" ? new FakeText(child) : child;
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }
  remove() {
    this.parentElement.childNodes = this.parentElement.childNodes.filter((n) => n !== this);
    this.parentElement = null;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  get isConnected() {
    return this.attrs.root === true || Boolean(this.parentElement?.isConnected);
  }
  contains(other) {
    for (let n = other; n; n = n.parentElement) if (n === this) return true;
    return false;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  getClientRects() {
    return this.visible ? [{}] : [];
  }
  querySelectorAll(selector) {
    const attr = /^\[([\w-]+)="([\w-]+)"\]$/.exec(selector);
    const cls = /^\.([\w-]+)$/.exec(selector);
    assert.ok(attr || cls, "unsupported selector " + selector);
    const hit = (el) => (attr ? el.attrs[attr[1]] === attr[2] : (el.attrs.class || "").split(" ").includes(cls[1]));
    return this.children.flatMap((el) => [...(hit(el) ? [el] : []), ...el.querySelectorAll(selector)]);
  }
}

const el = (attrs, ...children) => new FakeElement(attrs, ...children);
const trigger = (...children) => el({ class: "foo vscode-model-picker__trigger" }, ...children);

function composer(model, ...usage) {
  const line = el({}, ...(usage.length ? usage : [MOCK]));
  const host = el({ [HOST]: "usage-status-bar" }, el({ role: "button" }, line));
  const pick = model === null ? null : trigger(model);
  const root = el({}, el({}, ...(pick ? [pick] : [])), host);
  return { root, host, line, pick };
}

async function boot(composers, { state = STATE, quota = QUOTA, online = true } = {}) {
  const body = el({}, ...composers.map((c) => c.root ?? c));
  const documentElement = el({ root: true }, body);
  const env = { state, quota, online, calls: [], now: 1e6, body, listeners: {}, observers: [] };
  let timers = [];
  let nextId = 1;
  const addTimer = (every) => (fn, ms = 0) => {
    timers.push({ id: nextId, fn, at: env.now + ms, every: every ? ms : 0 });
    return nextId++;
  };
  const clear = (id) => {
    timers = timers.filter((t) => t.id !== id);
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const sandbox = {
    document: { documentElement, body, querySelectorAll: (s) => documentElement.querySelectorAll(s) },
    Date: { now: () => env.now },
    AbortSignal: { timeout: () => undefined },
    setTimeout: addTimer(false),
    setInterval: addTimer(true),
    clearTimeout: clear,
    clearInterval: clear,
    addEventListener: (type, fn) => (env.listeners[type] ??= new Set()).add(fn),
    removeEventListener: (type, fn) => env.listeners[type]?.delete(fn),
    MutationObserver: class {
      constructor(fn) {
        this.fn = fn;
      }
      observe() {
        env.observers.push(this);
      }
      disconnect() {
        env.observers = env.observers.filter((o) => o !== this);
      }
    },
    fetch: async (url) => {
      env.calls.push({ url, at: env.now });
      if (!env.online) throw new Error("ECONNREFUSED");
      return { ok: true, json: async () => structuredClone(url.endsWith("/state") ? env.state : env.quota) };
    },
  };
  env.sandbox = vm.createContext(sandbox);
  env.advance = async (ms) => {
    const end = env.now + ms;
    await settle();
    for (;;) {
      const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      env.now = due.at;
      if (due.every) due.at += due.every;
      else clear(due.id);
      due.fn();
      await settle();
    }
    env.now = end;
  };
  env.mutate = async () => {
    env.observers.forEach((o) => o.fn([]));
    await env.advance(50);
  };
  env.emit = (type, event = {}) => [...(env.listeners[type] ?? [])].forEach((fn) => fn(event));
  env.count = (path) => env.calls.filter((c) => c.url.endsWith(path)).length;
  env.timerCount = () => timers.length;
  env.run = () => vm.runInContext(COMPOSER_QUOTA_SCRIPT, env.sandbox);
  env.run();
  await env.advance(100);
  return env;
}

test("script is valid, Trusted Types safe and has the agreed selectors and endpoints", () => {
  assert.doesNotThrow(() => new Function(COMPOSER_QUOTA_SCRIPT));
  assert.doesNotMatch(COMPOSER_QUOTA_SCRIPT, /`|innerHTML|outerHTML|insertAdjacentHTML|document\.write|SpaceX/);
  for (const needle of [
    "http://127.0.0.1:39831",
    "/ccursor/state",
    "/ccursor/quota",
    '[data-composer-react-lifecycle-host="usage-status-bar"]',
    ".vscode-model-picker__trigger",
    "globalThis.__ccursorComposerQuota",
  ]) {
    assert.ok(COMPOSER_QUOTA_SCRIPT.includes(needle), needle);
  }
});

test("window labels", () => {
  assert.equal(H.windowLabel("claude-agent", { key: "weekly_fable" }), "Fable");
  assert.equal(H.windowLabel("claude-agent", { key: "seven_day" }), "All models");
  assert.equal(H.windowLabel("chatgpt", { key: "seven_day" }), "Weekly");
  assert.equal(H.windowLabel("chatgpt", { key: "five_hour" }), "Session");
  assert.equal(H.windowLabel("chatgpt", { key: "monthly" }), "Monthly");
  assert.equal(H.windowLabel("chatgpt", { key: "k", label: "Daily" }), "Daily");
  assert.equal(H.windowLabel("chatgpt", { key: "k" }), "k");
});

test("used percent is rounded and clamped", () => {
  assert.deepEqual([87, 99.6, 120, -5].map(H.usedPercent), [13, 0, 0, 100]);
});

test("quota text states", () => {
  const claude = STATE.providers[0];
  const text = (entry, failed) => H.quotaText(claude, { providers: { "claude-agent": entry } }, failed);
  const windows = QUOTA.providers["claude-agent"].windows;
  assert.equal(text({ connected: true, windows }), "Claude · All models: 13% used · Fable: 0% used");
  assert.equal(text({ connected: true, windows: [] }), "Claude · quota unavailable");
  assert.equal(text({ connected: true, windows: [], error: "HTTP 500" }), "Claude · quota unavailable (HTTP 500)");
  assert.equal(text({ connected: true, windows, error: "HTTP 500" }), "Claude · quota unavailable (HTTP 500)");
  assert.equal(text({ connected: true, windows, error: "HTTP 500", stale: true }), "Claude · All models: 13% used · Fable: 0% used · stale");
  assert.equal(text({ connected: true, windows }, true), "Claude · All models: 13% used · Fable: 0% used · stale");
  assert.equal(text({ connected: false }), "Claude · not connected");
  assert.equal(text(undefined), "Claude · quota unavailable");
  assert.equal(text({ connected: true, windows: [{ key: "monthly", percentRemaining: null }] }), "Claude · quota unavailable");
  assert.equal(H.quotaText(claude, null, false), "");
  assert.equal(H.quotaText(claude, null, true), "Claude · quota unavailable");
  assert.equal(H.quotaText(STATE.providers[3], null, false), "Acme · custom provider");
});

test("model matching", () => {
  const id = (...texts) => H.matchProvider(texts, STATE.providers)?.id ?? null;
  assert.equal(id("  OPUS\u00a05  High "), "c");
  assert.equal(id("deepseek-v4.1-flash:1214"), "o");
  assert.equal(id("deepseek-v4.1-flash:999"), "o");
  assert.equal(id("GPT-5 Acme Fast"), "x", "longest name wins");
  assert.equal(id("GPT-5 High"), "g");
  assert.equal(id("GPT-5.1"), null, "a different version is not a match");
  assert.equal(id("vendor/gpt-5"), null);
  assert.equal(id(""), null);
});

test("a name shared by different providers is not guessed, but a display name beats an id", () => {
  const p = (id, type, model) => ({ id, name: id, type, models: [model] });
  const same = [p("a", "chatgpt", { displayName: "m1" }), p("b", "openai-chat", { displayName: "m1" })];
  assert.equal(H.matchProvider(["m1"], same), null);
  const mixed = [p("a", "chatgpt", { id: "m1", displayName: "Other" }), p("b", "openai-chat", { displayName: "m1" })];
  assert.equal(H.matchProvider(["m1"], mixed).id, "b");
});

test("each composer shows its own provider and keeps its clickable wrapper", async () => {
  const a = composer("Opus 5");
  const b = composer("deepseek-v4.1-flash:1214");
  const c = composer("GPT-5");
  const d = composer("GPT-5 Acme");
  const node = a.line.childNodes[0];
  await boot([a, b, c, d]);
  assert.equal(a.host.textContent, "Claude · All models: 13% used · Fable: 0% used");
  assert.equal(b.host.textContent, "Ollama Cloud · Session: 2% used · Weekly: 16% used");
  assert.equal(c.host.textContent, "ChatGPT · not connected");
  assert.equal(d.host.textContent, "Acme · custom provider");
  assert.equal(a.line.childNodes[0], node, "React's own text node is kept");
  assert.ok(MARK in a.line.attrs);
});

test("unknown model, missing picker and offline server all hide the mock line", async () => {
  const unknown = composer("mystery");
  const missing = composer(null);
  const env = await boot([unknown, missing, composer("Opus 5")]);
  assert.equal(unknown.host.textContent, "");
  assert.equal(missing.host.textContent, "", "does not borrow another composer's picker");
  env.emit("pagehide");

  const offline = composer("Opus 5");
  await boot([offline], { online: false });
  assert.equal(offline.host.textContent, "");
});

test("a mock line split over several elements leaves nothing behind", async () => {
  const pair = (name, pct) => el({}, el({}, name + ": "), el({}, pct, "% used"));
  const two = composer("Opus 5", pair("SpaceX Models", "30"), " · ", pair("Other Models", "20"));
  const one = composer("Opus 5", pair("SpaceX Models", "30"));
  await boot([two, one]);
  assert.equal(two.host.textContent, "Claude · All models: 13% used · Fable: 0% used");
  assert.equal(one.host.textContent, "Claude · All models: 13% used · Fable: 0% used");
});

test("badges glued to the model name and hidden pickers are handled", async () => {
  const c = composer("Opus 5");
  c.pick.append(el({}, "High"));
  const hidden = trigger("GPT-5");
  hidden.visible = false;
  c.root.children[0].append(hidden);
  await boot([c]);
  assert.match(c.host.textContent, /^Claude · /);
});

test("reapplies after a React overwrite and follows a model change", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  c.line.childNodes[0].nodeValue = MOCK;
  await env.mutate();
  assert.match(c.host.textContent, /^Claude · /);

  c.pick.childNodes[0].nodeValue = "GPT-5 Acme";
  await env.mutate();
  assert.equal(c.host.textContent, "Acme · custom provider");

  c.line.remove();
  const fresh = el({}, MOCK);
  c.host.children[0].append(fresh);
  await env.mutate();
  assert.equal(c.host.textContent, "Acme · custom provider");
});

test("does not write again when nothing changed", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  const node = c.line.childNodes[0];
  let value = node.nodeValue;
  let writes = 0;
  Object.defineProperty(node, "nodeValue", { get: () => value, set: (v) => { writes++; value = v; } });
  await env.mutate();
  await env.mutate();
  assert.equal(writes, 0);
});

test("constant mutations do not starve the update", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  c.line.childNodes[0].nodeValue = MOCK;
  for (let i = 0; i < 5; i++) {
    env.observers.forEach((o) => o.fn([]));
    await env.advance(20);
  }
  assert.match(c.host.textContent, /^Claude · /);
});

test("polls every 60s, and focus or model changes never fetch quota sooner", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  assert.deepEqual([env.count("/state"), env.count("/quota")], [1, 1]);
  await env.advance(10000);
  env.emit("focus");
  await env.advance(100);
  assert.deepEqual([env.count("/state"), env.count("/quota")], [2, 1]);
  await env.advance(180000);
  const at = env.calls.filter((x) => x.url.endsWith("/quota")).map((x) => x.at);
  assert.ok(at.length >= 3);
  at.slice(1).forEach((t, i) => assert.ok(t - at[i] >= 60000));
});

test("new quota data updates the line", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  env.quota = structuredClone(QUOTA);
  env.quota.providers["claude-agent"].windows[0].percentRemaining = 50;
  await env.advance(61000);
  assert.equal(c.host.textContent, "Claude · All models: 50% used · Fable: 0% used");
});

test("retries with backoff from 1.5s to 15s, then recovers", async () => {
  const c = composer("Opus 5");
  const env = await boot([c], { online: false });
  await env.advance(60000);
  const at = env.calls.filter((x) => x.url.endsWith("/state")).map((x) => x.at);
  assert.deepEqual(at.slice(1, 7).map((t, i) => t - at[i]), [1500, 3000, 6000, 12000, 15000, 15000]);
  env.online = true;
  await env.advance(16000);
  assert.match(c.host.textContent, /^Claude · All models/);
});

test("runs once, and page unload restores the text and stops everything", async () => {
  const c = composer("Opus 5");
  const env = await boot([c]);
  env.run();
  await env.advance(100);
  assert.equal(env.observers.length, 1);
  env.emit("pagehide", { persisted: false });
  assert.equal(c.host.textContent, MOCK);
  assert.ok(!(MARK in c.line.attrs));
  assert.equal(env.observers.length, 0);
  assert.equal(env.timerCount(), 0);
  assert.equal(vm.runInContext("globalThis.__ccursorComposerQuota", env.sandbox), undefined);
});
