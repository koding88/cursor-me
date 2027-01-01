# Cursor Tab: cách hoạt động và cách chuyển sang BYOK / chạy local

**Kết luận: làm được.** Có thể thay server Tab của Cursor bằng server cục bộ, không cần viết lại giao diện Tab. BYOK nghĩa là tự mang API key hoặc model của mình. Repo Cursor++ đã có sẵn phần chặn request, đăng nhập giả và cấu hình giả. Còn thiếu ba thứ:

1. Một rule chuyển hướng `aiserver.v1.AiService/StreamCpp` (request xin gợi ý).
2. Một handler đọc request, gọi model và trả đúng định dạng.
3. Vài trường trong cấu hình `CppConfig`.

Phần chưa ai đo là **chất lượng và độ trễ của model thay thế**. Báo cáo này chứng minh được giao thức, không chứng minh được gợi ý sẽ hay bằng Cursor.

## 0. Cách đọc báo cáo

| Nhãn | Nghĩa |
|---|---|
| **FACT** | Đọc trực tiếp trong mã, hoặc đã chạy thử |
| **INFERENCE** | Suy ra từ mã, chưa chạy |
| **UNKNOWN** | Snapshot không đủ dữ liệu để kết luận |
| **Ý KIẾN** | Đề xuất của em, không phải phát hiện |

Các bundle đã nén, có dòng dài hàng trăm nghìn ký tự, nên em trích theo **byte offset** (vị trí byte tính từ đầu file):

- `wb@N` = `app/out/vs/workbench/workbench.desktop.main.js`, dài 33.859.594 byte. Đây là renderer, tức cửa sổ soạn thảo.
- `al@N` = `app/extensions/cursor-always-local/dist/main.js`, dài 1.091.240 byte. Đây là extension có sẵn, lo phần gọi mạng. Bản này đã được Cursor++ vá.

Xem lại một vị trí bất kỳ:

```bash
python3 -c "d=open('app/out/vs/workbench/workbench.desktop.main.js','rb').read(); print(d[33071419:33071938].decode())"
```

"Cpp" trong mã là tên nội bộ của Tab (Copilot++), không phải ngôn ngữ C++.

**Đã chạy:** `poc/tab-byok/tab-protocol-check.mjs` trích parser thật của client, đưa vào các câu trả lời tự dựng, **18/18 kịch bản khớp** (`poc/tab-byok/ket-qua.txt`). Script không mở socket, dùng editor giả và bộ lọc heuristic giả.
**Chưa chạy:** Cursor thật, model thật, bắt gói mạng.

> Bổ sung 31/12/2026: lab mô phỏng **44/44 kịch bản** bằng code thật của client qua HTTP mock Connect, phân tích hạn mức Tab và model auto/fast: [tab-byok-mo-phong-han-muc-va-model.md](tab-byok-mo-phong-han-muc-va-model.md). Script: `poc/tab-byok/tab-scenario-lab.mjs`, kết quả: `poc/tab-byok/lab-result.txt`.

---

## 1. Luồng từ đầu đến cuối

![Đường đi của một yêu cầu gợi ý Tab](images/tab-byok/01-kien-truc-tab.svg)

Ví dụ đời thường: renderer là khách gọi món, `cursor-always-local` là người chạy bàn, StreamCpp là phiếu gọi món. Muốn đổi bếp, ta chỉ cần đổi nơi nhận phiếu và nấu đúng định dạng món.

### 1.1. Kích hoạt (FACT)

| Nội dung | Bằng chứng |
|---|---|
| Nguồn kích hoạt: gõ phím, đổi dòng, lỗi linter, gợi ý tham số, gợi ý LSP, đổi editor, dự đoán con trỏ, gọi thủ công | wb@33040000–33056000 |
| Hàm khởi động | `fireCppSuggestionFromTrigger` wb@33052736 |
| Tối đa 6 request cùng lúc; vượt thì huỷ cái cũ nhất | `maxConcurrentCppRequests=6` wb@33017994 |
| Ngưng tự gợi ý khi 60 giây không sửa gì | `isUserReadingCode` wb@33044963 |
| Ngưng khi đã bỏ hơn 20 gợi ý kể từ lần nhận cuối; server đổi được ngưỡng này | `hasRejectedTooManySuggestions` wb@33044790 |
| Bỏ qua file trên 5.000.000 ký tự | `j0s=5e6` wb@33013310 |

### 1.2. Gộp phím (debounce) (FACT)

Debounce là chờ một chút để nhiều phím gõ liền chỉ sinh một request.

- Khi **không có** config, client dùng mặc định 25 ms và 60 ms (wb@33013292).
- Khi **có** config, client lấy `clientDebounceDurationMillis` và `globalDebounceDurationMillis` (`getNewDebounceDurations` wb@33026304).
- Stub hiện tại của Cursor++ không đặt hai trường này. Giá trị thành 0, và `shouldDebounce` (wb@7693633) khi đó không chặn request nào.

**Việc cần làm:** đặt hai trường này trong stub. Nếu không, mỗi phím có thể sinh một lần chạy model.

### 1.3. Gom ngữ cảnh (FACT)

- `getPartialCppRequest` wb@33061467 gom file hiện tại, lỗi linter, lịch sử sửa và file khác.
- `getStream` wb@33070009 thêm tên model, gợi ý LSP, tham số hàm, `workspaceId` và mốc giờ. Request được tạo tại wb@33071419.
- Hook `beforeTabFileRead` có thể chặn việc gửi file (wb@33069245).
- File từ 50.000 ký tự chỉ giữ ±300 dòng quanh con trỏ (`sm_=5e4,wtn=300` wb@33014162, `truncateCurrentFile` wb@33018060). Các dòng khác thành dòng trắng để giữ nguyên số dòng.

### 1.4. Vận chuyển (FACT)

`streamCpp` ở al@1006127 đặt `supportsCpt` và `supportsCrlfCpt` thành true, rồi gửi kèm các header `X-Request-ID`, `X-Amzn-Trace-Id`, `x-fs-client-key`.

| Điểm | Giá trị | Bằng chứng |
|---|---|---|
| Kiểu RPC | Server streaming (`kind:1`): một request, nhiều message trả về. **Không phải bidi** (hai chiều) | al@953855 |
| Tuyến | StreamCpp → `geoCppTransport` | al@740999 |
| Mã hoá | Giao thức Connect, protobuf nhị phân, gzip | `useBinaryFormat:!0`; gzip al~705600; `application/connect+proto` al@410884 |
| Host gốc | api4 (geoCpp và cppConfig), api3 (telemetry), api2 (backend) | wb@7682482 |
| Khi tắt HTTP/2 | api4, api3… bị đổi thành `api2.cursor.sh` | al@704622–705343 |

**Đính chính tài liệu cũ:** `docs/cursor-endpoints-bao-cao.md` nói StreamCpp đi api4. Điều đó chỉ đúng khi HTTP/2 bật. Cursor++ trả `http2Config: FORCE_ALL_DISABLED` (`src/Cursor++/server/handlers/server/config.ts:34`), nên Tab đi HTTP/1.1 qua api2. Đây là điều kiện để router bắt được, vì router không chặn HTTP/2 mà chỉ cảnh báo (`installer/src/node-http11-router.js:139-153`).

### 1.5. Phía server (UNKNOWN)

Snapshot không có mã server của Cursor. Vì vậy **không biết** trọng số model, prompt thật, có dùng FIM hay không, và cache phía server. FIM (fill-in-the-middle) là kiểu model điền phần giữa khi biết phần trước và phần sau con trỏ.

### 1.6. Nhận và hiển thị (FACT)

- Extension dồn message vào buffer. Renderer gọi `flushCpp` (al@1013472) mỗi 5 ms (wb@33095398).
- Stream quá 10 giây báo lỗi "stream took too long" (al@1013728).
- `handleStreamOutput` (wb@33072890) gom **trọn edit đầu tiên** rồi mới hiện. Text không chạy dần từng chữ, nên cần tối ưu thời gian ra trọn edit, không chỉ token đầu tiên.
- `isValidCppCase` (wb@33007493) bỏ các edit không đổi gì, chỉ đổi khoảng trắng, hoặc vi phạm heuristic do server bật.

### 1.7. Nhận, bỏ và telemetry (FACT)

- `makeChangesOnAcceptCppSuggestion` wb@33084667 áp thay đổi, sau đó hook `afterTabFileEdit` chạy trên máy.
- `recordCppFate` wb@7703658 gửi ACCEPT, REJECT hoặc PARTIAL_ACCEPT. Cursor++ đã trả `{}` cho RPC này.
- `CppAppend` là telemetry riêng, chứa thay đổi văn bản và sự kiện phiên. `appendCppTelem` (al@1003886) thoát ngay nếu privacy mode bật.

---

## 2. Endpoint, message và trường dữ liệu

### 2.1. Danh sách endpoint

"Có rule" nghĩa là nằm trong danh sách chuyển hướng `src/Cursor++/server/data/defaults.ts:63-66`, bản sao ở `installer/src/defaults.js:65-68`.

| RPC | Vai trò | Cursor++ hiện tại |
|---|---|---|
| `AiService/StreamCpp` | Xin gợi ý | **Không rule, không handler → ra server Cursor** |
| `AiService/CppConfig` | Bật/tắt, debounce, heuristic | Có rule; stub 3 trường |
| `CppService/AvailableModels` | Danh sách model Tab | Có rule; trả `fast` |
| `CppService/RecordCppFate` | Kết cục gợi ý | Có rule; trả `{}` |
| `AiService/CppEditHistoryStatus` | Cho phép telemetry sửa file | Có rule; trả `on: true` |
| `AiService/CppAppend` | Gửi telemetry sửa file | **Không rule** |
| `FileSyncService/*` | Đồng bộ cả file để request nhỏ hơn | Có rule; trả tắt |
| `StreamHoldCpp`, `RefreshTabContext`, `StreamNextCursorPrediction`, `GetCppEditClassification`, `MarkCppForEval`, `AddTabRequestToEval`, `IsCursorPredictionEnabled`, `ShouldTurnOnCppOnboarding` | Có khai báo | Không tìm thấy chỗ gọi trong các bundle đã tìm |

Dòng cuối không chứng minh các RPC đó không bao giờ được gọi: snapshot thiếu bundle của cửa sổ agent.

### 2.2. `StreamCppRequest` (wb@4098647) — 29 trường

| Số | Trường | Client này gửi gì |
|---|---|---|
| 1 | `current_file` | Có, xem 2.3 |
| 3 | `model_name` | Có khi chọn model cụ thể; vắng khi chọn "auto (default)" |
| 4 | `linter_errors` | Khi có lỗi |
| 7 | `file_diff_histories` | Có, lịch sử sửa theo file |
| 14 | `parameter_hints` | Khi có |
| 16 | `cpp_intent_info.source` | Có, nguồn kích hoạt |
| 18 | `workspace_id` | Có |
| 19 | `additional_files` | Chỉ khi `enable_rvf_tracking` bật |
| 20 | `control_token` | QUIET, LOUD, OP; gọi thủ công là OP |
| 21, 23, 24, 25 | `client_time`, `time_since_request_start`, `time_at_request_send`, `client_timezone_offset` | Có |
| 26 | `lsp_suggested_items` | Khi config cho phép đuôi file |
| 27, 28 | `supports_cpt`, `supports_crlf_cpt` | true |
| 6, 11 | `give_debug_output`, `is_debug` | Theo chế độ debug |
| 22 | `filesync_updates` | Khi FileSync bật |
| 2, 5, 8, 9, 13, 15, 29 | `diff_history`, `diff_history_keys`, `merged_diff_histories`, `block_diff_patches`, `context_items`, `lsp_contexts`, `code_results` | **Mảng rỗng** |
| 10, 12, 17 | `is_nightly`, `immediately_ack`, `enable_more_context` | Không thấy được gán ở chỗ tạo request |

### 2.3. `CurrentFileInfo` (wb@3060611) — phần Tab dùng

`relative_workspace_path`=1, `contents`=2, `cursor_position`=3 (dòng và cột **đếm từ 0**), `language_id`=5 (**gửi chuỗi rỗng**, server phải đoán theo đuôi file), `file_version`=14, `cell_start_lines`=15, `sha_256_hash`=17, `rely_on_filesync`=18, `workspace_root_path`=19 (**đường dẫn tuyệt đối**), `line_ending`=20.

### 2.4. Các message phụ

- `CppFileDiffHistory` wb@4108750: `file_name`=1, `diff_history`=2, `diff_history_timestamps`=3. Mỗi dòng diff có dạng `12+|text`, `12-|text` hoặc `12 |text`. Tối đa 90 mẩu, mỗi mẩu tối đa 40 dòng, mỗi dòng cắt ở 600 ký tự (class `kb` al@929467).
- `AdditionalFile` wb@4107207: `relative_workspace_path`=1, `is_open`=2, `visible_range_content`=3, `last_viewed_at`=4, `start_line_number_one_indexed`=5, `visible_ranges`=6.

### 2.5. `StreamCppResponse` (wb@4100682) — 17 trường

| Số | Trường | Ý nghĩa với client |
|---|---|---|
| 1 | `text` | Mẩu nội dung thay thế |
| 4 | `done_stream` | Hết; có thể bỏ |
| 11 | `range_to_replace` | Dòng đầu (1) và dòng cuối (2), **đếm từ 1**, gồm cả dòng cuối |
| 12 | `cursor_prediction_target` | Nhảy tới: file=1, dòng=2, nội dung mong đợi=3, có gọi Tab tiếp=4 |
| 13 | `done_edit` | Xong một edit |
| 14 | `model_info` | `is_fused_cursor_prediction_model`=1, `is_multidiff_model`=2 |
| 15 | `begin_edit` | Vách ngăn **giữa** hai edit |
| 16 | `should_remove_leading_eol` | Phải là true |
| 17 | `binding_id` | Mã gắn với gợi ý |
| 2, 3 | `suggestion_start_line`, `suggestion_confidence` | Handler mới không cần gửi |
| 5–10 | `debug_*` | Chỉ để debug |

### 2.6. Thứ tự message bắt buộc (FACT, đã chạy PoC)

![Thứ tự message trong stream StreamCpp](images/tab-byok/04-doan-tau-phan-hoi.svg)

| Quy tắc | Nếu sai | Kịch bản |
|---|---|---|
| `model_info` đứng đầu, `is_multidiff_model=true` | Bị từ chối | 08, 09 |
| `should_remove_leading_eol=true` | Client ném lỗi | 10 |
| `text` mở đầu bằng một `\n` | Mất ký tự đầu | 07 |
| Không gộp `text` với `range_to_replace` | Text bị bỏ, dòng cũ có thể **bị xoá** | 13 |
| `begin_edit` chỉ đặt giữa hai edit | Mất edit | 11 |
| Số dòng của edit 2 tính **sau** khi áp edit 1 | Sửa nhầm dòng | 12 |

Mẹo dựng edit: chèn trước dòng N dùng `start=N, end=N-1` (03); text rỗng là xoá (04); file CRLF nối dòng bằng `\r\n` (06); stream rỗng là "không có gợi ý" (15).

### 2.7. `CppConfigResponse` (wb@4102467) — trường đáng quan tâm

`is_on`=5, `is_ghost_text`=6, `should_let_user_enable_cpp_even_if_not_pro`=7, `heuristics`=8, `enable_rvf_tracking`=10, `global_debounce_duration_millis`=11, `client_debounce_duration_millis`=12, `enable_filesync_debounce_skipping`=16, `geo_cpp_backend_url`=18, `is_fused_cursor_prediction_model`=20, `include_unchanged_lines`=21, `should_fetch_rvf_text`=22, `max_number_of_cleared_suggestions_since_last_accept`=23, `suggestion_hint_config`=24.

Client tải lại config khi bản cũ quá 60 giây (wb@33097632). Không nên dựa vào `geo_cpp_backend_url`: `setGeoCppBackendUrl` (wb@7873150) quay về api4 nếu URL không qua bước kiểm tra. **UNKNOWN:** bước đó có chấp nhận localhost hay không, vì chưa tìm thấy thân hàm.

---

## 3. Model, ngữ cảnh và quyền riêng tư

### 3.1. Ai chọn model?

- **FACT:** người dùng chọn `cppModel` trong danh sách do server trả. "auto (default)" (wb@763791) làm client bỏ `model_name`. Tên `fast` là do stub Cursor++ đặt.
- **INFERENCE:** server quyết định model thật, vì client chỉ gửi một chuỗi tên.
- **UNKNOWN:** model thật đằng sau các tên đó.

### 3.2. Dữ liệu nào rời máy?

![Dữ liệu trong gói StreamCpp](images/tab-byok/02-ban-do-du-lieu-rieng-tu.svg)

- **StreamCpp gửi mã nguồn dù privacy mode bật.** Trong hàm `streamCpp`, chỉ chế độ private inference làm nó thoát sớm. Với Cursor++ hiện tại, request này **vẫn đi tới server Cursor**.
- Không thấy bước che mật khẩu hay API key cho StreamCpp. Khoá viết thẳng trong file `.ts` sẽ nằm trong payload.
- Privacy mode quyết định `CppAppend`. Cursor++ trả `NO_TRAINING` (`DashboardService.ts:134`), client hiểu là privacy bật (`fqu`), nên đường này **bình thường không gửi**.
- Đó chỉ là một lớp chặn. `CppEditHistoryStatus` đang trả `on: true` và `CppAppend` không có rule. Nếu privacy mode bị đọc thành tắt, dữ liệu có đường ra. **Nên trả `on: false` và thêm rule cho `CppAppend`.**

### 3.3. Cache

- Client cache lịch sử sửa và file đã cắt (`cachedDiffHistories`, `truncationCache`), và giữ phần stream còn lại cho edit kế tiếp (`multidiffRestStreams`).
- Cache phía server: UNKNOWN.

---

## 4. Phương án BYOK / local

![Bốn phương án BYOK cho Tab](images/tab-byok/03-phuong-an-byok.svg)

| | Cách làm | Ưu | Nhược | Khuyến nghị |
|---|---|---|---|---|
| **A** | Dịch StreamCpp sang API FIM đám mây | Máy yếu vẫn chạy | Mã rời máy, tốn phí, phụ thuộc mạng | Tuỳ chọn |
| **B** | Dịch StreamCpp sang FIM local | Mã ở lại máy, offline | Tốn RAM/GPU, chỉ điền tại con trỏ | **Làm trước** |
| **C** | Local trước, đám mây khi cần | Linh hoạt | Hai đường phải thử, khó đoán | Sau A và B |
| **D** | Model chuyên sửa mã | Gần Tab gốc nhất: sửa giữa dòng, nhảy | Chất lượng phải tự đo | Nghiên cứu tiếp |

A và B dùng chung phần lớn mã, chỉ khác lớp gọi model.

### 4.1. Framing và HTTP

- URL gốc: `POST https://api2.cursor.sh/aiserver.v1.AiService/StreamCpp`. Router đổi sang server cục bộ `http://<host>:<port>`.
- Mỗi message trong stream Connect gồm 1 byte cờ, 4 byte độ dài (big-endian), rồi protobuf. Khung cuối có cờ `0x02` và chứa JSON. Cursor++ đã dùng Fastify với `fastifyConnectPlugin` (`src/Cursor++/server/index.ts:333`), nên **không phải tự viết lớp này**.
- Không cần HTTP/2 hay bidi.
- INFERENCE: router và Fastify chuyển từng khung ngay, không gom lại. Kịch bản T03 kiểm tra điều này.

### 4.2. Những chỗ phải sửa

1. Thêm vào **cả hai** danh sách `defaults.ts` và `installer/src/defaults.js`, cùng thứ tự vì có test so sánh: `aiserver.v1.AiService/StreamCpp` và `aiserver.v1.AiService/CppAppend`.
2. Trong `src/Cursor++/server/services/core/AiService.ts`:

```ts
cppConfig: async () => ({
  isOn: true, isGhostText: true, shouldLetUserEnableCppEvenIfNotPro: true,
  clientDebounceDurationMillis: 60,    // Ý KIẾN: điểm bắt đầu, chỉnh sau khi đo
  globalDebounceDurationMillis: 120,
  enableRvfTracking: false,            // bật khi prompt đã dùng file khác
  isFusedCursorPredictionModel: false, // bật khi làm phương án D
}),
cppEditHistoryStatus: async () => ({ on: false, onlyIfExplicit: true }),
cppAppend: async () => ({}),
```

3. Handler, bản khung chưa biên dịch:

```ts
async *streamCpp(req, ctx) {
  const file = req.currentFile
  if (!file?.cursorPosition) return
  const eol = file.lineEnding || (file.contents.includes('\r\n') ? '\r\n' : '\n')
  const { line, column } = file.cursorPosition              // đếm từ 0
  const lines = file.contents.split(eol)
  const current = lines[line] ?? ''
  const head = current.slice(0, column), tail = current.slice(column)

  const middle = await completeFim({
    prefix: [...lines.slice(0, line), head].join(eol),
    suffix: [tail, ...lines.slice(line + 1)].join(eol),
    path: file.relativeWorkspacePath,
    signal: ctx.signal,                                     // client huỷ thì model phải dừng
  })
  if (!middle.trim() || ctx.signal.aborted) return          // stream rỗng = không gợi ý

  yield { modelInfo: { isFusedCursorPredictionModel: false, isMultidiffModel: true } }
  yield { rangeToReplace: { startLineNumber: line + 1, endLineNumberInclusive: line + 1 },
          shouldRemoveLeadingEol: true }
  yield { text: '\n' + (head + middle + tail).split(/\r?\n/).join(eol) }
  yield { doneEdit: true }
  yield { doneStream: true }
}
```

Bản thật cần bỏ vùng dòng trắng do client cắt file lớn (mẫu: `fimContext` trong PoC) và giới hạn độ dài prompt.

### 4.3. Dựng prompt

Ý KIẾN, từ dễ tới khó:

1. **Prefix + suffix** của file hiện tại. Đủ cho bản đầu.
2. **Lịch sử sửa gần nhất**: đặt vài mẩu `file_diff_histories` dưới dạng comment trước prefix. Giúp model lặp lại một kiểu sửa.
3. **File khác**: bật `enableRvfTracking`, chỉ lấy vài đoạn mới xem.
4. **Lỗi linter**: hợp với phương án D hơn FIM.

Sau khi model trả lời: cắt phần trùng với suffix, giới hạn số dòng, bỏ kết quả rỗng.

FIM thuần **không** sửa được chữ đã có trước con trỏ, không đổi tên biến ở nhiều dòng, không nhảy sang chỗ khác. Muốn vậy cần D: model trả lại đoạn mã đã sửa, handler so khác biệt rồi phát nhiều edit theo mục 2.6.

### 4.4. Model gợi ý (Ý KIẾN)

Dựa trên kiến thức nền. Em không dùng mạng, nên phiên bản, giấy phép và giá **cần kiểm tra lại**.

| Model | Dùng cho | Lưu ý |
|---|---|---|
| Qwen2.5-Coder 1.5B / 3B / 7B (bản base) | B | Lựa chọn đầu tiên; thử bản nhỏ trước vì Tab cần nhanh |
| DeepSeek-Coder bản nhỏ | B | Token FIM khác Qwen, cần template riêng |
| Codestral | A | Có API FIM riêng; đọc kỹ giấy phép nếu tự chạy |
| Model chuyên "next edit" | D | Phải khảo sát và đo riêng |

Cách chạy: llama.cpp có endpoint `/infill`; Ollama nhận `suffix` trong `/api/generate`; vLLM thường dùng completion với token FIM tự ghép. Không nên dùng model chat lớn cho mỗi phím gõ: chậm và hay trả lời kèm giải thích.

UNKNOWN: lớp provider hiện có trong `handlers/llm`. Tìm `fim`, `infill`, `/completions` chỉ ra chat completions, nên có khả năng phải viết adapter FIM mới.

### 4.5. Ngân sách độ trễ (Ý KIẾN: mục tiêu, không phải số đo)

| Chặng | Mục tiêu |
|---|---|
| Debounce | 60–120 ms |
| Router, giải mã, dựng prompt | dưới 20 ms |
| Model ra **trọn** edit | dưới 300 ms |
| Client hỏi buffer | tối đa khoảng 5 ms (FACT) |
| **Tổng** | dưới khoảng 450 ms |

Cách giữ mục tiêu: giới hạn số token ra, dừng sớm ở cuối khối, tái dùng cache prompt của engine, huỷ request cũ ngay.

### 4.6. Telemetry cục bộ

`RecordCppFate` có `request_id`, `fate` và `extension`. Ghép với `X-Request-ID` của StreamCpp là tính được tỉ lệ nhận theo model mà không gửi gì ra ngoài. Log nên chỉ ghi độ dài và thời gian, không ghi nội dung file.

---

## 5. Kịch bản kiểm thử

### 5.1. Tự động

| Mã | Kiểm tra | Đạt khi |
|---|---|---|
| T01 | `node poc/tab-byok/tab-protocol-check.mjs` | 18 dòng PASS, exit 0 (**đã đạt**) |
| T02 | `defaultsRedirect.test.ts` sau khi thêm rule | Hai danh sách giống nhau, có StreamCpp |
| T03 | Gọi handler qua HTTP/1.1, model giả trả từng phần | Khung đến dần, giải mã đúng thứ tự |
| T04 | Unit test: dòng 1, cuối file, CRLF, file rỗng, tiếng Việt, emoji | Áp edit ra đúng nội dung mong đợi |
| T05 | Huỷ request giữa chừng | Model giả nhận tín hiệu huỷ |
| T06 | Model lỗi, timeout, trả rỗng | Stream kết thúc sạch, không ném lỗi ra editor |

### 5.2. Thủ công trong Cursor

| Mã | Cách làm | Đạt khi | Trượt khi |
|---|---|---|---|
| M01 Một dòng | Gõ `return ` trong hàm cộng | Gợi ý hiện, Tab chèn đúng | Mất chữ đầu hoặc trùng đuôi dòng |
| M02 Nhiều dòng | Gõ đầu một hàm mới | Cả khối hiện, thụt lề đúng | Dòng cuối bị nhân đôi |
| M03 Giữa dòng | Đặt con trỏ trong lời gọi hàm | Phần sau con trỏ còn nguyên | Đuôi dòng mất |
| M04 Đổi tên | Đổi tên biến ở một chỗ | B: không gợi ý sai. D: gợi ý chỗ còn lại | Sửa nhầm dòng |
| M05 Khác file | Sửa type ở file A, sang file B | Với D: gợi ý theo type mới | Request thiếu lịch sử sửa của A |
| M06 Offline | Tắt mạng ngoài, giữ localhost | Tab vẫn chạy (B) | Tab im lặng |
| M07 DNS giả | Trỏ `*.cursor.sh` về địa chỉ chết | Tab vẫn chạy; ghi lại host còn bị gọi | Tab phụ thuộc host đó |
| M08 Bắt gói | Theo dõi kết nối khi gõ 5 phút | Không có StreamCpp hay CppAppend ra ngoài | Có một request là trượt |
| M09 Lộ dữ liệu | Đặt chuỗi `CANARY_7F3A` trong file, tìm trong payload ra ngoài đã giải mã | 0 kết quả | Có kết quả |
| M10 Đổi model | Chọn model khác trong Settings | Log server thấy `model_name` mới | Vẫn tên cũ |
| M11 Model chết | Tắt engine khi đang gõ | Editor mượt, Tab im; bật lại thì chạy | Treo hoặc báo lỗi liên tục |
| M12 Độ trễ | Ghi 200 request | p50 và p95 đạt mục 4.5 | p95 vượt xa mục tiêu |

Với M09, TLS và gzip che nội dung: tìm chuỗi trên gói thô mà không thấy **không** chứng minh được gì. Phải ghi log tại router hoặc giải mã trước.

---

## 6. Lộ trình và rủi ro

Cột thời gian là thời gian **em (agent)** viết mã và chạy test tự động nếu anh giao tiếp trong repo này. Đây là ước lượng thô theo lượng mã cần viết. Nó không gồm tải model, thời gian anh thử trong Cursor và số vòng chỉnh chất lượng, vì em không có căn cứ để đoán các phần đó.

| Bước | Kết quả | Thời gian của em | Điều kiện qua bước |
|---|---|---|---|
| 0. Thông đường | Rule, stub, handler trả một edit cố định | khoảng 3–5 phút | T02, T03; anh thấy gợi ý cố định trong Cursor |
| 1. FIM local (B) | Adapter, prompt, cắt trùng, huỷ | khoảng 5–10 phút | T04–T06, M01–M03, M06 |
| 2. Đo và riêng tư | Log độ trễ, tỉ lệ nhận, chặn CppAppend | khoảng 3–6 phút | M08, M09, M12 |
| 3. API đám mây (A) | Thêm adapter | khoảng 3–5 phút | M10, M11 |
| 4. Lai (C) | Luật chọn đường | khoảng 3–5 phút | Test từng luật |
| 5. Edit model (D) | Prompt, diff, nhiều edit, nhảy | khoảng 10–15 phút cho bản thử đầu | M04, M05; chất lượng phải đo nhiều vòng |

**Nên dừng đánh giá sau bước 2.** Nếu độ trễ hoặc tỉ lệ nhận kém thì đổi model trước khi viết thêm tính năng.

| Rủi ro | Hậu quả | Cách giảm |
|---|---|---|
| Model local chậm | Gợi ý đến khi đã gõ tiếp | Model nhỏ, giới hạn token, huỷ sớm |
| Chất lượng dưới Tab gốc | Người dùng tắt Tab | Đo tỉ lệ nhận; thử D |
| Cursor cập nhật giao thức | Tab im hoặc lỗi | Chạy lại T01 trên mỗi bản mới |
| HTTP/2 bật lại | Request vòng qua router ra ngoài | Giữ `FORCE_ALL_DISABLED`; M08 |
| Handler tính sai dòng | Sửa hỏng mã của người dùng | T04 |

---

## 7. Phụ thuộc server Cursor và đăng nhập

| Phụ thuộc | Tab cần không | Cách bỏ | Hiện trạng |
|---|---|---|---|
| StreamCpp | Có | Rule + handler | **Chưa** |
| CppConfig | Có | Stub | Có, cần thêm debounce |
| AvailableModels | Có, để chọn model | Stub | Có |
| RecordCppFate | Không | Stub hoặc ghi cục bộ | Có |
| CppEditHistoryStatus / CppAppend | Không | `on:false` + rule | **Chưa đủ** |
| FileSync | Không | Trả tắt; client gửi nội dung file | Có |
| ServerConfig | Có, để ép HTTP/1.1 | Stub | Có |
| GetUserPrivacyMode | Gián tiếp | Stub `NO_TRAINING` | Có |
| Đăng nhập | Client bắt buộc có token | `/auth/poll` giả | Có |
| Gói Pro | Không, nếu config cho phép | `shouldLetUserEnableCppEvenIfNotPro` | Có |

**Bỏ đăng nhập được không?**

- **Bỏ tài khoản Cursor thật: được, theo mã đã đọc.** Cổng Tab `isAllowedCpp` (wb@33027430) đưa kết quả `isAuthenticated()` (wb@31065551) vào `XVu` (wb@5772174). `isAuthenticated()` chỉ cần access token và refresh token không rỗng. Cursor++ đã tạo token giả ở `/auth/poll` (`src/Cursor++/server/index.ts:72-87`). Chưa thử trên máy sạch.
- **Bỏ hẳn trạng thái đăng nhập: không, nếu không vá renderer.** Không có token thì Tab không chạy.

**Không bật private inference để làm BYOK.** Tên nghe hợp nhưng nó tắt hẳn Tab (al@994370, al@1006127, `d1` wb@7659826).

## 8. Những điều chưa biết

- Model, prompt và cache thật của Cursor.
- Tab trong cửa sổ agent, vì snapshot thiếu bundle đó.
- Bộ kiểm tra `geo_cpp_backend_url` có nhận localhost không.
- Privacy mode có giá trị gì trong khoảng ngắn trước khi client tải xong cấu hình.
- Tốc độ và tỉ lệ nhận của mọi model đề xuất trên máy anh.
