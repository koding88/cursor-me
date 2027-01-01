// Tab simulation lab: chạy code thật của client Cursor (always-local proto + renderer parser)
// đối diện một mock HTTP server nói Connect StreamCpp (không mở mạng ra ngoài).
// Dùng: TAB_SNAPSHOT_ROOT=/path/to/tab-byok node tab-scenario-lab.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import Module, { createRequire } from 'node:module'

const root = process.env.TAB_SNAPSHOT_ROOT ? path.resolve(process.env.TAB_SNAPSHOT_ROOT) : process.cwd()
const WB = path.join(root, 'app/out/vs/workbench/workbench.desktop.main.js')
const ALDIR = path.join(root, 'app/extensions/cursor-always-local/dist')
const AL = path.join(ALDIR, fs.readdirSync(ALDIR).find(f => f.includes('.backup-byok-')) || 'main.js')

// ---------- 1. protobuf + provider thật của cursor-always-local ----------
const stub = () => new Proxy(function () {}, {
  get: (_t, k) => k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === 'prototype' ? {} : stub(),
  apply: () => stub(), construct: () => stub(),
})
const vscode = new Proxy({
  cursor: new Proxy({ getPrivateInferenceEnablement: () => 'disabled', getPrivacyMode: () => true }, { get: (t, k) => t[k] ?? stub() }),
}, { get: (t, k) => t[k] ?? stub() })
const origLoad = Module._load
Module._load = function (id, ...rest) { return id === 'vscode' || id === 'electron' ? vscode : origLoad.call(this, id, ...rest) }
const anchor = 'cw.id="cursor-retrieval";'
const source = fs.readFileSync(AL, 'utf8')
if (source.split(anchor).length !== 2) throw new Error('anchor ControlProvider không duy nhất')
const m = new Module(AL)
m.filename = AL; m.paths = []; m.require = createRequire(AL)
m._compile(source.replace(anchor, `${anchor}globalThis.__lab={Provider:cw,Req:si,Res:ii};`), AL)
const { Provider, Req, Res } = globalThis.__lab

// ---------- 2. parser thật của renderer + policy gate thật ----------
const wb = fs.readFileSync(WB, 'utf8')
const cut = (a, b) => { const i = wb.indexOf(a), j = wb.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`không thấy ${a}`); return wb.slice(i, j) }
const xvuSrc = cut('function XVu(e,t,i)', 'function QVu(')
const factory = new Function(`
  const console={log(){},error(){}},am_="m4CoTMbqtR9vV1zd",oO=()=>{},ktn=()=>{},oi=()=>"id",Fv={Unknown:"unknown"};
  class Fx{constructor(o){Object.assign(this,o)}} class BQe{} const Xqp=x=>x;
  ${cut('function z0s()', 'Gr(),km(),Ti()')}
  ${xvuSrc}
  return { Client: class {
    ${cut('async*streamCpp(e,t,i)', 'async maybeGetSha256Hash')}
    ${cut('async extractModelInfoFromStream', 'async immediatelyShowNextCursorPrediction')}
  }, isAllowedCpp: XVu }`)()
const Client = factory.Client

class TextModel {
  constructor(t, eol) { this.t = t; this.eol = eol }
  lines() { return this.t.split(this.eol) }
  getVersionId() { return 1 }
  getEOL() { return this.eol }
  getLineMaxColumn(n) { const l = this.lines()[n - 1]; if (l === undefined) throw new Error('Illegal value for lineNumber'); return l.length + 1 }
  offset(l, c) { return this.lines().slice(0, l - 1).reduce((s, x) => s + x.length + this.eol.length, 0) + c - 1 }
  getValueInRange(r) { return this.t.slice(this.offset(r.startLineNumber, r.startColumn), this.offset(r.endLineNumber ?? r.endLineNumberInclusive, r.endColumn)) }
  apply(r, text) { return this.t.slice(0, this.offset(r.startLineNumber, r.startColumn)) + text + this.t.slice(this.offset(r.endLineNumberInclusive, r.endColumn)) }
}

// ---------- 3. khung protobuf StreamCpp (server frames) ----------
const varint = n => { const o = []; while (n > 127) { o.push(n & 127 | 128); n = Math.floor(n / 128) } o.push(n); return Buffer.from(o) }
const vi = (no, v) => Buffer.concat([varint(no << 3), varint(v)])
const ld = (no, v) => { const b = Buffer.from(v); return Buffer.concat([varint(no << 3 | 2), varint(b.length), b]) }
const frame = {
  modelInfo: (multidiff = true, fused = false) => ld(14, Buffer.concat([...(fused ? [vi(1, 1)] : []), ...(multidiff ? [vi(2, 1)] : [])])),
  range: (start, end, leadingEol = true) => Buffer.concat([ld(11, Buffer.concat([vi(1, start), vi(2, end)])), ...(leadingEol ? [vi(16, 1)] : [])]),
  text: t => ld(1, t),
  doneEdit: () => vi(13, 1),
  beginEdit: () => vi(15, 1),
  doneStream: () => vi(4, 1),
  jump: (file, line, content, retrigger) => ld(12, Buffer.concat([ld(1, file), vi(2, line), ld(3, content), vi(4, retrigger ? 1 : 0)])),
}
const edit = (start, end, newLines, eol = '\n') => [
  frame.range(start, end),
  ...(newLines.length ? [frame.text('\n'), frame.text(newLines.join(eol))] : []),
  frame.doneEdit(),
]
const wrap = (...f) => [frame.modelInfo(), ...f.flat(), frame.doneStream()]
const connectEnvelope = (payload, flags = 0) => {
  const h = Buffer.alloc(5); h[0] = flags; h.writeUInt32BE(payload.length, 1)
  return Buffer.concat([h, payload])
}

// ---------- 4. mock Connect StreamCpp server ----------
const SCENARIOS = new Map()
const define = (name, frames, opts = {}) => SCENARIOS.set(name, { frames, ...opts })

const src = 'one\ntwo\nthree\nfour'
define('single', wrap(edit(2, 2, ['TWO'])))
define('multiline', wrap(edit(2, 3, ['a', 'b', 'c'])))
define('insert', wrap(edit(3, 2, ['new'])))
define('delete', wrap(edit(2, 2, [])))
define('first-line', wrap(edit(1, 1, ['ONE'])))
define('crlf', [frame.modelInfo(), ...edit(2, 2, ['a', 'b'], '\r\n'), frame.doneStream()], { eol: '\r\n', text: 'one\r\ntwo\r\nthree' })
define('two-edits', wrap(edit(2, 2, ['a', 'b']), frame.beginEdit(), edit(5, 5, ['FOUR'])), { passes: 2 })
define('jump', [frame.modelInfo(true, true), ...edit(2, 2, ['TWO']), frame.jump('b.ts', 9, 'x', true), frame.doneStream()])
define('fused-no-edit', [frame.modelInfo(true, true), frame.jump('b.ts', 9, 'x', false), frame.doneStream()])
define('empty', [frame.modelInfo(), frame.doneStream()])
define('no-model-info', [...edit(2, 2, ['TWO']), frame.doneStream()])
define('multidiff-false', [frame.modelInfo(false), ...edit(2, 2, ['TWO']), frame.doneStream()])
define('no-leading-eol', [frame.modelInfo(), frame.range(2, 2, false), frame.text('\nTWO'), frame.doneEdit(), frame.doneStream()])
define('begin-before-edit', wrap(frame.beginEdit(), edit(2, 2, ['TWO'])))
define('text-with-range', wrap(Buffer.concat([frame.text('\nTWO'), frame.range(2, 2)]), frame.doneEdit()))
define('no-done-stream', wrap(edit(2, 2, ['TWO'])).slice(0, -1))
define('unknown-frame', [frame.modelInfo(), ...edit(2, 2, ['TWO']), ld(99, 'junk'), frame.doneStream()])
define('unicode', wrap(edit(2, 2, ['Tiếng Việt 🚀'])))
define('big-500-lines', wrap(edit(2, 2, Array.from({ length: 500 }, (_, i) => `line ${i}`))))
const largeChunks = ['\nX', ...Array.from({ length: 300 }, (_, i) => ` // ${i}`)]
define('large-stream', [frame.modelInfo(), frame.range(2, 2), ...largeChunks.map(t => frame.text(t)), frame.doneEdit(), frame.doneStream()])
define('quota-end-error', [frame.modelInfo()], { endError: { code: 'resource_exhausted', message: 'quota exceeded' } })
define('quota-http-429', [], { httpStatus: 429, headers: { 'retry-after': '3600' }, body: JSON.stringify({ code: 'resource_exhausted', message: 'usage limit reached' }) })
define('bad-proto', [], { rawFrames: [connectEnvelope(Buffer.from([0xff, 0xff, 0xff, 0xff]))] })
define('slow', [frame.modelInfo(), frame.range(2, 2), frame.text('\nTWO'), frame.doneEdit(), frame.doneStream()], { delayMs: 80 })

let quotaState = { limit: 3, used: 0 }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const scenarioName = url.searchParams.get('scenario') || 'single'
  if (scenarioName === 'quota-burn') {
    quotaState.used++
    const payloads = quotaState.used <= quotaState.limit
      ? wrap(edit(2, 2, ['TWO']))
      : [frame.modelInfo(), frame.doneStream()]
    res.writeHead(200, { 'content-type': 'application/connect+proto' })
    for (const payload of payloads) res.write(connectEnvelope(payload))
    res.write(connectEnvelope(Buffer.from('{}'), 2))
    res.end(); return
  }
  const scenario = SCENARIOS.get(scenarioName)
  const chunks = []
  for await (const c of req) chunks.push(Buffer.from(c))
  const requestBytes = Buffer.concat(chunks)
  req.headers['x-tab-request-bytes'] = String(requestBytes.length)
  if (!scenario) { res.writeHead(404); res.end('unknown scenario'); return }
  if (scenario.httpStatus) {
    res.writeHead(scenario.httpStatus, { 'content-type': 'application/json', ...(scenario.headers || {}) })
    res.end(scenario.body || ''); return
  }
  res.writeHead(200, { 'content-type': 'application/connect+proto' })
  if (scenario.rawFrames) { for (const f of scenario.rawFrames) res.write(f); res.end(); return }
  for (const payload of scenario.frames) {
    if (scenario.delayMs) await new Promise(r => setTimeout(r, scenario.delayMs))
    res.write(connectEnvelope(payload))
  }
  if (scenario.endError) res.write(connectEnvelope(Buffer.from(JSON.stringify({ error: scenario.endError })), 2))
  else res.write(connectEnvelope(Buffer.from('{}'), 2))
  res.end()
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port

// ---------- 5. chạy scenario qua HTTP mock + provider thật + parser thật ----------
async function run(scenarioName, before, { eol = '\n', passes = 1, modelName, abortAfterMs, noParser } = {}) {
  const scenario = SCENARIOS.get(scenarioName)
  const syncer = { shouldRelyOnFileSyncForFile: () => false, getFileSyncEncryptionHeader: () => ({ 'x-fs-client-key': 'k' }), resetSequentialSuccessfulSync() {} }
  let sent
  const provider = new Provider({}, syncer, {
    isDebug: () => false,
    getAiServerClient: () => ({ async *streamCpp(req, opts) {
      sent = { req, headers: opts.headers, modelName: req.modelName ?? '', bytes: typeof req.toBinary === 'function' ? req.toBinary().length : 0 }
      const r = await fetch(`http://127.0.0.1:${port}/aiserver.v1.AiService/StreamCpp?scenario=${scenarioName}`, {
        method: 'POST', headers: { 'content-type': 'application/connect+proto', 'connect-protocol-version': '1', ...opts.headers }, body: req.toBinary(), signal: opts.signal,
      })
      if (!r.ok) throw new Error(`HTTP ${r.status} ${await r.text()}`)
      let buf = Buffer.alloc(0)
      for await (const chunk of r.body) {
        buf = Buffer.concat([buf, Buffer.from(chunk)])
        while (buf.length >= 5) {
          const flags = buf[0], len = buf.readUInt32BE(1)
          if (buf.length < 5 + len) break
          const payload = buf.subarray(5, 5 + len); buf = buf.subarray(5 + len)
          if (flags & 2) { const txt = payload.toString(); try { const j = JSON.parse(txt); if (j.error) throw new Error(`connect:${j.error.code}:${j.error.message}`) } catch (e) { if (String(e).startsWith('Error: connect:')) throw e } continue }
          yield Res.fromBinary(payload)
        }
      }
    } }),
  })
  const id = 'req-' + scenarioName
  await provider.streamCpp(new Req({ currentFile: { relativeWorkspacePath: 'a.ts', contents: before, fileVersion: 1 }, ...(modelName !== undefined ? { modelName } : {}) }), { generateUuid: id, startOfCpp: 0 })
  if (noParser) {
    await new Promise(r => setTimeout(r, 80))
    const f = provider.flushCpp(id)
    return { result: { flushType: f.type, bufferLen: f.buffer.length, modelInfo: f.modelInfo ?? null }, sent }
  }
  if (abortAfterMs) {
    await new Promise(r => setTimeout(r, abortAfterMs))
    provider.cancelCpp(id)
    return { result: 'cancelled', sent }
  }
  const model = new TextModel(before, eol)
  const edits = []; let jump = null
  const client = new Client()
  Object.assign(client, {
    streams: [], multidiffRestStreams: new Map(), cppEventLogger: { recordCppTriggerEvent() {} }, getNotebookCellInfo: () => null,
    _cppBadHeuristics: { isValidCppCase: async o => ({ valid: true, modelOutputText: o.modelOutputText }) },
    immediatelyShowNextCursorPrediction: async p => { jump = await p; return { success: true } },
    uponFusedCursorPredictionReady: (_i, p) => { jump = p }, uponNextEditReady() {},
    suggestionsService: { createUnseenSuggestion: o => { edits.push(model.t = model.apply(o.startingRange, o.diffText)); return undefined } },
  })
  const abort = new AbortController()
  const gen = client.streamCpp(abort, { flushCpp: async i => provider.flushCpp(i) }, id)
  let stream = gen
  try {
    for (let i = 0; i < passes; i++) {
      const info = await client.extractModelInfoFromStream(stream, abort)
      if (!info) return { result: 'không có model_info', sent }
      const r = await client.handleStreamOutput({ modelInfo: info, cppStream: stream, model, editor: {}, position: { lineNumber: 1, column: 1 }, source: 'typing', context: { startOfCpp: 0 }, streamAbortController: abort, generationUUID: id })
      if (!edits.length && !r.success) return { result: 'bị từ chối', sent }
      stream = await client.multidiffRestStreams.get(id)
    }
  } catch (e) { return { result: `ném lỗi: ${e.message}`, sent } }
  await new Promise(r => setTimeout(r, 30))
  return { result: edits.length ? edits : 'không có edit', jump, sent }
}
const res = async (...a) => (await run(...a)).result

let failed = 0, passed = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? passed++ : failed++
  const fmt = x => { const s = JSON.stringify(x); return s.length > 220 ? s.slice(0, 217) + '...' : s }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}\n      nhận: ${fmt(got)}${ok ? '' : `\n      cần:  ${fmt(want)}`}`)
}

console.log('===== A. GIAO THỨC STREAMCPP (HTTP mock Connect + provider thật + parser thật) =====')
check('P01 thay một dòng', await res('single', src), ['one\nTWO\nthree\nfour'])
check('P02 thay một dòng bằng nhiều dòng', await res('multiline', src), ['one\na\nb\nc\nfour'])
check('P03 chèn dòng', await res('insert', src), ['one\ntwo\nnew\nthree\nfour'])
check('P04 xoá dòng', await res('delete', src), ['one\nthree\nfour'])
check('P05 thay dòng đầu', await res('first-line', src), ['ONE\ntwo\nthree\nfour'])
check('P06 CRLF', await res('crlf', 'one\r\ntwo\r\nthree', { eol: '\r\n' }), ['one\r\na\r\nb\r\nthree'])
check('P07 hai edit qua hai lượt handleStreamOutput', await res('two-edits', src, { passes: 2 }), ['one\na\nb\nthree\nfour', 'one\na\nb\nthree\nFOUR'])
check('P08 cursor_prediction_target (jump)', await (async () => { const j = await run('jump', src); return [j.result, j.jump?.relativePath, j.jump?.lineNumberOneIndexed, j.jump?.shouldRetriggerCpp] })(), [['one\nTWO\nthree\nfour'], 'b.ts', 9, true])
check('P09 fused prediction không sửa file', await (async () => { const j = await run('fused-no-edit', src); return [j.result, j.jump?.relativePath, j.jump?.lineNumberOneIndexed, j.jump?.shouldRetriggerCpp] })(), ['không có edit', 'b.ts', 9, false])
check('P10 chỉ model_info + done_stream -> không có edit', await res('empty', src), 'không có edit')
check('P11 thiếu model_info', await res('no-model-info', src), 'không có model_info')
check('P12 is_multidiff_model=false bị từ chối', await res('multidiff-false', src), 'bị từ chối')
check('P13 thiếu should_remove_leading_eol ném lỗi', await res('no-leading-eol', src), 'ném lỗi: Multidiff edits always should have set shouldRemoveLeadingEol.')
check('P14 begin_edit trước edit đầu -> mất edit', await res('begin-before-edit', src), 'không có edit')
check('P15 text chung frame với range -> text bị bỏ', await res('text-with-range', src), ['one\nthree\nfour'])
check('P16 thiếu done_stream vẫn nhận edit', await res('no-done-stream', src), ['one\nTWO\nthree\nfour'])
check('P17 frame lạ (field 99) bị bỏ qua', await res('unknown-frame', src), ['one\nTWO\nthree\nfour'])
check('P18 tiếng Việt + emoji', await res('unicode', src), ['one\nTiếng Việt 🚀\nthree\nfour'])
check('P19 thay 1 dòng bằng 500 dòng', await res('big-500-lines', src), ['one\n' + Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n') + '\nthree\nfour'])
check('P20 stream 300 text chunk', await res('large-stream', src), ['one\nX' + largeChunks.slice(1).join('') + '\nthree\nfour'])
const q1 = await run('quota-end-error', src, { noParser: true })
const q2 = await run('quota-http-429', src, { noParser: true })
const q3 = await run('bad-proto', src, { noParser: true })
check('P21 Connect end error sau model_info: provider giữ model_info, không crash; parser sẽ chờ tới timeout 10s', [q1.result.flushType, q1.result.bufferLen, q1.result.modelInfo?.isMultidiffModel], ['success', 0, true])
check('P22 HTTP 429 quota: provider không crash, buffer rỗng', [q2.result.flushType, q2.result.bufferLen, q2.result.modelInfo], ['success', 0, null])
check('P23 protobuf hỏng: provider không crash, buffer rỗng', [q3.result.flushType, q3.result.bufferLen, q3.result.modelInfo], ['success', 0, null])
check('P24 huỷ giữa stream', await (async () => { const r = await run('slow', src, { abortAfterMs: 20 }); return r.result })(), 'cancelled')

console.log('\n===== B. MODEL AUTO/FAST TRONG REQUEST =====')
const rAuto = await run('single', src, { modelName: undefined })
const rEmpty = await run('single', src, { modelName: '' })
const rFast = await run('single', src, { modelName: 'fast' })
check('M01 auto (không set modelName) -> model_name rỗng', [rAuto.sent.modelName, await rAuto.result], ['', ['one\nTWO\nthree\nfour']])
check('M02 auto (chuỗi rỗng) -> model_name rỗng', rEmpty.sent.modelName, '')
check('M03 chọn fast -> model_name = fast', [rFast.sent.modelName, await rFast.result], ['fast', ['one\nTWO\nthree\nfour']])
check('M04 header luôn có X-Request-ID + X-Amzn-Trace-Id + x-fs-client-key', Object.keys(rFast.sent.headers), ['X-Request-ID', 'X-Amzn-Trace-Id', 'x-fs-client-key'])
check('M05 request fast dài hơn auto (có field model_name)', rFast.sent.bytes > rAuto.sent.bytes, true)

console.log('\n===== C. QUOTA / GATE POLICY (hàm XVu thật trong bundle) =====')
const allowed = factory.isAllowedCpp
check('Q01 chưa có cppConfig -> không cho Tab', allowed(undefined, true, true), false)
check('Q02 is_on=false -> tắt dù paid', allowed({ isOn: false }, true, true), false)
check('Q03 chưa đăng nhập -> tắt', allowed({ isOn: true }, false, true), false)
check('Q04 free + shouldLet=false -> tắt (upsell)', allowed({ isOn: true, shouldLetUserEnableCppEvenIfNotPro: false }, true, false), false)
check('Q05 free + shouldLet=true -> cho bật', allowed({ isOn: true, shouldLetUserEnableCppEvenIfNotPro: true }, true, false), true)
check('Q06 paid + is_on=true -> cho', allowed({ isOn: true }, true, true), true)
check('Q07 paid + shouldLet=false -> vẫn cho (không phụ thuộc flag)', allowed({ isOn: true, shouldLetUserEnableCppEvenIfNotPro: false }, true, true), true)
check('Q08 paid + is_on thiếu -> vẫn cho (chỉ tắt khi isOn===false)', allowed({}, true, true), true)
// upsell transition từ _applyConfig: cppEnabled && new.shouldLet===false && old.shouldLet===true && !paid
const upsell = (oldCfg, newCfg, paid, enabled = true) => enabled && newCfg?.shouldLetUserEnableCppEvenIfNotPro === false && oldCfg?.shouldLetUserEnableCppEvenIfNotPro === true && !paid
check('Q09 free chuyển shouldLet true->false -> bật upsell', upsell({ shouldLetUserEnableCppEvenIfNotPro: true }, { isOn: true, shouldLetUserEnableCppEvenIfNotPro: false }, false), true)
check('Q10 paid chuyển shouldLet true->false -> không upsell', upsell({ shouldLetUserEnableCppEvenIfNotPro: true }, { isOn: true, shouldLetUserEnableCppEvenIfNotPro: false }, true), false)
check('Q11 free nhưng cppEnabled=false -> không upsell', upsell({ shouldLetUserEnableCppEvenIfNotPro: true }, { isOn: true, shouldLetUserEnableCppEvenIfNotPro: false }, false, false), false)
check('Q12 free + shouldLet undefined -> tắt', allowed({ isOn: true }, true, false), false)

console.log('\n===== D. QUOTA BOUNDARY (mock server tự đếm, không gửi Cursor thật) =====')
quotaState = { limit: 3, used: 0 }
const qb = []
for (let i = 1; i <= 5; i++) qb.push(await res('quota-burn', src))
check('B01 quota=3: 3 request đầu có gợi ý, request 4-5 rỗng, không lỗi/429', [qb[0], qb[1], qb[2], qb[3], qb[4]], [['one\nTWO\nthree\nfour'], ['one\nTWO\nthree\nfour'], ['one\nTWO\nthree\nfour'], 'không có edit', 'không có edit'])
check('B02 server đã nhận đúng 5 request (client không tự chặn trước)', quotaState.used, 5)
quotaState = { limit: 3, used: 0 }
check('B03 sang kỳ mới (reset used=0) request đầu có gợi ý lại', await res('quota-burn', src), ['one\nTWO\nthree\nfour'])

console.log(`\nTổng: ${passed} pass, ${failed} fail`)
server.close()
process.exit(failed ? 1 : 0)
