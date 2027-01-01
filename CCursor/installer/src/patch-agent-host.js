/**
 * Cursor Agent Host patch (3.13+).
 *
 * Agent Host runs in a dedicated Extension Host role, so the legacy
 * cursor-always-local process router cannot affect its independent transport.
 * This patch installs the shared HTTP/1.1 router in dist/main.js, waits for the
 * local server, and disables the Agent WebSocket selector. Cursor's existing
 * `cursor.general.disableHttp2` policy remains untouched.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import * as acorn from 'acorn';
import { createBackup } from './backup.js';
import { updateChecksums } from './checksum.js';
import { hasActivateWait, injectActivateWait } from './patch-always-local.js';
import { buildNodeHttp11RouterPayload, isNodeHttp11RouterPatched, stripLegacyRouterPayload } from './node-http11-router.js';
import { assertTurnRouteShape, guardTurnRoute, isTurnRouteGuarded, mayContainTurnRoute } from './agent-turn-route-guard.js';
import {
  AGENT_WS_GATE_MARKER,
  AGENT_WS_ORIGINS_MARKER,
  disableAgentWebSocket,
  hasAgentWebSocketStack,
  isAgentWebSocketDisabled,
} from './agent-websocket-guard.js';

export { disableAgentWebSocket, hasAgentWebSocketStack, isAgentWebSocketDisabled };
const TAG = 'agent-host';
export const AGENT_HOST_ROUTER_MARKER = '__byokAgentHostUrlRewrite';
export const AGENT_HOST_DAEMON_ROUTER_MARKER = '__byokAgentHostDaemonUrlRewrite';
// Backward-compatible export names; new injections use topology-neutral markers.
export const AGENT_HOST_WS_GATE_MARKER = AGENT_WS_GATE_MARKER;
export const AGENT_HOST_WS_ORIGINS_MARKER = AGENT_WS_ORIGINS_MARKER;
// v2 marker: v1 markers checked only RunSSE. Route B also needs HTTP/1.1 when RunInferenceSSE is
// routed local (the managed-local inference stream downgrades to RunInferenceSSE + BidiAppend).
export const HTTP11_COMPAT_MARKER = '__byokHttp11Compat2';
// Force HTTP/1.1 when BYOK has routed EITHER the agent turn stream (RunSSE, Route A) OR the
// managed-local inference stream (RunInferenceSSE, Route B) to the local server.
const HTTP11_ROUTED_CHECK = 'globalThis.__byokRpcRouted&&(globalThis.__byokRpcRouted("/agent.v1.AgentService/RunSSE")||globalThis.__byokRpcRouted("/aiserver.v1.InferenceService/RunInferenceSSE"))';

/** Strip any previously-injected v1 guard statement (RunSSE-only) so it can be re-applied as v2. */
function stripOldHttp11Guard(source) {
  const oldGuard = /\/\*__byokHttp11Compat\*\/if\(globalThis\.__byokRpcRouted&&globalThis\.__byokRpcRouted\("\/agent\.v1\.AgentService\/RunSSE"\)\)return(?: ok\("http1\.1"\)| "http1\.1"|"http1\.1");/g;
  return source.replace(oldGuard, '');
}

function hasEntryHttp11CompatTarget(source) {
  return /function [A-Za-z_$][\w$]*\(\)\{const [A-Za-z_$][\w$]*=o\.workspace\.getConfiguration\(\);return!0===[A-Za-z_$][\w$]*\.get\("cursor\.general\.disableHttp2"\)/.test(stripOldHttp11Guard(source));
}

function hasEntryHttp11Compat(source) {
  return source.includes(`/*${HTTP11_COMPAT_MARKER}*/`);
}

export function forceEntryHttp11Compat(source) {
  if (hasEntryHttp11Compat(source)) {
    return { source, changed: false, patched: true, required: true, anchor: 'already-patched' };
  }
  if (!hasEntryHttp11CompatTarget(source)) {
    return { source, changed: false, patched: false, required: false, anchor: null };
  }
  const cleaned = stripOldHttp11Guard(source);
  const re = /(function [A-Za-z_$][\w$]*\(\)\{const [A-Za-z_$][\w$]*=o\.workspace\.getConfiguration\(\);)(return!0===)/;
  const patched = cleaned.replace(re, (_m, head, tail) =>
    `${head}/*${HTTP11_COMPAT_MARKER}*/if(${HTTP11_ROUTED_CHECK})return"http1.1";${tail}`);
  return { source: patched, changed: patched !== source, patched: patched !== source, required: true, anchor: 'entry-gi' };
}

function hasDaemonHttp11CompatTarget(source) {
  return /function parseHttpCompatibility\(value\)\{/.test(source)
    && /function parseHttpCompatibility2\(mode2\)\{/.test(source);
}

function daemonHttp11CompatCount(source) {
  return source.split(`/*${HTTP11_COMPAT_MARKER}*/`).length - 1;
}

function hasDaemonHttp11Compat(source) {
  return daemonHttp11CompatCount(source) >= 2;
}

export function forceDaemonHttp11Compat(source) {
  if (hasDaemonHttp11Compat(source)) {
    return { source, changed: false, patched: true, required: true, anchor: 'already-patched' };
  }
  if (!hasDaemonHttp11CompatTarget(source)) {
    return { source, changed: false, patched: false, required: false, anchor: null };
  }
  const cleaned = stripOldHttp11Guard(source);
  const guard = `/*${HTTP11_COMPAT_MARKER}*/if(${HTTP11_ROUTED_CHECK})`;
  let patched = cleaned.replace(
    /(function parseHttpCompatibility\(value\)\{[\s\S]*?;)(return mode2\})/,
    (_m, head, tail) => `${head}${guard}return"http1.1";${tail}`,
  );
  patched = patched.replace(
    /function parseHttpCompatibility2\(mode2\)\{/,
    match => `${match}${guard}return ok("http1.1");`,
  );
  const complete = daemonHttp11CompatCount(patched) >= 2;
  return { source: patched, changed: patched !== source, patched: complete, required: true, anchor: 'daemon-parse' };
}

const ENTRY_FINGERPRINTS = [
  'cursorAgentHostEnabled',
  'registerAgentHostProvider',
  'Activating agent host extension',
];
const NETWORK_FINGERPRINTS = [
  'agent.v1.AgentService',
  'RunSSE',
  'BidiAppend',
  'AiConnectTransportHandler',
  'HTTP/1.1 transport created with network settings',
];
const DAEMON_NETWORK_FINGERPRINTS = [
  'agent.v1.AgentService',
  'RunSSE',
  'BidiAppend',
  'HTTP/1.1 transport created with network settings',
];

function parseBundle(source, label) {
  try {
    return acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
  }
  catch (error) {
    throw new Error(`${label} JavaScript parse failed: ${error.message}`);
  }
}

function prependAfterShebang(source, prefix) {
  if (source.startsWith('#!')) {
    const nl = source.indexOf('\n');
    if (nl !== -1) return source.slice(0, nl + 1) + prefix + source.slice(nl + 1);
  }
  return prefix + source;
}

function agentHostDist(paths) {
  return paths.agentHostDist || dirname(paths.agentHostMain);
}

function agentHostDaemonBin(paths) {
  return paths.agentHostDaemonBin || join(agentHostDist(paths), 'agent-host-daemon', 'dist', 'bin', 'daemon.cjs');
}

export function hasAgentHostDaemon(paths) {
  if (!hasAgentHost(paths)) return false;
  const bin = agentHostDaemonBin(paths);
  return Boolean(bin && existsSync(bin));
}

export function hasAgentHost(paths) {
  return Boolean(paths.agentHostMain && existsSync(paths.agentHostMain));
}

function hasValidPackage(paths) {
  const packagePath = paths.agentHostPackageJson || join(dirname(agentHostDist(paths)), 'package.json');
  if (!existsSync(packagePath)) return false;
  try {
    const pkg = JSON.parse(readFileSync(packagePath, 'utf-8'));
    return pkg.name === 'cursor-agent-host' && pkg.publisher === 'anysphere' && pkg.main === './dist/main.js';
  }
  catch {
    return false;
  }
}

export function isAgentHostEntry(source) {
  return ENTRY_FINGERPRINTS.every(fingerprint => source.includes(fingerprint));
}

export function isAgentHostNetworkSource(source) {
  return NETWORK_FINGERPRINTS.every(fingerprint => source.includes(fingerprint));
}

export function isAgentHostDaemonNetworkSource(source) {
  return DAEMON_NETWORK_FINGERPRINTS.every(fingerprint => source.includes(fingerprint));
}

function listDistJavaScript(paths) {
  const dist = agentHostDist(paths);
  if (!existsSync(dist)) return [];
  return readdirSync(dist, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.js') && !entry.name.endsWith('.unminify.js'))
    .map(entry => join(dist, entry.name));
}

export function findAgentHostNetworkTargets(paths) {
  const targets = [];
  for (const file of listDistJavaScript(paths)) {
    const source = readFileSync(file, 'utf-8');
    if (isAgentHostNetworkSource(source)) targets.push(file);
  }
  return targets;
}

function buildAgentHostRouter() {
  return buildNodeHttp11RouterPayload({
    guardMarker: AGENT_HOST_ROUTER_MARKER,
    processLabel: 'agent-host',
    // Agents Window 的 ConnectRPC 可能走 globalThis.fetch (undici)，仅包装 node:http 会漏到官方后端
    interceptFetch: true,
  });
}

function buildAgentHostDaemonRouter() {
  return buildNodeHttp11RouterPayload({
    guardMarker: AGENT_HOST_DAEMON_ROUTER_MARKER,
    processLabel: 'agent-host-daemon',
    // daemon 为所有窗口共用, 不带窗口号 (见 buildNodeHttp11RouterPayload)
    sharedProcess: true,
    // Agent Host daemon 的 turn runner / AgentConnectClient 在 Node 24 下走 undici fetch；
    // 不拦截 fetch 会让 Agents Window 的 RunSSE 打到官方 API（Unknown model ID）。
    interceptFetch: true,
  });
}

function prepareAgentHostPatch(paths, log) {
  if (!hasValidPackage(paths)) throw new Error('cursor-agent-host package fingerprint mismatch');

  const originalEntry = readFileSync(paths.agentHostMain, 'utf-8');
  if (!isAgentHostEntry(originalEntry)) throw new Error('cursor-agent-host entry fingerprint mismatch');

  const networkTargets = findAgentHostNetworkTargets(paths);
  if (networkTargets.length === 0) throw new Error('Agent Host network transport chunk not found by content fingerprint');

  const originalByFile = new Map();
  for (const file of new Set([paths.agentHostMain, ...networkTargets])) {
    originalByFile.set(file, readFileSync(file, 'utf-8'));
  }
  const patchedByFile = new Map(originalByFile);

  // 先剥离旧版本路由块, 避免新旧 payload 叠加 (见 node-http11-router.js stripLegacyRouterPayload)
  let entry = stripLegacyRouterPayload(patchedByFile.get(paths.agentHostMain));
  if (!isNodeHttp11RouterPatched(entry, AGENT_HOST_ROUTER_MARKER)) {
    entry = buildAgentHostRouter() + entry;
    log?.('  Agent Host HTTP/1.1 whitelist router injected');
  }

  const waited = injectActivateWait(entry, 'agent-host', log);
  if (!waited.ok) throw new Error('cursor-agent-host activate function not found');
  entry = waited.source;

  const entryCompat = forceEntryHttp11Compat(entry);
  if (entryCompat.required && !entryCompat.patched) {
    throw new Error('Agent Host HTTP/1.1 compatibility anchor not found (cursor.general.disableHttp2 setup changed)');
  }
  if (entryCompat.changed) log?.('  Agent Host HTTP/1.1 forced for BYOK-routed RunSSE');
  entry = entryCompat.source;
  patchedByFile.set(paths.agentHostMain, entry);

  let websocketTargets = 0;
  for (const file of networkTargets) {
    const source = patchedByFile.get(file);
    if (!hasAgentWebSocketStack(source)) continue;
    websocketTargets++;
    const disabled = disableAgentWebSocket(source, basename(file));
    patchedByFile.set(file, disabled.source);
    log?.(`  Agent WebSocket disabled in content-matched chunk: ${basename(file)}`);
  }

  // Turn 路由守卫 (3.16.29+): BYOK 接管 RunSSE 时把 managed-local eligible 改走 connect。
  // 3.16.29–3.18.25 在懒加载 chunk, 3.19.19+ 在 main.js —— 按内容扫描全部 dist 文件。
  const distFiles = listDistJavaScript(paths).map(file => ({ file, source: patchedByFile.get(file) ?? readFileSync(file, 'utf-8') }));
  const { required: turnRouteRequired } = assertTurnRouteShape(distFiles);
  let turnRouteTargets = 0;
  for (const { file, source } of distFiles) {
    if (!mayContainTurnRoute(source)) continue;
    if (!originalByFile.has(file)) originalByFile.set(file, readFileSync(file, 'utf-8'));
    const guarded = guardTurnRoute(source, basename(file));
    if (guarded.changed || guarded.guarded) turnRouteTargets++;
    if (guarded.changed) {
      patchedByFile.set(file, guarded.source);
      log?.(`  Agent Host turn route guarded (BYOK → connect): ${basename(file)}`);
    }
  }

  // 独立守护进程 (Cursor 3.26+): agent-host-daemon/dist/bin/daemon.cjs
  const daemonPresent = hasAgentHostDaemon(paths);
  let daemonWebsocket = false;
  let daemonTurnRoute = false;
  if (daemonPresent) {
    const daemonBin = agentHostDaemonBin(paths);
    const originalDaemon = readFileSync(daemonBin, 'utf-8');
    if (!isAgentHostDaemonNetworkSource(originalDaemon)) {
      throw new Error('Agent Host daemon (daemon.cjs) network fingerprint mismatch');
    }
    originalByFile.set(daemonBin, originalDaemon);

    let daemon = stripLegacyRouterPayload(originalDaemon);
    if (!isNodeHttp11RouterPatched(daemon, AGENT_HOST_DAEMON_ROUTER_MARKER)) {
      daemon = prependAfterShebang(daemon, buildAgentHostDaemonRouter());
      log?.('  Agent Host daemon (daemon.cjs) HTTP/1.1 whitelist router injected');
    }

    if (hasAgentWebSocketStack(daemon)) {
      daemonWebsocket = true;
      const disabled = disableAgentWebSocket(daemon, basename(daemonBin));
      daemon = disabled.source;
      if (disabled.changed) log?.('  Agent WebSocket disabled in Agent Host daemon: daemon.cjs');
    }

    assertTurnRouteShape([{ file: daemonBin, source: daemon }]);
    if (mayContainTurnRoute(daemon)) {
      const guarded = guardTurnRoute(daemon, basename(daemonBin));
      if (guarded.changed || guarded.guarded) daemonTurnRoute = true;
      if (guarded.changed) {
        daemon = guarded.source;
        log?.('  Agent Host daemon turn route guarded (BYOK → connect): daemon.cjs');
      }
    }

    const daemonCompat = forceDaemonHttp11Compat(daemon);
    if (daemonCompat.required && !daemonCompat.patched) {
      throw new Error('Agent Host daemon HTTP/1.1 compatibility anchor not found (http-compatibility parser changed)');
    }
    if (daemonCompat.changed) log?.('  Agent Host daemon HTTP/1.1 forced for BYOK-routed RunSSE');
    daemon = daemonCompat.source;
    patchedByFile.set(daemonBin, daemon);
  }

  for (const [file, source] of patchedByFile) {
    if (source !== originalByFile.get(file)) parseBundle(source, basename(file));
  }

  return {
    originalByFile,
    patchedByFile,
    networkTargets,
    websocketTargets,
    turnRouteRequired,
    turnRouteTargets,
    daemonPresent,
    daemonWebsocket,
    daemonTurnRoute,
  };
}

export function patchAgentHost(paths, log) {
  if (!hasAgentHost(paths)) {
    log?.('[agent-host] Not present (Cursor < 3.13), skipping');
    return false;
  }

  log?.('[agent-host] Patching independent Agent Host transport...');
  const prepared = prepareAgentHostPatch(paths, log);
  const modified = [];

  for (const [file, source] of prepared.patchedByFile) {
    if (source === prepared.originalByFile.get(file)) continue;
    createBackup(file, TAG, log);
    writeFileSync(file, source);
    modified.push(file);
  }

  if (modified.length === 0) {
    log?.('[agent-host] Already fully patched');
    return false;
  }

  updateChecksums(paths, modified, TAG, log);
  const daemonNote = prepared.daemonPresent ? ', + daemon.cjs' : '';
  log?.(`[agent-host] Done (${modified.length} file(s), ${prepared.networkTargets.length} network chunk(s), ${prepared.websocketTargets} WebSocket chunk(s)${daemonNote})`);
  return true;
}

export function inspectAgentHostPatch(paths) {
  if (!hasAgentHost(paths)) {
    return {
      present: false,
      required: false,
      fullyPatched: true,
      entryValid: true,
      router: true,
      wait: true,
      turnRoute: true,
      turnRouteRequired: false,
      networkTargets: [],
      websocketTargets: [],
      websocketDisabled: true,
      daemonPresent: false,
      daemonRouter: true,
      daemonWebsocketDisabled: true,
      daemonTurnRoute: true,
      daemonTurnRouteRequired: false,
      daemonPatched: true,
      http11CompatRequired: false,
      http11Compat: true,
      daemonHttp11CompatRequired: false,
      daemonHttp11Compat: true,
      errors: [],
    };
  }

  const errors = [];
  const packageValid = hasValidPackage(paths);
  if (!packageValid) errors.push('package fingerprint mismatch');
  let entry = '';
  try { entry = readFileSync(paths.agentHostMain, 'utf-8'); }
  catch (error) { errors.push(error.message); }

  const entryValid = Boolean(entry) && isAgentHostEntry(entry);
  if (!entryValid) errors.push('entry fingerprint mismatch');
  const router = Boolean(entry) && isNodeHttp11RouterPatched(entry, AGENT_HOST_ROUTER_MARKER, { requireFetch: true });
  const wait = Boolean(entry) && hasActivateWait(entry);
  const http11CompatRequired = Boolean(entry) && (hasEntryHttp11CompatTarget(entry) || hasEntryHttp11Compat(entry));
  const http11Compat = !http11CompatRequired || (Boolean(entry) && hasEntryHttp11Compat(entry));
  if (http11CompatRequired && !http11Compat) errors.push('HTTP/1.1 compatibility for BYOK RunSSE missing in Agent Host entry');

  // Turn 路由守卫: 存在 eligible 分支的文件必须全部已守卫
  let turnRouteRequired = false;
  let turnRoute = true;
  try {
    const distFiles = listDistJavaScript(paths).map(file => ({ file, source: readFileSync(file, 'utf-8') }));
    turnRouteRequired = assertTurnRouteShape(distFiles).required;
    for (const { file, source } of distFiles) {
      if (mayContainTurnRoute(source) && !isTurnRouteGuarded(source, basename(file))) turnRoute = false;
    }
  }
  catch (error) {
    turnRoute = false;
    errors.push(error.message);
  }
  if (turnRouteRequired && !turnRoute) errors.push('turn route not guarded (managed-local eligible reachable under BYOK)');

  let networkTargets = [];
  try { networkTargets = findAgentHostNetworkTargets(paths); }
  catch (error) { errors.push(error.message); }
  if (networkTargets.length === 0) errors.push('network transport chunk not found');

  const websocketTargets = [];
  let websocketDisabled = true;
  for (const file of networkTargets) {
    try {
      const source = readFileSync(file, 'utf-8');
      if (!hasAgentWebSocketStack(source)) continue;
      websocketTargets.push(file);
      if (!isAgentWebSocketDisabled(source, basename(file))) websocketDisabled = false;
    }
    catch (error) {
      websocketDisabled = false;
      errors.push(error.message);
    }
  }

  const daemonPresent = hasAgentHostDaemon(paths);
  let daemonRouter = true;
  let daemonWebsocketDisabled = true;
  let daemonTurnRouteRequired = false;
  let daemonTurnRoute = true;
  let daemonPatched = true;
  let daemonHttp11CompatRequired = false;
  let daemonHttp11Compat = true;
  if (daemonPresent) {
    const daemonBin = agentHostDaemonBin(paths);
    let daemonSource = '';
    try { daemonSource = readFileSync(daemonBin, 'utf-8'); }
    catch (error) { errors.push(error.message); }

    const daemonValid = Boolean(daemonSource) && isAgentHostDaemonNetworkSource(daemonSource);
    if (!daemonValid) errors.push('daemon network fingerprint mismatch');
    daemonRouter = Boolean(daemonSource) && isNodeHttp11RouterPatched(daemonSource, AGENT_HOST_DAEMON_ROUTER_MARKER, { requireFetch: true });
    daemonHttp11CompatRequired = Boolean(daemonSource) && (hasDaemonHttp11CompatTarget(daemonSource) || hasDaemonHttp11Compat(daemonSource));
    daemonHttp11Compat = !daemonHttp11CompatRequired || (Boolean(daemonSource) && hasDaemonHttp11Compat(daemonSource));
    if (daemonHttp11CompatRequired && !daemonHttp11Compat) errors.push('daemon HTTP/1.1 compatibility for BYOK RunSSE missing');

    if (daemonSource) {
      try {
        if (hasAgentWebSocketStack(daemonSource)) {
          daemonWebsocketDisabled = isAgentWebSocketDisabled(daemonSource, basename(daemonBin));
        }
      }
      catch (error) {
        daemonWebsocketDisabled = false;
        errors.push(error.message);
      }

      try {
        daemonTurnRouteRequired = assertTurnRouteShape([{ file: daemonBin, source: daemonSource }]).required;
        if (mayContainTurnRoute(daemonSource) && !isTurnRouteGuarded(daemonSource, basename(daemonBin))) {
          daemonTurnRoute = false;
        }
      }
      catch (error) {
        daemonTurnRoute = false;
        errors.push(error.message);
      }
    }
    else {
      daemonWebsocketDisabled = false;
      daemonTurnRoute = false;
    }

    if (daemonTurnRouteRequired && !daemonTurnRoute) {
      errors.push('daemon turn route not guarded (managed-local eligible reachable under BYOK)');
    }
    daemonPatched = daemonValid && daemonRouter && daemonWebsocketDisabled && daemonTurnRoute && daemonHttp11Compat;
  }

  const fullyPatched = packageValid && entryValid && router && wait && turnRoute && http11Compat
    && networkTargets.length > 0 && websocketDisabled && daemonPatched && errors.length === 0;
  return {
    present: true,
    required: true,
    fullyPatched,
    entryValid,
    router,
    wait,
    turnRoute,
    turnRouteRequired,
    networkTargets,
    websocketTargets,
    websocketDisabled,
    http11CompatRequired,
    http11Compat,
    daemonPresent,
    daemonRouter,
    daemonWebsocketDisabled,
    daemonTurnRoute,
    daemonTurnRouteRequired,
    daemonHttp11CompatRequired,
    daemonHttp11Compat,
    daemonPatched,
    errors,
  };
}

export function isAgentHostPatched(paths) {
  return inspectAgentHostPatch(paths).fullyPatched;
}

export function checkAgentHostPatch(paths, log) {
  if (!hasAgentHost(paths)) {
    log?.('  cursor-agent-host not present (pre-3.13, not required)');
    return true;
  }

  const current = inspectAgentHostPatch(paths);
  if (current.fullyPatched) {
    const daemonSummary = current.daemonPresent ? ' + daemon.cjs' : '';
    log?.(`  Already patched: entry + ${current.networkTargets.length} content-matched network chunk(s)${daemonSummary}`);
    return true;
  }

  try {
    const prepared = prepareAgentHostPatch(paths, log);
    log?.(`  [OK] Agent Host entry/router/activate target found`);
    log?.(`  [OK] ${prepared.networkTargets.length} network chunk(s) found by semantic fingerprints`);
    log?.(`  [OK] ${prepared.websocketTargets} WebSocket chunk(s) can be disabled`);
    log?.(prepared.turnRouteRequired
      ? `  [OK] turn route guard target found in ${prepared.turnRouteTargets} file(s)`
      : '  [OK] turn router not present (pre-3.16.29, not required)');
    if (prepared.daemonPresent) {
      log?.('  [OK] Agent Host daemon (daemon.cjs) router/WS/turn-route targets verified');
    }
    return true;
  }
  catch (error) {
    log?.(`  [FAIL] ${error.message}`);
    return false;
  }
}

/** Discover original paths from tagged backups without relying on chunk IDs. */
export function getAgentHostBackupTargets(paths) {
  const targets = new Set();
  if (paths.agentHostMain) targets.add(paths.agentHostMain);
  const daemonBin = (paths.agentHostDaemonBin || paths.agentHostDist || paths.agentHostMain)
    ? agentHostDaemonBin(paths)
    : null;
  if (daemonBin && existsSync(daemonBin)) targets.add(daemonBin);

  const marker = `.backup-byok-${TAG}-`;
  const dirs = new Set();
  if (paths.agentHostDist || paths.agentHostMain) dirs.add(agentHostDist(paths));
  if (daemonBin) dirs.add(dirname(daemonBin));

  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const index = entry.name.indexOf(marker);
      if (index > 0) targets.add(join(dir, entry.name.slice(0, index)));
    }
  }
  return [...targets].sort();
}
