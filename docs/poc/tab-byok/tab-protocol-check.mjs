// Chạy CODE THẬT của client Tab (trích từ snapshot) với response StreamCpp tự dựng, không mở socket.
// Dùng: node output/poc/tab-protocol-check.mjs   (chạy từ thư mục gốc tab-byok)
import fs from 'node:fs'
import path from 'node:path'
import Module, { createRequire } from 'node:module'

const root = process.cwd()
const WB = path.join(root, 'app/out/vs/workbench/workbench.desktop.main.js')
const ALDIR = path.join(root, 'app/extensions/cursor-always-local/dist')
// Bản backup chưa có router BYOK: router đọc ~/.ccursor/routes.json khi nạp, PoC không cần điều đó.
const AL = path.join(ALDIR, fs.readdirSync(ALDIR).find(f => f.includes('.backup-byok-')))

// ---------- 1. Nạp ControlProvider + protobuf thật của cursor-always-local ----------
const stub = () => new Proxy(function () {}, {
  get: (_t, k) => k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === 'prototype' ? {} : stub(),
  apply: () => stub(), construct: () => stub(),
})
const vscode = new Proxy({
  cursor: new Proxy({ getPrivateInferenceEnablement: () => 'disabled', getPrivacyMode: () => true }, { get: (t, k) => t[k] ?? stub() }),
}, { get: (t, k) => t[k] ?? stub() })
const load = Module._load
Module._load = function (id, ...rest) { return id === 'vscode' || id === 'electron' ? vscode : load.call(this, id, ...rest) }

const anchor = 'cw.id="cursor-retrieval";'
const source = fs.readFileSync(AL, 'utf8')
if (source.split(anchor).length !== 2) throw new Error('anchor ControlProvider không duy nhất')
const m = new Module(AL)
m.filename = AL
m.paths = []
m.require = createRequire(AL)
m._compile(source.replace(anchor, `${anchor}globalThis.__poc={Provider:cw,Req:si,Res:ii};`), AL)
const { Provider, Req, Res } = globalThis.__poc

// ---------- 2. Trích parser thật của renderer ----------
const wb = fs.readFileSync(WB, 'utf8')
const cut = (a, b) => { const i = wb.indexOf(a), j = wb.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`không thấy ${a}`); return wb.slice(i, j) }
const Client = new Function(`
  const console={log(){},error(){}},am_="m4CoTMbqtR9vV1zd",oO=()=>{},ktn=()=>{},oi=()=>"id",Fv={Unknown:"unknown"};
  class Fx{constructor(o){Object.assign(this,o)}} class BQe{} const Xqp=x=>x;
  ${cut('function z0s()', 'Gr(),km(),Ti()')}
  return class {
    ${cut('async*streamCpp(e,t,i)', 'async maybeGetSha256Hash')}
    ${cut('async extractModelInfoFromStream', 'async immediatelyShowNextCursorPrediction')}
  }`)()

class TextModel {
  constructor(t, eol) { this.t = t; this.eol = eol }
  lines() { return this.t.split(this.eol) }
  getVersionId() { return 1 }
  getEOL() { return this.eol }
  getLineMaxColumn(n) { const l = this.lines()[n - 1]; if (l === undefined) throw new Error('Illegal value for lineNumber'); return l.length + 1 }
  offset(l, c) { return this.lines().slice(0, l - 1).reduce((s, x) => s + x.length + this.eol.length, 0) + c - 1 }
  getValueInRange(r) { return this.t.slice(this.offset(r.startLineNumber, r.startColumn), this.offset(r.endLineNumber, r.endColumn)) }
  apply(r, text) { return this.t.slice(0, this.offset(r.startLineNumber, r.startColumn)) + text + this.t.slice(this.offset(r.endLineNumberInclusive, r.endColumn)) }
}

// ---------- 3. Bộ dịch phía server (phần cần viết khi làm BYOK) ----------
const varint = n => { const o = []; while (n > 127) { o.push(n & 127 | 128); n = Math.floor(n / 128) } o.push(n); return Buffer.from(o) }
const vi = (no, v) => Buffer.concat([varint(no << 3), varint(v)])
const ld = (no, v) => { const b = Buffer.from(v); return Buffer.concat([varint(no << 3 | 2), varint(b.length), b]) }
export const frame = {
  modelInfo: (multidiff = true, fused = false) => ld(14, Buffer.concat([...(fused ? [vi(1, 1)] : []), ...(multidiff ? [vi(2, 1)] : [])])),
  range: (start, end, leadingEol = true) => Buffer.concat([ld(11, Buffer.concat([vi(1, start), vi(2, end)])), ...(leadingEol ? [vi(16, 1)] : [])]),
  text: t => ld(1, t),
  doneEdit: () => vi(13, 1),
  beginEdit: () => vi(15, 1),
  doneStream: () => vi(4, 1),
  jump: (file, line, content, retrigger) => ld(12, Buffer.concat([ld(1, file), vi(2, line), ld(3, content), vi(4, retrigger ? 1 : 0)])),
}
/** Thay các dòng [start..end] (1-based, gồm cả end) bằng newLines; end = start-1 là chèn trước dòng start. */
export const edit = (start, end, newLines, eol = '\n') => [
  frame.range(start, end),
  ...(newLines.length ? [frame.text('\n'), frame.text(newLines.join(eol))] : []),
  frame.doneEdit(),
]
/** FIM một điểm chèn: file + vị trí con trỏ (0-based) -> prefix/suffix, bỏ vùng dòng trắng do client cắt file lớn. */
export function fimContext(contents, cursor, eol = '\n') {
  const lines = contents.split(eol)
  let lo = 0, hi = lines.length
  if (contents.length >= 50000) {
    lo = Math.max(0, cursor.line - 300); hi = Math.min(lines.length, cursor.line + 300)
    while (lo < cursor.line && lines[lo] === '') lo++
    while (hi > cursor.line + 1 && lines[hi - 1] === '') hi--
  }
  const line = lines[cursor.line]
  return {
    prefix: [...lines.slice(lo, cursor.line), line.slice(0, cursor.column)].join(eol),
    suffix: [line.slice(cursor.column), ...lines.slice(cursor.line + 1, hi)].join(eol),
    toEdit: completion => edit(cursor.line + 1, cursor.line + 1,
      (line.slice(0, cursor.column) + completion + line.slice(cursor.column)).split(/\r?\n/), eol),
  }
}

// ---------- 4. Chạy một kịch bản qua cả hai nửa client ----------
async function run(before, frames, { eol = '\n', passes = 1 } = {}) {
  let sent
  const syncer = { shouldRelyOnFileSyncForFile: () => false, getFileSyncEncryptionHeader: () => ({ 'x-fs-client-key': 'k' }), resetSequentialSuccessfulSync() {} }
  const provider = new Provider({}, syncer, {
    isDebug: () => false,
    getAiServerClient: () => ({ async *streamCpp(req, opts) {
      sent = { req, headers: opts.headers }
      for (const f of frames) yield Res.fromBinary(f)
    } }),
  })
  const id = 'req-1'
  await provider.streamCpp(new Req({ currentFile: { relativeWorkspacePath: 'a.ts', contents: before, fileVersion: 1 }, modelName: 'fast' }), { generateUuid: id, startOfCpp: 0 })
  const model = new TextModel(before, eol)
  const edits = []; let jump = null
  const client = new Client()
  Object.assign(client, {
    streams: [], multidiffRestStreams: new Map(), cppEventLogger: { recordCppTriggerEvent() {} }, getNotebookCellInfo: () => null,
    _cppBadHeuristics: { isValidCppCase: async o => ({ valid: true, modelOutputText: o.modelOutputText }) },
    immediatelyShowNextCursorPrediction: async p => { jump = await p; return { success: true } },
    uponFusedCursorPredictionReady: (_i, p) => { jump = p }, uponNextEditReady() {},
    suggestionsService: { createUnseenSuggestion: o => { edits.push(model.t = model.apply(o.startingRange, o.diffText)); return undefined } // coi như người dùng nhấn Tab ngay
      },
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
  await new Promise(r => setTimeout(r, 20))
  return { result: edits.length ? edits : 'không có edit', jump, sent }
}

let failed = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}\n      nhận: ${JSON.stringify(got)}${ok ? '' : `\n      cần:  ${JSON.stringify(want)}`}`)
}
const src = 'one\ntwo\nthree\nfour'
const wrap = (...f) => [frame.modelInfo(), ...f.flat(), frame.doneStream()]
const res = async (...a) => (await run(...a)).result

if (process.argv[1] === new URL(import.meta.url).pathname) {
  check('01 thay một dòng', await res(src, wrap(edit(2, 2, ['TWO']))), ['one\nTWO\nthree\nfour'])
  check('02 thay một dòng bằng nhiều dòng', await res(src, wrap(edit(2, 3, ['a', 'b', 'c']))), ['one\na\nb\nc\nfour'])
  check('03 chèn (start = end + 1)', await res(src, wrap(edit(3, 2, ['new']))), ['one\ntwo\nnew\nthree\nfour'])
  check('04 xoá dòng (text rỗng)', await res(src, wrap(edit(2, 2, []))), ['one\nthree\nfour'])
  check('05 thay dòng 1', await res(src, wrap(edit(1, 1, ['ONE']))), ['ONE\ntwo\nthree\nfour'])
  check('06 file CRLF', await res('one\r\ntwo\r\nthree', wrap(edit(2, 2, ['a', 'b'], '\r\n')), { eol: '\r\n' }), ['one\r\na\r\nb\r\nthree'])
  check('07 thiếu ký tự xuống dòng đầu text -> mất 1 ký tự', await res(src, wrap(frame.range(2, 2), frame.text('TWO'), frame.doneEdit())), ['one\nWO\nthree\nfour'])
  check('08 thiếu model_info', await res(src, [...edit(2, 2, ['TWO']), frame.doneStream()]), 'không có model_info')
  check('09 is_multidiff_model = false', await res(src, [frame.modelInfo(false), ...edit(2, 2, ['TWO']), frame.doneStream()]), 'bị từ chối')
  check('10 thiếu should_remove_leading_eol', await res(src, wrap(frame.range(2, 2, false), frame.text('\nTWO'), frame.doneEdit())), 'ném lỗi: Multidiff edits always should have set shouldRemoveLeadingEol.')
  check('11 begin_edit đứng TRƯỚC edit đầu -> mất edit', await res(src, wrap(frame.beginEdit(), edit(2, 2, ['TWO']))), 'không có edit')
  check('12 hai edit, begin_edit ở giữa, số dòng edit 2 tính SAU edit 1', await res(src, wrap(edit(2, 2, ['a', 'b']), frame.beginEdit(), edit(5, 5, ['FOUR'])), { passes: 2 }), ['one\na\nb\nthree\nfour', 'one\na\nb\nthree\nFOUR'])
  check('13 text chung message với range -> text bị bỏ', await res(src, wrap(Buffer.concat([frame.text('\nTWO'), frame.range(2, 2)]), frame.doneEdit())), ['one\nthree\nfour'])
  check('14 stream kết thúc không có done_stream', await res(src, wrap(edit(2, 2, ['TWO'])).slice(0, -1)), ['one\nTWO\nthree\nfour'])
  check('15 stream rỗng = không gợi ý', await res(src, [frame.doneStream()]), 'không có model_info')
  const j = await run(src, [frame.modelInfo(true, true), ...edit(2, 2, ['TWO']), frame.jump('b.ts', 9, 'x', true), frame.doneStream()])
  check('16 cursor_prediction_target', [j.jump?.relativePath, j.jump?.lineNumberOneIndexed, j.jump?.shouldRetriggerCpp], ['b.ts', 9, true])
  const code = 'function add(a, b) {\n  return \n}'
  const fim = fimContext(code, { line: 1, column: 9 })
  check('17 FIM -> edit nguyên dòng', [fim.prefix, fim.suffix, ...await res(code, wrap(fim.toEdit('a + b;')))], ['function add(a, b) {\n  return ', '\n}', 'function add(a, b) {\n  return a + b;\n}'])
  const h = (await run(src, wrap(edit(2, 2, ['TWO'])))).sent
  check('18 field/header client tự thêm', [h.req.supportsCpt, h.req.supportsCrlfCpt, h.req.currentFile.relyOnFilesync, Object.keys(h.headers)], [true, true, false, ['X-Request-ID', 'X-Amzn-Trace-Id', 'x-fs-client-key']])
  console.log(failed ? `\n${failed} kịch bản sai` : '\nTất cả kịch bản khớp')
  process.exit(failed ? 1 : 0)
}
