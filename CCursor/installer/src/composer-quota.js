// Shared by the injected script and the tests. Must stay free of backticks and "${".
const HELPERS_SOURCE = String.raw`
  const SHORT_NAMES = { "claude-agent": "Claude", "chatgpt": "ChatGPT", "ollama-cloud": "Ollama Cloud" };
  const WINDOW_LABELS = { weekly_fable: "Fable", five_hour: "Session", seven_day: "Weekly", monthly: "Monthly" };

  function normalize(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function windowLabel(type, w) {
    if (type === "claude-agent" && w.key === "seven_day") return "All models";
    return WINDOW_LABELS[w.key] || w.label || w.key;
  }

  function usedPercent(percentRemaining) {
    return Math.max(0, Math.min(100, Math.round(100 - percentRemaining)));
  }

  // True when name appears in text as a whole model name: "gpt-5" is not inside "gpt-5.1" or "gpt-5-mini".
  function containsName(text, name) {
    for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
      const before = text.slice(0, at);
      const after = text.slice(at + name.length);
      if (!/[a-z0-9._:\/-]$/.test(before) && !/^(?:[a-z0-9_\/-]|\.[a-z0-9])/.test(after)) return true;
    }
    return false;
  }

  // Longest name wins, then a display name beats an id. A tie between different providers returns null.
  function matchProvider(texts, providers) {
    const haystacks = texts.map(normalize);
    let best = null;
    for (const provider of providers) {
      const owner = SHORT_NAMES[provider.type] ? provider.type : provider.id;
      for (const model of provider.models || []) {
        for (const field of ["displayName", "apiModel", "id"]) {
          const name = normalize(model[field]);
          if (!name || !haystacks.some((text) => containsName(text, name))) continue;
          const score = name.length * 2 + (field === "displayName" ? 1 : 0);
          if (!best || score > best.score) best = { score, owner, provider, tied: false };
          else if (score === best.score && owner !== best.owner) best.tied = true;
        }
      }
    }
    return best && !best.tied ? best.provider : null;
  }

  function quotaText(provider, quota, fetchFailed) {
    const short = SHORT_NAMES[provider.type];
    if (!short) return (provider.name || provider.id) + " · custom provider";
    if (!quota) return fetchFailed ? short + " · quota unavailable" : "";
    const entry = quota.providers[provider.type];
    if (entry && entry.connected === false) return short + " · not connected";
    const windows = ((entry && entry.windows) || []).filter((w) => Number.isFinite(w.percentRemaining));
    const error = entry && entry.error;
    if (!windows.length || (error && !entry.stale)) {
      const detail = String((error && error.message) || (typeof error === "string" ? error : "")).replace(/\s+/g, " ").trim();
      const shown = detail.length > 60 ? detail.slice(0, 59) + "…" : detail;
      return short + " · quota unavailable" + (shown ? " (" + shown + ")" : "");
    }
    const parts = windows.map((w) => windowLabel(provider.type, w) + ": " + usedPercent(w.percentRemaining) + "% used");
    if (entry.stale || fetchFailed) parts.push("stale");
    return [short, ...parts].join(" · ");
  }
`;

const SCRIPT_TEMPLATE = String.raw`(() => {
  if (globalThis.__ccursorComposerQuota) return;
  __HELPERS__
  const ORIGIN = "http://127.0.0.1:39831";
  const HOST_SELECTOR = '[data-composer-react-lifecycle-host="usage-status-bar"]';
  const TRIGGER_SELECTOR = ".vscode-model-picker__trigger";
  const MARK = "data-ccursor-composer-quota";
  const POLL_MS = 60000;
  const RETRY_MIN_MS = 1500;
  const RETRY_MAX_MS = 15000;

  const records = new Map();
  let disposed = false;
  let applyTimer = null;

  function createFeed(path, isValid, minGap) {
    const feed = { data: null, failed: false, version: 0 };
    let timer = null;
    let loading = false;
    let lastTry = -Infinity;
    let retry = RETRY_MIN_MS;

    async function load() {
      if (loading || disposed) return;
      loading = true;
      clearTimeout(timer);
      lastTry = Date.now();
      let wait = POLL_MS;
      try {
        const response = await fetch(ORIGIN + path, { cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        if (!isValid(data)) throw new Error("unexpected response");
        feed.data = data;
        feed.failed = false;
        retry = RETRY_MIN_MS;
      } catch {
        feed.failed = true;
        wait = retry;
        retry = Math.min(retry * 2, RETRY_MAX_MS);
      }
      loading = false;
      if (disposed) return;
      feed.version++;
      timer = setTimeout(load, wait);
      schedule();
    }

    feed.load = load;
    feed.loadIfOld = () => {
      if (Date.now() - lastTry >= (feed.failed ? RETRY_MIN_MS : minGap)) load();
    };
    feed.stop = () => clearTimeout(timer);
    return feed;
  }

  const state = createFeed("/ccursor/state", (d) => Array.isArray(d?.providers), 5000);
  const quota = createFeed("/ccursor/quota", (d) => Boolean(d?.providers) && typeof d.providers === "object", POLL_MS);

  function textNodes(node, out = []) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out.push(child);
      else textNodes(child, out);
    }
    return out;
  }

  function usageMarks(el) {
    return (el.textContent.match(/%\s*used|models\s*:/gi) || []).length;
  }

  // Deepest element that still holds the whole usage text, even when it is split over several children.
  function findUsageElement(host) {
    if (!/%\s*used/i.test(host.textContent)) return null;
    const total = usageMarks(host);
    let el = host;
    for (;;) {
      const next = [...el.children].find((child) => usageMarks(child) === total);
      if (!next) return el;
      el = next;
    }
  }

  function findTrigger(host) {
    for (let el = host.parentElement; el && el !== document.body; el = el.parentElement) {
      const triggers = [...el.querySelectorAll(TRIGGER_SELECTOR)];
      if (!triggers.length) continue;
      // An ancestor shared with another composer cannot tell whose picker this is.
      if (el.querySelectorAll(HOST_SELECTOR).length > 1) return null;
      const visible = triggers.filter((t) => t.getClientRects().length);
      return (visible.length ? visible : triggers).at(-1);
    }
    return null;
  }

  // Edits the existing text nodes: replacing them would break React when it later updates or removes them.
  function write(record, text) {
    textNodes(record.target).forEach((node, index) => {
      const wanted = index === 0 ? text : "";
      if (node.nodeValue === wanted) return;
      const saved = record.nodes.get(node);
      if (!saved || node.nodeValue !== saved.written) record.nodes.set(node, { original: node.nodeValue, written: wanted });
      else saved.written = wanted;
      node.nodeValue = wanted;
    });
  }

  function restore(record) {
    for (const [node, saved] of record.nodes) {
      if (node.nodeValue === saved.written) node.nodeValue = saved.original;
    }
    record.nodes.clear();
    record.target?.removeAttribute(MARK);
    record.target = null;
  }

  function locateTarget(host, record) {
    const current = record.target;
    if (current && host.contains(current) && textNodes(current).length && usageMarks(host) === usageMarks(current)) return;
    restore(record);
    record.target = findUsageElement(host);
    record.target?.setAttribute(MARK, "");
  }

  function updateHost(host) {
    let record = records.get(host);
    if (!record) records.set(host, (record = { target: null, nodes: new Map(), model: null, key: null, text: "" }));

    const trigger = findTrigger(host);
    // Joined with spaces first, because textContent glues badges to the name ("Opus 5High").
    const texts = trigger ? [textNodes(trigger).map((n) => n.nodeValue).join(" "), trigger.textContent] : [];
    const model = normalize(texts[0]);
    if (model !== record.model) {
      record.model = model;
      state.loadIfOld();
      quota.loadIfOld();
    }

    const key = [model, state.version, quota.version].join("|");
    if (key !== record.key) {
      const provider = state.data && matchProvider(texts, state.data.providers);
      record.key = key;
      record.text = provider ? quotaText(provider, quota.data, quota.failed) : "";
    }

    locateTarget(host, record);
    if (record.target) write(record, record.text);
  }

  function apply() {
    applyTimer = null;
    for (const host of records.keys()) if (!host.isConnected) records.delete(host);
    document.querySelectorAll(HOST_SELECTOR).forEach(updateHost);
  }

  // The first mutation starts the timer and later ones do not reset it, so streaming chat cannot starve it.
  function schedule() {
    if (!disposed && applyTimer === null) applyTimer = setTimeout(apply, 40);
  }

  function onFocus() {
    state.loadIfOld();
    quota.loadIfOld();
    schedule();
  }

  function onPageHide(event) {
    if (!event.persisted) dispose();
  }

  function dispose() {
    disposed = true;
    observer.disconnect();
    clearTimeout(applyTimer);
    clearInterval(refreshTimer);
    state.stop();
    quota.stop();
    removeEventListener("focus", onFocus);
    removeEventListener("pagehide", onPageHide);
    records.forEach(restore);
    records.clear();
    delete globalThis.__ccursorComposerQuota;
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const refreshTimer = setInterval(schedule, 5000);
  addEventListener("focus", onFocus);
  addEventListener("pagehide", onPageHide);
  globalThis.__ccursorComposerQuota = { refresh: onFocus, dispose };

  state.load();
  quota.load();
  schedule();
})();
`;

export const COMPOSER_QUOTA_SCRIPT = SCRIPT_TEMPLATE.replace("__HELPERS__", () => HELPERS_SOURCE);

export const COMPOSER_QUOTA_HELPERS = new Function(
  HELPERS_SOURCE + "\nreturn { normalize, windowLabel, usedPercent, matchProvider, quotaText };",
)();
