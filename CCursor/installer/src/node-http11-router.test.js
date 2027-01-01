import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import os, { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import * as acorn from 'acorn';
import { CCURSOR_DIR_NAME, HARNESS_MODES, ROUTES_FILE_NAME } from './defaults.js';
import {
  CURSOR_API_HOST_RE,
  buildNodeHttp11RouterPayload,
  isNodeHttp11RouterPatched,
  stripLegacyRouterPayload,
} from './node-http11-router.js';
import { buildSingletonRouterCall } from './patch-proxy-39.js';

const ROUTED = '/aiserver.v1.AuthService/GetEmail';
const UNROUTED = '/aiserver.v1.RepositoryService/Search';
const REST = '/auth/full_stripe_profile';
const CURSOR_HOSTS = [
  'api2.cursor.sh', 'api3.cursor.sh', 'api4.cursor.sh', 'api5.cursor.sh', 'agent.api5.cursor.sh',
  'us-asia.gcpp.cursor.sh', 'api.playground.cursor.sh',
  'repo42.cursor.sh', 'api.cursor.com', 'api.origin.cursor.com',
];
const OTHER_HOSTS = [
  'cursor.com', 'www.cursor.com', 'evil-api.cursor.com', 'api.cursor.com.evil.test', 'apixcursor.com',
  'myrepo42.cursor.sh', 'repo42.cursor.sh.evil.test', 'api6.cursor.sh', 'marketplace.cursorapi.com',
];

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = server => new Promise(resolve => server.close(resolve));

/** Run an injected payload against copies of the Node modules, so the test process stays unpatched. */
async function sandbox(t, { fetch } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'byok-router-'));
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.end('local');
    });
  });
  const port = await listen(server);
  t.after(async () => {
    server.closeAllConnections();
    await close(server);
    rmSync(home, { recursive: true, force: true });
  });
  mkdirSync(join(home, CCURSOR_DIR_NAME));
  writeFileSync(join(home, CCURSOR_DIR_NAME, ROUTES_FILE_NAME), JSON.stringify({
    server: { host: '127.0.0.1', port },
    redirect: ['aiserver.v1.AuthService', `REST:${REST}`],
  }));

  const official = [];
  const passthrough = input => { official.push(input); return 'official'; };
  const modules = {
    http: { ...http },
    https: { request: passthrough, get: passthrough },
    http2: { ...http2 },
    fs: { ...fs, watchFile() {} },
    os: { ...os, homedir: () => home },
    path,
    module: { syncBuiltinESMExports() {} },
  };
  const warnings = [];
  const console = { log() {}, warn: message => warnings.push(message) };
  const scope = { fetch };
  const run = code => new Function('require', 'globalThis', 'console', code)(name => modules[name], scope, console);
  return { hits, home, modules, official, run, scope, warnings };
}

function send(https, hostname, requestPath) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path: requestPath, method: 'POST' }, res => {
      res.resume();
      res.on('end', () => resolve('local'));
    });
    if (req === 'official') { resolve(req); return; }
    req.on('error', reject);
    req.end();
  });
}

const router = options => buildNodeHttp11RouterPayload({ guardMarker: '__testRouter', processLabel: 'test', ...options });

test('Cursor API host pattern accepts known hosts and rejects lookalikes', () => {
  for (const host of CURSOR_HOSTS) assert.equal(CURSOR_API_HOST_RE.test(host), true, host);
  for (const host of OTHER_HOSTS) assert.equal(CURSOR_API_HOST_RE.test(host), false, host);
});

const PAYLOADS = {
  'shared router': router(),
  'singleton router': buildSingletonRouterCall('__createRequire')
    .replace('import.meta.url', '""')
    .replace(/^/, 'var __createRequire=()=>require;'),
};
for (const [name, payload] of Object.entries(PAYLOADS)) {
  test(`${name} sends only whitelisted paths on Cursor hosts to the local server`, async (t) => {
    const box = await sandbox(t);
    box.run(payload);
    const { https } = box.modules;
    for (const host of CURSOR_HOSTS) {
      assert.equal(await send(https, host, ROUTED), 'local', host);
      assert.equal(await send(https, host, UNROUTED), 'official', host);
    }
    for (const host of OTHER_HOSTS) assert.equal(await send(https, host, ROUTED), 'official', host);
    assert.equal(box.hits.length, CURSOR_HOSTS.length);
  });
}

test('fetch interception covers the new hosts, keeps the body and leaves other URLs alone', async (t) => {
  const passed = [];
  const box = await sandbox(t, {
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith('http://127.0.0.1:')) return fetch(input, init);
      passed.push(url);
      return Promise.resolve('official');
    },
  });
  box.run(router({ interceptFetch: true }));
  await (await box.scope.fetch(`https://api.cursor.com${REST}?a=1`)).text();
  await (await box.scope.fetch(new Request(`https://repo42.cursor.sh${ROUTED}`, { method: 'POST', body: 'payload' }))).text();
  assert.deepEqual(box.hits.map(hit => [hit.method, hit.url, hit.body]), [['GET', `${REST}?a=1`, ''], ['POST', ROUTED, 'payload']]);

  const untouched = [`https://api.cursor.com${UNROUTED}`, `https://example.com${ROUTED}`];
  for (const url of untouched) assert.equal(await box.scope.fetch(url), 'official');
  assert.deepEqual(passed, untouched);
});

test('harness mode follows routes.json and falls back to cursor', async (t) => {
  const box = await sandbox(t);
  const routesPath = join(box.home, CCURSOR_DIR_NAME, ROUTES_FILE_NAME);
  box.run(router());
  assert.equal(box.scope.__byokHarnessMode(), 'cursor', 'missing');
  // Padding keeps the mtime+size stamp changing even when two writes share an mtime.
  let padding = '';
  const modeFor = (content) => {
    padding += ' ';
    writeFileSync(routesPath, content + padding);
    return box.scope.__byokHarnessMode();
  };
  for (const mode of HARNESS_MODES) assert.equal(modeFor(JSON.stringify({ harnessMode: mode }).padEnd(80)), mode);
  assert.equal(modeFor(JSON.stringify({ harnessMode: 'bogus' }).padEnd(80)), 'cursor', 'unknown');
  modeFor(JSON.stringify({ harnessMode: 'ccursor' }).padEnd(80));
  assert.equal(modeFor('{broken'.padEnd(80)), 'cursor', 'unreadable');
  rmSync(routesPath);
  assert.equal(box.scope.__byokHarnessMode(), 'cursor', 'deleted');
});

test('fetch is not wrapped unless requested', async (t) => {
  const original = () => {};
  const box = await sandbox(t, { fetch: original });
  box.run(router());
  assert.equal(box.scope.fetch, original);
});

test('HTTP/2 traffic is unchanged and routed Cursor paths are reported once', async (t) => {
  const box = await sandbox(t);
  box.run(router());
  const seen = [];
  const upstream = http2.createServer();
  upstream.on('stream', (stream, headers) => {
    seen.push(headers[':path']);
    stream.respond({ ':status': 200 });
    stream.end('upstream');
  });
  const port = await listen(upstream);
  t.after(() => close(upstream));

  const request = (session, requestPath) => new Promise((resolve, reject) => {
    const stream = session.request({ ':path': requestPath });
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => { body += chunk; });
    stream.on('end', () => resolve(body));
    stream.on('error', reject);
    stream.end();
  });
  const createConnection = () => net.connect(port, '127.0.0.1');

  const cursor = box.modules.http2.connect('http://api2.cursor.sh', { createConnection });
  for (const p of [`${ROUTED}?token=secret`, ROUTED, UNROUTED]) assert.equal(await request(cursor, p), 'upstream');
  cursor.close();
  const other = await promisify(box.modules.http2.connect)('http://example.com', { createConnection });
  assert.equal(await request(other, ROUTED), 'upstream');
  other.close();

  assert.deepEqual(seen, [`${ROUTED}?token=secret`, ROUTED, UNROUTED, ROUTED]);
  assert.equal(box.hits.length, 0);
  assert.equal(box.warnings.length, 1);
  assert.match(box.warnings[0], /HTTP\/2 bypass: api2\.cursor\.sh\/aiserver\.v1\.AuthService\/GetEmail is/);
  assert.doesNotMatch(box.warnings[0], /secret/);
});

test('payload parses, verifies and replaces an installed V4 block', () => {
  for (const interceptFetch of [false, true]) {
    const payload = router({ interceptFetch });
    acorn.parse(payload, { ecmaVersion: 'latest', sourceType: 'script' });
    assert.equal(isNodeHttp11RouterPatched(`${payload}entry();`, '__testRouter', { requireFetch: interceptFetch }), true);
    assert.equal(stripLegacyRouterPayload(`${payload}entry();`), `${payload}entry();`);
  }
  const v4 = router().replaceAll('ROUTER-V5', 'ROUTER-V4').replaceAll('RouterV5', 'RouterV4');
  assert.equal(isNodeHttp11RouterPatched(v4, '__testRouter'), false);
  assert.equal(stripLegacyRouterPayload(`${v4}entry();`), 'entry();');
});
