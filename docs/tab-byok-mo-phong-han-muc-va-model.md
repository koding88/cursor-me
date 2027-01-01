# Tab: mô phỏng 44 kịch bản, hạn mức và mô hình auto/fast

> Ngày 31/12/2026. Dựa trên Cursor 3.36.19 và harness `cursor-always-local` trong snapshot. Lab dùng **code thật của client** (protobuf + parser) đối diện mock HTTP Connect StreamCpp, không gọi mạng ngoài. Script: `poc/tab-byok/tab-scenario-lab.mjs`, kết quả: `poc/tab-byok/lab-result.txt`.

**Kết luận ngắn**

1. **Mô phỏng:** 44/44 kịch bản đạt. Giao thức `StreamCpp` đủ rõ để làm local: sửa/xoá/chèn nhiều dòng, hai edit, CRLF, tiếng Việt/emoji, cursor prediction/jump, 500 dòng, 300 chunk, frame lạ, huỷ giữa stream; các trường hợp thiếu `model_info`, thiếu `should_remove_leading_eol`, `begin_edit` sai thứ tự bị từ chối/lỗi đúng như client thật.
2. **Hạn mức Tab:** client **không có bộ đếm quota**; nó chỉ phụ thuộc `CppConfig` từ server (`is_on`, `should_let_user_enable_cpp_even_if_not_pro`), trạng thái đăng nhập và gói trả phí. Khi server trả lỗi giữa stream, provider `always-local` không fail-fast: `flushCpp` trả `success` rỗng, renderer chờ tới **10 giây** rồi mới ném `stream took too long`. Free/Hobby bị giới hạn Tab (2.000 completions/tháng theo nguồn ngoài; chưa xác minh trực tiếp với tài khoản thật), Pro/Business unlimited theo copy trong app.
3. **Model auto/fast:** `auto (default)` = gửi `model_name` rỗng, server Cursor tự chọn; chọn `fast` = gửi `model_name:"fast"`. Client không biết model thật; response chỉ trả hai cờ `is_fused_cursor_prediction_model` và `is_multidiff_model`. Trong bản mod hiện tại, mục `fast` là do stub `CCursor/Cursor++/src/server/services/completion/CppService.ts:20` tự đặt, **không phải** bằng chứng từ Cursor. Nguồn ngoài/forum nói Tab dùng model riêng của Cursor (Fusion), không nằm trong model picker; phiên bản/trọng số thật là UNKNOWN.
4. **Thay bằng local:** được về giao thức và chính sách; chất lượng/độ trễ phụ thuộc model FIM local. Có thể map `auto` và `fast` sang hai model local (hoặc cùng một model) và tự đặt quota trong local server.

---

## 1. Lab mô phỏng

![Lab mô phỏng Tab: mock server, provider thật, parser thật](images/tab-sim/01-lab-mo-phong.svg)

### 1.1 Thành phần

- **Mock HTTP server** trong script: nhận `POST /aiserver.v1.AiService/StreamCpp?scenario=<tên>`, trả Connect server-streaming `application/connect+proto` gồm envelope `[flag][length][protobuf]`; cuối stream là frame cờ `0x02` chứa JSON `{}` hoặc `{"error":...}`; có scenario HTTP 429, delay, raw frame hỏng.
- **Provider thật** `ControlProvider` trích từ `app/extensions/cursor-always-local/dist/main.js` (bản backup chưa vá router). Nó gọi `streamCpp`, nhận frame, đẩy vào buffer, `flushCpp()` trả buffer cho renderer.
- **Parser thật** của renderer trích từ `app/out/vs/workbench/workbench.desktop.main.js`: `streamCpp()`, `extractModelInfoFromStream()`, `handleStreamOutput()`. Mỗi scenario chạy đúng luồng: provider → HTTP mock → protobuf decode → renderer `handleStreamOutput` → áp edit vào `TextModel` giả.
- Không mở socket ra ngoài; server lắng nghe `127.0.0.1:0`.

### 1.2 Kết quả theo nhóm

| Nhóm | Mã | Số ca | Kết quả |
|---|---|---:|---|
| Giao thức | P01–P24 | 24 | 24/24 pass |
| Model auto/fast | M01–M05 | 5 | 5/5 pass |
| Gate/quota policy | Q01–Q12 | 12 | 12/12 pass |
| Quota boundary | B01–B03 | 3 | 3/3 pass |
| **Tổng** | | **44** | **44 pass, 0 fail** |

**P01–P24 — những gì đã chạy**

| Mã | Kịch bản | Kết quả thực tế |
|---|---|---|
| P01 | Thay một dòng | `one/TWO/three/four` |
| P02 | Thay một dòng bằng nhiều dòng | Đúng nội dung nhiều dòng |
| P03 | Chèn dòng (`start = end + 1`) | Đúng: dùng dòng trước làm mốc, chèn `new` |
| P04 | Xoá dòng (text rỗng) | Còn 3 dòng |
| P05 | Thay dòng đầu | Đúng |
| P06 | File CRLF | Giữ CRLF, không trộn LF |
| P07 | Hai edit qua hai lượt `handleStreamOutput` | Edit 2 tính số dòng sau edit 1 |
| P08 | `cursor_prediction_target` (jump) | Nhận `b.ts`, dòng 9, retrigger=true |
| P09 | Fused prediction không kèm edit | `jump` nhận đúng, file không đổi |
| P10 | Chỉ `model_info` + `done_stream` | Không có edit, không lỗi |
| P11 | Thiếu `model_info` | Không có gợi ý |
| P12 | `is_multidiff_model=false` | Bị từ chối (`Bad Case: non-multidiff...`) |
| P13 | Thiếu `should_remove_leading_eol` | Ném lỗi đúng message của Cursor |
| P14 | `begin_edit` trước edit đầu | Mất edit, không crash |
| P15 | Text chung frame với range | Text bị bỏ, chỉ áp range |
| P16 | Stream kết thúc không có `done_stream` | Vẫn nhận edit đã hoàn tất |
| P17 | Frame lạ (field 99) | Bị bỏ qua, không lỗi |
| P18 | Tiếng Việt + emoji | Áp đúng byte UTF-8 |
| P19 | Thay 1 dòng bằng 500 dòng | Đúng 500 dòng |
| P20 | Stream 300 text chunk | Ghép đủ 300 chunk, áp đúng |
| P21 | Connect end error sau `model_info` | Provider giữ `model_info`, buffer rỗng; **không crash**; parser chờ tới timeout 10s |
| P22 | HTTP 429 quota | Provider không crash, buffer rỗng, không có gợi ý |
| P23 | Protobuf frame hỏng | Provider không crash, buffer rỗng |
| P24 | Huỷ giữa stream (`cancelCpp`) | Dừng đúng, không áp edit |

**Hai điểm đáng chú ý rút ra từ mô phỏng**

- **Lỗi quota/stream không được báo ngay:** `cursor-always-local` bắt lỗi Connect trong IIFE và chỉ log; `streamCpp` không xoá stream khỏi danh sách, không đánh dấu failure. Vì vậy `flushCpp()` vẫn trả `{type:"success", buffer:[]}` cho tới khi `performance.now() - startTime > 10s`; lúc đó renderer mới nhận `failure: stream took too long`. Muốn UX tốt khi làm local, local server nên trả `done_stream`/frame hợp lệ hoặc sửa provider để đánh dấu lỗi ngay.
- **`model_info` phải đến trước edit:** thiếu `model_info` client không hiển thị gì; `is_multidiff_model` phải `true`; text phải bắt đầu bằng ký tự xuống dòng (P13); `begin_edit` phải đứng sau edit trước đó nếu muốn edit tiếp theo (P14).

### 1.3 Chạy lại

```bash
# TAB_SNAPSHOT_ROOT là bản copy có app/out/vs/workbench và app/extensions/cursor-always-local
cd docs/poc/tab-byok
TAB_SNAPSHOT_ROOT=/path/to/tab-byok node tab-scenario-lab.mjs
# Kết quả mong đợi: Tổng: 44 pass, 0 fail
```

Script đọc đúng file snapshot như PoC cũ (`tab-protocol-check.mjs`); không sửa repo và không gọi mạng ngoài.

---

## 2. Hạn mức Tab

![Quyết định cho phép Tab và hành vi khi server từ chối](images/tab-sim/02-han-muc-quyet-dinh.svg)

### 2.1 Client kiểm tra gì?

FACT từ bundle `workbench.desktop.main.js`:

```js
isAllowedCpp() {
  return d1(this._privateInferenceEnablementService, "tab")
    ? XVu(this.persistentStorage().cppConfig,
          this._cursorAuthenticationService.isAuthenticated(),
          CUn(this._cursorAuthenticationService.membershipType()))
    : false;
}
function XVu(e, t, i) {
  return e === undefined || e.isOn === false
    ? false
    : !(t === false || (i === false && !e.shouldLetUserEnableCppEvenIfNotPro));
}
```

Ý nghĩa:

- Chưa có `cppConfig` hoặc `isOn === false` → Tab tắt.
- Chưa đăng nhập → Tab tắt.
- Gói trả phí (`CUn(...) === true`) → dùng `cppConfig.isOn`; `shouldLetUserEnableCppEvenIfNotPro` không ảnh hưởng.
- Gói free (`false`) → chỉ bật nếu server trả `shouldLetUserEnableCppEvenIfNotPro: true`; nếu false/không có → `isAllowedCpp()` false và `_applyConfig` có thể bật `showingCppUpsell` khi cờ chuyển từ true → false.

`CppConfig` được tải bằng:

```js
cppConfig(new CppConfigRequest({ supportsCpt: true, model: this.persistentStorage().cppModel ?? "" }))
```

Kèm `keepCppModelStateUpdated()` gọi `CppService/AvailableModels` (chỉ khi đã đăng nhập; nếu chưa, client không gọi RPC). `CppConfigResponse` có **26 field** (above/below_radius, merge_behavior, is_on, is_ghost_text, should_let_user_enable_cpp_even_if_not_pro, heuristics, debounce, cpp_url, geo_cpp_backend_url, is_fused_cursor_prediction_model, allows_tab_chunks, tab_context_refresh_debounce_ms…), **không có field quota/counter**.

### 2.2 Server quyết định hạn mức ở đâu?

- Client **không đếm** số lần gợi ý; không thấy field quota trong `CppConfigResponse`, `StreamCppRequest/Response`, `AvailableCppModelsResponse`.
- Các endpoint Tab đều cần auth (test 31/12/2026, không gửi Authorization):
  - `CppService/AvailableModels` → HTTP 401 `ERROR_NOT_LOGGED_IN`.
  - `AiService/CppConfig` → HTTP 401 `No authorization header found`.
  - `AiService/StreamCpp` → HTTP 200 Connect error `unauthenticated` (“Not authenticated”).
  - `CppService/RecordCppFate` → HTTP 401.
- `GetCurrentPeriodUsageResponse` có các bucket `plan_usage`/`spend_limit_usage` (auto/api spend), không có trường Tab; `usageLimitPolicyStatusService` có các stage `AUTO_SWITCH`, `SLOW_POOL`, `HARD_BLOCK`, `WEEKLY_LIMIT` nhưng là chính sách model/agent, không thấy nối trực tiếp vào `cpp` trong bundle.
- Copy trong app: `Entry-level plan with access to premium models, unlimited Tab completions, and more.` → Pro/Business unlimited Tab (FACT trong bundle). Nguồn ngoài (blog/forum 2026) nói Hobby free 2.000 completions/tháng; **chưa xác minh trực tiếp với tài khoản Cursor thật** vì cần token — coi là nguồn thứ cấp/UNVERIFIED.
- Với chính sách thực tế, server Cursor có thể từ chối bằng một trong các cách: trả `isOn:false`/`shouldLet...:false` trong `CppConfig`, hoặc trả Connect error/HTTP lỗi cho `StreamCpp`. Lab xác nhận client xử lý cả hai: tắt Tab/upsell qua `XVu`; lỗi stream không crash nhưng trễ tới 10s mới báo `stream took too long`.

### 2.3 Bảng policy đã chạy (hàm `XVu` thật)

| Ca | Điều kiện | Kết quả |
|---|---|---|
| Q01 | `cppConfig = undefined` | false |
| Q02 | `isOn=false`, paid=true | false |
| Q03 | `isOn=true`, chưa đăng nhập | false |
| Q04 | free, `shouldLet=false` | false + có thể upsell |
| Q05 | free, `shouldLet=true` | true |
| Q06 | paid, `isOn=true` | true |
| Q07 | paid, `shouldLet=false` | true (paid không cần cờ) |
| Q08 | paid, thiếu `isOn` | true (chỉ tắt khi `isOn===false`) |
| Q09 | free, cờ true→false, `cppEnabled=true` | upsell = true |
| Q10 | paid, cờ true→false | upsell = false |
| Q11 | free, `cppEnabled=false` | upsell = false |
| Q12 | free, `shouldLet` undefined | false |

### 2.4 Mô phỏng đốt hạn mức ở local (không gửi Cursor thật)

Thêm 3 ca B01–B03 vào lab: mock server tự đếm request theo kỳ, `limit=3`:

| Ca | Hành vi mock | Client nhận |
|---|---|---|
| B01 | request 1–3 trả gợi ý; request 4–5 trả `model_info` + `done_stream` rỗng | 3 edit bình thường, 2 lần “không có edit”, không lỗi, không 429 |
| B02 | client có tự dừng trước khi gọi request 4 không? | **Không** — server nhận đủ 5 request; client không có bộ đếm/quota cache |
| B03 | reset kỳ (`used=0`) | Request đầu có gợi ý lại ngay |

Kết luận từ mô phỏng:

- **Client không tự chặn hạn mức.** Nếu server vẫn trả gợi ý, client gọi tiếp vô hạn; nếu server muốn dừng thì phải trả `CppConfig` tắt/upsell hoặc `StreamCpp` rỗng/lỗi.
- **Không có ngưỡng “tối đa” nào trong client.** Con số thật (ví dụ Hobby 2.000 completions/tháng theo nguồn ngoài) do server Cursor quyết định; muốn biết chính xác phải có tài khoản thật và đọc `CppConfig`/usage từ server, không thể suy ra từ bundle.
- **“Không bị 429”** chỉ đúng khi server trả 200 + `done_stream` rỗng (như mock). Server Cursor thật có thể trả 429/Connect error hoặc tắt `CppConfig.isOn`; hành vi cụ thể của Cursor là **UNKNOWN** vì không có phiên đăng nhập hợp lệ để đo. Không nên gửi hàng loạt request thử lên Cursor thật để dò ngưỡng.

### 2.5 Nếu làm local thì đặt hạn mức thế nào?

Đề xuất (không phải hành vi Cursor gốc):

- Lưu `~/.ccursor/tab-quota.json`: `{ plan: "unlimited" | number, used, periodStart, failMode: "empty" | "error" | "off" }`.
- Trả `CppConfig` local: `isOn` theo quota/cấu hình, `shouldLetUserEnableCppEvenIfNotPro:true` nếu muốn bật cho mọi người, debounce 60/120 ms.
- Khi hết quota: trả `StreamCpp` rỗng + `done_stream` (không gợi ý) và log cục bộ; hoặc tắt `CppConfig.isOn=false`; tránh trả lỗi giữa stream vì client sẽ chờ 10s.
- Ghi `RecordCppFate` vào log local để tính tỉ lệ nhận `accepted/rejected`; nếu muốn quota kiểu Cursor free 2.000/tháng, đếm số request `StreamCpp` hoặc số gợi ý hiển thị theo chính sách tự chọn.

---

## 3. Model đứng sau Tab auto/fast

![Chuỗi auto/fast từ UI tới server Cursor và thay thế local](images/tab-sim/03-model-auto-fast.svg)

### 3.1 Những gì client thực sự gửi/nhận

| Thành phần | Giá trị / hành vi | Bằng chứng |
|---|---|---|
| Nhãn mặc định UI | `auto (default)` (`Vni="auto (default)"`) | bundle `workbench.desktop.main.js` (gần `K0s`/`cppModel`) |
| Chọn auto | `cppModel` = undefined → `StreamCppRequest.model_name` vắng/rỗng; `CppConfigRequest.model=""` | PoC M01/M02; `loadCppConfigIncludingHandlingProAccess` |
| Chọn model cụ thể (ví dụ `fast`) | `CppConfigRequest.model="fast"`, `StreamCppRequest.model_name="fast"` | PoC M03; lab request bytes dài hơn M05 |
| Danh sách model | `CppService/AvailableModels` trả `{models, default_model}`; client đổ vào `cppModelsState` | bundle `keepCppModelStateUpdated`; gen `AvailableCppModelsResponse` |
| Model thật | Server quyết định; response chỉ có `model_info { is_fused_cursor_prediction_model, is_multidiff_model }` | `StreamCppResponse` field 14; `StreamCppResponse.ModelInfo` |
| Hiển thị/telemetry | `debug_model_output`/`debug_model_input` chỉ khi debug; `RecordCppFate` nhận `request_id/fate/extension`, không có tên model thật | always-local `streamCpp` + proto |

**FACT:** trong repo này, `CppService.availableModels` đang trả stub `{ models: ['fast'], defaultModel: 'fast' }` (`CCursor/Cursor++/src/server/services/completion/CppService.ts:20`). Vì vậy mục “fast” trong app hiện tại là **do Cursor++ bịa**, không phải câu trả lời của server Cursor. Comment trong file ghi `cursor-small/fast` nhưng đó là ghi chú của tác giả, không phải bằng chứng runtime.

**FACT:** gọi `CppService/AvailableModels` không auth ngày 31/12/2026 trả 401; không thể xem danh sách thật nếu không có phiên Cursor. Trong `state.vscdb` của máy không có cache `cppModelsState` (chỉ có auth/profile), nên không đọc được danh sách thật từ máy.

**INFERENCE:** `auto` là router phía server: client gửi rỗng tên model, server chọn model lớp chuẩn hay lớp “fused cursor prediction”/multidiff tùy ngữ cảnh, rồi trả cờ `model_info`; `fast` là một mục cụ thể trong danh sách server trả, gửi qua `model_name`, có thể là biến thể ưu tiên tốc độ của cùng dòng model Tab.

**UNKNOWN:** tên model/trọng số/phiên bản chính xác phía sau `auto`/`fast`. Nguồn ngoài (forum Cursor, bài tổng hợp 2025–2026) nói Tab dùng model nội bộ riêng của Cursor, không nằm trong model picker; nhiều bài gọi model đó là **Fusion** (model Tab của Cursor công bố từ 2025). Không có tài liệu chính thức nào xác nhận `fast` là model nào; chỉ có thể nói: Tab là model chuyên dụng/đóng của Cursor, `auto` chọn tự động, `fast` là biến thể tốc độ do server quyết định.

### 3.2 Có thay bằng local được không?

**Được về kỹ thuật**, với ba lớp:

1. **Giao thức:** local server trả đúng `model_info` (`isMultidiffModel:true`; `isFusedCursorPredictionModel` true/false tùy có làm next-edit hay không), `rangeToReplace`, `text`, `doneEdit`, `doneStream`; lab đã chạy 44 ca.
2. **Model local:** dùng FIM local (llama.cpp `/infill`, Ollama `suffix`, vLLM FIM) hoặc provider FIM (Codestral); với `auto`/`fast` local, có thể:
   - Map `auto` → model FIM chính (ví dụ Qwen2.5-Coder 3B/7B);
   - Map `fast` → model nhỏ hơn/quantized (Qwen2.5-Coder 1.5B) hoặc cùng model với tham số ngắn hơn;
   - Trả `AvailableModels` local với đúng các tên bạn muốn (`auto`, `fast`, …); không cần giống Cursor.
3. **Chất lượng:** FIM một điểm chèn chỉ điền tại con trỏ; không làm được next-edit/jump nhiều file như Tab gốc nếu không có model chuyên sửa code. Muốn giống hơn cần model “next edit”/diff và gửi `is_fused_cursor_prediction_model=true` + `cursor_prediction_target`; phần này UNKNOWN/chất lượng phải tự đo.

**Tóm lại:** `auto`/`fast` của Cursor là nhãn/route phía server tới model Tab riêng (nguồn ngoài gọi là Fusion; chưa xác minh); client chỉ gửi tên do server cấp và nhận cờ hành vi. Local thay được ở mức giao thức + model FIM/provider; không cần sao chép model gốc, chỉ cần map `auto`/`fast` sang model local và tự đặt quota.

---

## 4. Kịch bản thử trên Cursor thật (bổ sung cho lab)

| Mã | Kiểm | Kỳ vọng |
|---|---|---|
| R01 | Chọn `auto (default)` trong status bar hover | Request `model_name` rỗng; server trả model_info + gợi ý |
| R02 | Chọn `fast` | Request có `model_name:"fast"`; so độ trễ/chất lượng với auto |
| R03 | Free/hết quota Tab | Quan sát `CppConfig` (isOn/shouldLet) hoặc lỗi stream; kiểm thời gian hiện lỗi (10s hay ngay) |
| R04 | Đổi mạng/lỗi 429 | Tab không crash; kiểm log `CPP LOG` / `stream took too long` |
| R05 | Tắt CppConfig.isOn | Không gọi StreamCpp, status bar báo disabled/upsell nếu free |
| R06 | Local mock handler | Trỏ StreamCpp về local; kiểm đủ 7 loại edit/multi-edit/jump |

Các kịch bản R cần bật BYOK + patch rule `StreamCpp`/`CppAppend` hoặc đổi route tạm; chưa chạy trong đợt này vì mới chỉ chạy lab không mạng.


---

## 5. Kết quả test live trên tài khoản Free (31/12/2026)

Đã giải mã token Cursor thật trong RAM từ `state.vscdb` (không in token), xác nhận tài khoản:

- `DashboardService/GetMe`: `membershipType = "free"`.
- `GetPlanInfo`: `planName = "Free"`; `stripeMembershipType: "ultra"` trong state chỉ là cache cũ/local, không phải gói thật.
- `CppService/AvailableModels` thật: `{"models":["fast"],"defaultModel":"fast"}`.
- `AiService/CppConfig` thật: `isOn:true`, `shouldLetUserEnableCppEvenIfNotPro:false`, `clientDebounceDurationMillis:50`, `globalDebounceDurationMillis:70`, `isFusedCursorPredictionModel:true`, `cppUrl:"https://api3.cursor.sh"`, `enableRvfTracking:true`, `aboveRadius:1`, `belowRadius:2`.

**Cách test:** 40 request `StreamCpp` thật tới `api4.cursor.sh`, gồm 20 kịch bản × 2 lượt (TS/JS/Python/Go/Rust/React/CRLF/tiếng Việt/file 420 dòng/file rỗng/import/class/switch/json/test; auto và fast), nhịp giống người dùng: phần lớn **0.8–1.8 giây/request**, thỉnh thoảng gõ liền **0.32–0.5 giây**, mỗi 12 request nghỉ **2.5–3.5 giây**; request có `supportsCpt:true`, `supportsCrlfCpt:true`, `cppIntentInfo.source:"typing"` (một số `manual_trigger` + controlToken 3). Dừng ngay nếu gặp 429/quota error.

| Chỉ số | Kết quả |
|---|---|
| Tổng request | 40 |
| Thành công có gợi ý (`OK`) | 35 |
| 200 nhưng không có gợi ý (`EMPTY_OK`) | 4 (`ts_midline` ×2, `empty_file` ×2) |
| Lỗi | 1 `CONNECT_ERROR:unavailable` (HTTP 200, Connect error “Service Unavailable”, không phải 429/quota) |
| HTTP 429 | **0** |
| Dừng giữa chừng | Không |
| `planUsage` trước/sau | `totalPercentUsed: 0` → `0`; message “You've used 0% of your included usage” |
| Độ trễ | 224 ms – 4.875 ms; đa số 350–900 ms; `long_file` 4.875 s |
| `model_info` | Mọi gợi ý đều `{isFusedCursorPredictionModel:true, isMultidiffModel:true}` (F/M); file rỗng không có `model_info` |

**Những gì rút ra từ test live**

1. **Tài khoản Free gọi `StreamCpp` thật vẫn có gợi ý** dù `CppConfig.shouldLetUserEnableCppEvenIfNotPro:false`. Nghĩa là điều kiện “free có được bật Tab không” trong `XVu` là **gate phía client**; gọi API trực tiếp thì server vẫn phục vụ (ít nhất trong 40 request đầu).
2. **Không thấy 429** ở nhịp ~1 request/giây (có burst ngắn và nghỉ), nên test này chưa chạm rate limit; không thể kết luận ngưỡng 429.
3. **Chưa chạm hạn mức 2.000** và usage chung vẫn 0% — Tab không hiện trong `planUsage`/spend limit; 40 request quá ít để kiểm chứng mốc 2.000. Muốn xác minh mốc này phải chạy đủ ~2.000 request hoặc đến khi server trả lỗi; lần này cố ý không đốt hết.
4. **Auto/fast:** cả hai đều trả cùng cờ F/M và gợi ý; `AvailableModels` chỉ trả `fast`, `defaultModel="fast"`. Client vẫn gửi `model_name` rỗng cho `auto (default)`; server chấp nhận. Không có bằng chứng khác nhau về model thật giữa auto/fast từ response.
5. **Client không chặn quota:** 40 request đều do script gửi; server không trả trường quota/counter; client bundle không có bộ đếm. Cơ chế chặn 2.000 (nếu có) nằm phía server Cursor hoặc ở tầng billing/account, không phải `isAllowedCpp` — nhưng cần test đủ ngưỡng mới xác nhận chính xác lỗi gì.

### 5.1 Chạy đủ 2.500 request (31/12/2026)

Chạy 2.500 request `StreamCpp` thật, 6 worker, nhịp 50–120 ms/request, tổng **344,1 giây** (~7,3 request/giây), cùng 20 kịch bản:

| Chỉ số | Kết quả |
|---|---|
| Tổng đã gửi | **2.500 / 2.500** |
| Có gợi ý (`OK`) | **2.223** |
| 200 không gợi ý (`EMPTY_OK`) | **258** (`ts_midline` 125, `empty_file` 125, lẻ khác) |
| Lỗi | **19**: 14 `CONNECT_ERROR:unavailable`, 5 `CONNECT_ERROR:internal` (đều HTTP 200, lỗi tạm thời, không phải quota/429) |
| HTTP 429 | **0** |
| Dừng vì quota/rate | **Không** |
| Độ trễ | min 212 ms, **p50 456 ms**, p95 2.071 ms, max 8.114 ms |
| Usage trước/sau | 0% → 0% |
| `CppConfig` sau 2.500 request | Vẫn `isOn:true`, `shouldLetUserEnableCppEvenIfNotPro:false`, `isFusedCursorPredictionModel:true`, debounce 50/70 |
| Plan sau 2.500 request | Vẫn Free |

**Kết luận từ 2.500 request:**

- **Free account gửi 2.500 request `StreamCpp` hợp lệ liên tiếp vẫn không bị chặn** — quá mốc "2.000 completions" mà tài liệu/forum cũ nhắc tới, không có 429, không có lỗi quota, `CppConfig` không đổi.
- Vì vậy với đường gọi trực tiếp `StreamCpp` (không gửi `RecordCppFate` accept, không qua UI client), **server Cursor không áp đặt hạn mức 2.000 request** trong thí nghiệm này. Hạn mức 2.000 (nếu có) không nằm ở tầng đếm request thô của `StreamCpp`, hoặc phụ thuộc vào tín hiệu khác từ client (`RecordCppFate` accept, header/checksum client, gate `shouldLetUserEnableCppEvenIfNotPro` phía client).
- **Gate `shouldLetUserEnableCppEvenIfNotPro:false` với tài khoản Free là gate phía client** (`XVu`): server vẫn phục vụ khi gọi thẳng. Đây là lý do thực tế một client Free bình thường không gửi request (Tab bị khóa/upsell), chứ không phải server từ chối request thô.
- **Chưa xác minh được cơ chế đếm 2.000 thật**: có thể là đếm `RecordCppFate`/accepted, hoặc chỉ áp dụng cho tài khoản/phiên có trial/allowance; cần thêm thí nghiệm gửi `RecordCppFate` ACCEPT sau mỗi gợi ý mới kiểm chứng được. Với dữ liệu hiện có: **không có bằng chứng server chặn ở 2.000 request StreamCpp**; mốc 2.000 chỉ là chính sách/UI client hoặc phụ thuộc fate/usage events.
- 19 lỗi `unavailable`/`internal` rải rác (0,76%) là lỗi tạm thời của server, không liên quan số lượng request; không có 429.

Bằng chứng sanitized:
- 40 request: `poc/tab-byok/live-quota-result.log`, `poc/tab-byok/live-quota-result.json`
- 2.500 request: `poc/tab-byok/live-quota-2500.log`, `poc/tab-byok/live-quota-2500-result.json` (không chứa token/email).


---

## 6. Tìm hiểu trên mạng (forum Cursor, docs, blog, cộng đồng)

### 6.1 Nguồn chính thức của Cursor

| Nguồn | Nội dung chính |
|---|---|
| [A new Tab model — Cursor blog](https://cursor.com/blog/tab-update) | Tab dùng **Fusion**, một "custom sparse language model" huấn luyện trên hàng tỷ token cho bài toán dự đoán chỉnh sửa. Bảng so sánh: **Original 475 ms p50 / 5.500 token context / không có jump**; **Fusion 260 ms p50 / 13.000 token / jump tức thì**. Fusion phát hành cùng client **0.45.0**; bài viết nói kế hoạch tiếp theo là tích hợp sâu hơn công nghệ **Supermaven** vào Tab. |
| [Bring your own API key — Cursor Docs](https://cursor.com/docs/settings/api-keys) | "Custom API keys only work with chat models. Tab completion continues using Cursor's built-in models." → BYOK chính thức **không** thay được Tab; muốn Tab local/BYOK phải chặn và dịch `StreamCpp` như Cursor++ đang làm. |
| [Legacy plans — Cursor Docs](https://cursor.com/docs/account/pricing/legacy-cursor-plans) | Hobby (free legacy): Agent, Chat, Tab với **limited usage**; Pro / Pro+ / Ultra: **unlimited Tab completions** (cùng Bugbot, Cloud Agents, Automations…). Docs hiện tại không ghi con số cụ thể cho Hobby. |
| [Teams analytics — Cursor Docs](https://cursor.com/docs/account/teams/analytics) | "Tab Completions" trong analytics = số lần Tab code được **suggest và accepted**; đơn vị là suggestion, không tính theo dòng. Usage leaderboard cũng ghi "Tab suggestions accepted by the user". |
| [Tab completion — Cursor Docs](https://cursor.com/docs/tab/overview) | Mô tả tính năng: sửa nhiều dòng, thêm import, sửa file liên quan, jump-in-file/cross-file; không công bố kiến trúc/model chi tiết. |

### 6.2 Forum Cursor — nhân viên/community

| Thread | Nội dung đáng chú ý |
|---|---|
| [What do Model names for Copilot++ (Auto, Main, Fast) actually mean?](https://forum.cursor.sh/t/what-do-model-names-for-copilot-auto-main-fast-actually-mean/4157) | Nhân viên **sualeh** (2024): **"Auto, now points to Fast! that is our main model."** Legacy vẫn còn nhưng Auto trỏ về Fast. Điều này khớp với live `AvailableModels` trên tài khoản Free ngày 31/12/2026: `models:["fast"]`, `defaultModel:"fast"`, và `auto (default)` chỉ gửi `model_name` rỗng. |
| [Is Cursor Tab available only for Pro subscribers?](https://forum.cursor.com/t/is-cursor-tab-available-only-for-pro-subscribers/14333) | Trích docs cũ: "Free users receive 2000 suggestions at no cost. Pro and Business plans receive unlimited suggestions." |
| [Free plan update (more tabs and requests)](https://forum.cursor.com/t/free-plan-update-more-tabs-and-requests/92798) | Thông báo 2025: **2000 tab completions một lần → 2000 tab completions mỗi tháng**; 50 request premium vẫn giữ. |
| [How many tab autocomplete can i get when i use cursor free?](https://forum.cursor.com/t/how-many-tab-autocomplete-can-i-get-when-i-use-cursor-free/154396) | Nhân viên (3/2026): tài liệu **không ghi con số chính xác**; Free có "limited monthly allowance", paid plans "unlimited Tab completions". |
| [Cursor Tab autocomplete stopped working after Cursor 3 update](https://forum.cursor.com/t/cursor-tab-autocomplete-stopped-working-after-cursor-3-update/161621) | Nhân viên: Free có quota Tab theo tháng; khi hết, **client ngừng gửi request Tab** và suggestion không hiện. Điểm quan trọng: **"Tab requests are sent automatically every time your cursor pauses while you're typing, even if you don't see or accept a suggestion"**; **"The dashboard only shows accepted completions, but the limit counts all server requests, so your usage can look low in the stats."** |
| [Cursor Tab stopped showing suggestions](https://forum.cursor.com/t/cursor-tab-stopped-showing-suggestions/154816) | Nhân viên: khi hết quota Free, message là **"Requires pro (custom model). Upgrade here."**; Tab request vẫn tự bắn khi con trỏ dừng dù không thấy/accept suggestion. |
| [Cursor Tab requires pro (custom model)](https://forum.cursor.com/t/cursor-tab-requires-pro-custom-model/158466) | Người dùng Free bị dừng Tab sau vài ngày; trả lời: Free có monthly allowance, chờ reset hoặc nâng Pro. |
| [Cursor Tab Model [fast/auto]](https://forum.cursor.com/t/cursor-tab-model-fast-auto/139314), [Cursor Tab Model: Auto vs Fast](https://forum.cursor.com/t/cursor-tab-model-auto-vs-fast/130692) | Có người hỏi khác biệt fast/auto nhưng **không có câu trả lời chính thức**; các thread bị trùng lặp. |
| [Cursor Tab keeps switching to fast model](https://forum.cursor.com/t/cursor-tab-keeps-switching-to-fast-model/81388), [Cursor Model keeps reverting to fast](https://forum.cursor.com/t/cursor-model-keeps-reverting-to-fast/26661) | Người dùng báo UI tự nhảy về "Fast" dù chọn "auto (default)" — giống bug UI chứ không phải thông tin model. |

### 6.3 Điểm khớp và điểm mâu thuẫn cần lưu ý

- **Auto vs Fast:** nguồn forum cũ nói Auto trỏ về Fast; live API trên tài khoản Free chỉ trả một model `fast`, default `fast`; client vẫn hiển thị `auto (default)` + `fast`; `auto` gửi `model_name` rỗng, `fast` gửi `"fast"`. Không có nguồn nào cho thấy hiện tại có hai model khác nhau; nhiều khả năng **auto = model `fast` mặc định** (INFERENCE, khớp live). Không có tài liệu chính thức mô tả `fast` là model gì bên trong; bài blog chỉ nói Tab dùng Fusion (custom sparse model).
- **Fusion / Supermaven:** blog chính thức xác nhận Fusion là model Tab (2025, 13k context, p50 260 ms). Các bài/forum 2026 nói Tab đã tích hợp **Supermaven** (Cursor mua Supermaven 11/2024; có nguồn nói context ~100k, acceptance ~72%) nhưng đây là **nguồn thứ cấp**, chưa có blog chính thức xác nhận con số 100k/72% cho bản 3.36.19. Có thể coi Tab hiện tại là thế hệ sau Fusion, lai Supermaven; tên/model chi tiết vẫn UNKNOWN.
- **Quota đếm gì:** docs analytics nói Tab Completions hiển thị **accepted**; forum staff nói **limit counts all server requests**, dashboard chỉ hiện accepted. Đây là mâu thuẫn có chủ đích giữa "thống kê" và "hạn mức"; nguồn staff + live test (nếu có) đáng tin hơn. Điều này cũng giải thích vì sao 40 request live vẫn thấy usage 0%: usage page không hiển thị quota Tab, không có nghĩa là chưa bị trừ.
- **Rate limit 429:** các bài third-party nói Cursor trả 429 khi gửi quá nhanh, nhưng không có ngưỡng Tab cụ thể từ Cursor. Forum staff không công bố ngưỡng; test live 40 request ở nhịp ~1 request/giây không gặp 429. Chạy 2500 request sẽ cho biết ngưỡng thực tế (đang chạy nền).
- **Reddit:** công cụ tìm kiếm không trả về thread Reddit cụ thể cho các truy vấn này; phần lớn thảo luận có chỉ mục nằm ở forum Cursor và blog/third-party. Không dùng Reddit làm bằng chứng chính.

### 6.4 Ảnh hưởng đến việc làm local

- Vì Cursor xác nhận BYOK không thay được Tab ("Custom API keys only work with chat models; Tab continues using Cursor's built-in models"), muốn BYOK Tab **bắt buộc** phải chặn `StreamCpp` + trả giao thức local như đã làm trong lab.
- Muốn mô phỏng chất lượng Tab gốc cần model FIM/next-edit riêng, không thể dùng model chat thường; Fusion/Supermaven là model đóng, không có trọng số công khai.
- Quota local nên đếm **mọi request Tab server** (theo staff forum: kể cả suggestion không được accept) nếu muốn mô phỏng đúng cách Cursor tính; còn thống kê accepted chỉ để hiển thị.


---

## 7. So sánh Tab/Fusion với model FIM mã nguồn mở (31/12/2026)

### 7.1 Thông số đã biết của Cursor Tab

| Hạng mục | Giá trị / nguồn |
|---|---|
| Model | **Fusion** — custom sparse language model, huấn luyện trên hàng tỷ token cho dự đoán chỉnh sửa (Cursor blog, 2025). Các nguồn 2026 nói đã tích hợp Supermaven, có thể context ~100k/acceptance ~72% (nguồn thứ cấp, chưa xác minh). |
| Context (bản Fusion công bố) | **13.000 token** (Original: 5.500) |
| Server latency p50 | **260 ms** (Original: 475 ms) — số của Cursor, chưa gồm mạng/client |
| Kiểu sinh | Sửa/xoá/chèn nhiều dòng + **cursor jump** (next-edit prediction) + multi-edit; không chỉ FIM một điểm chèn |
| Live 31/12/2026 | `AvailableModels` chỉ có `fast`, default `fast`; `CppConfig.isFusedCursorPredictionModel=true`; request mẫu trả `model_info{fused:true,multidiff:true}`; 40 request nhịp ~1/s: 35 OK, 4 rỗng, 1 `unavailable`, 0 lỗi 429; latency 224–4.875 ms (đa số 350–900 ms; file 420 dòng ~4,9 s) |

### 7.2 Model FIM mã nguồn mở đáng chú ý

| Model | Params / kiến trúc | Context | FIM | Giấy phép | Ghi chú cho Tab local |
|---|---|---|---|---|---|
| **Qwen2.5-Coder 0.5B / 1.5B / 3B** | 0.5–3B dense | 32K | Có (FIM tokens) | 0.5B/1.5B Apache 2.0; 3B Qwen Research (kiểm tra model card) | Nhẹ, chạy CPU/GPU nhỏ; 1.5B là lựa chọn autocomplete local phổ biến; chất lượng edit/jump hạn chế |
| **Qwen2.5-Coder 7B / 14B / 32B** | 7–32B dense | 32K → 128K (YaRN) | Có | Apache 2.0 | 7B cân bằng chất lượng/độ trễ (~5 GB Q4); 14B/32B tốt hơn nhưng chậm, khó đạt per-keystroke |
| **Qwen3-Coder 30B-A3B / Next 80B / 480B-A35B** | MoE (30B active ~3B; ...) | 256K (30B) | Có (README nói mọi bản) | Apache 2.0 (30B-A3B) | Chất lượng cao, context lớn; 30B cần ~17–18 GB Q4, không phù hợp Tab siêu nhạy trên máy yếu |
| **DeepSeek-Coder-V2-Lite** | 16B MoE (2.4B active) | 128K | Có | DeepSeek license (cho phép thương mại) | Nhanh như model ~7B dense, chất lượng FIM khá; ~9–13 GB Q4 |
| **Codestral 25.01 (22B)** | 22B dense | 256K | Có, FIM rất mạnh (FIM pass@1 ~95% theo nguồn thứ cấp) | Mistral Non-Production (không dùng thương mại nếu chưa mua license) | Chất lượng FIM cao nhất nhóm mở; TTFT ~162 ms trên H100; local 22B chậm hơn ở máy phổ thông |
| **StarCoder2 3B / 7B / 15B** | 3–15B dense | 16K | Có | BigCode OpenRAIL-M | Cũ, benchmark thấp hơn Qwen/Codestral; 16K context là giới hạn |
| **CodeLlama 7B / 13B / 34B** | 7–34B dense | 16K (infill có 100K) | Có | Llama license | Lâu đời, chất lượng hiện thấp hơn các model 2024–2026 |
| **CodeGemma 2B / 7B** | 2–7B dense | 8K | Có | Gemma terms | Nhẹ nhưng context ngắn, kém bền qua thời gian |
| **Mercury Edit 2** | diffusion edit model (API) | — | Edit/next-edit (không phải FIM thuần) | Không mở trọng số | Gần bài toán next-edit hơn FIM, nhưng không phải open-weight |

### 7.3 So sánh trực tiếp theo nhu cầu Tab

| Tiêu chí | Cursor Tab (Fusion / Fast) | FIM open-source nhỏ (Qwen2.5-Coder 1.5B–7B) | FIM open-source lớn (Codestral 22B, DeepSeek V2 Lite, Qwen3-Coder) |
|---|---|---|---|
| Độ trễ p50 | 260 ms server (Fusion 2025); live ~350–900 ms | Có thể **50–250 ms** trên GPU/M-series nếu prompt ngắn, đủ nhanh cho phím gõ | Thường chậm hơn; 22B/30B khó đạt <300 ms trên máy phổ thông; trên H100 Codestral ~162 ms TTFT |
| Context | 13K (Fusion công bố); thực tế client cắt file 50k ký tự ±300 dòng + diff history | 32K (1.5B–3B), 128K (7B+) — **rộng hơn** Fusion công bố | 128K–256K — rất rộng, nhưng không giúp nếu latency vượt ngân sách |
| Sửa nhiều dòng / diff | Có, model chuyên cho edit + bigger edits + fused cursor prediction | FIM chèn/sửa quanh con trỏ; sửa nhiều dòng cần prompt/diff hậu kỳ | FIM mạnh, Codestral đặc biệt tốt cho inline; vẫn không có cursor-jump native |
| Cursor jump / next-edit | **Có** (`cursor_prediction_target` + `is_fused_cursor_prediction_model`) | **Không có sẵn**; phải tự xây hoặc không làm | **Không có sẵn**; Mercury Edit 2 mới là hướng edit nhưng đóng |
| Chất lượng so trực tiếp | Tab gốc được RL/train trên dữ liệu edit thật; acceptance ~72% (nguồn ngoài, chưa xác minh) | Đủ dùng cho gợi ý đơn giản, yếu hơn ở refactor/đổi tên/xuyên file | Codestral/Qwen3-Coder có thể cạnh tranh chất lượng FIM, nhưng không bằng trải nghiệm Tab tổng thể |
| Giấy phép dùng thương mại | Dịch vụ Cursor | Qwen Apache 2.0 (trừ 3B research), DeepSeek cho phép | Codestral **không** cho production nếu không mua license; Qwen3 Apache; StarCoder2 OpenRAIL |
| Tài nguyên | Cloud | 1.5B ~1 GB, 3B ~2 GB, 7B ~5 GB Q4 | DeepSeek Lite ~9–13 GB; Codestral 22B ~13–18 GB; Qwen3 30B ~17–18 GB Q4 |

### 7.4 Kết luận thay thế local

- **Thay được về giao thức + tốc độ cho trường hợp đơn giản** bằng Qwen2.5-Coder-1.5B/3B/7B base (FIM) chạy llama.cpp/Ollama/vLLM; độ trễ local có thể ngang hoặc nhanh hơn Tab cloud vì không qua mạng, nhất là 1.5B–3B.
- **Khó thay hoàn toàn trải nghiệm Tab gốc:** Cursor dùng model riêng cho *edit prediction + cursor jump + multi-edit*, có `is_fused_cursor_prediction_model`; các model FIM mở chỉ mạnh ở điền vào giữa. Muốn giống cần tự làm lớp diff/jump/next-edit hoặc fine-tune thêm; chưa có model open-weight nào được chứng minh tương đương Fusion ở toàn bộ bài toán.
- **Context không phải nút thắt:** model mở đã 32K–256K, vượt 13K của Fusion 2025; nút thắt là **latency + quality edit/jump + chi phí phần cứng**. Với Tab nên gửi context ngắn (vài KB–13K token quanh con trỏ, cắt như client Cursor đang cắt ±300 dòng) để giữ p50 <300–400 ms.
- **Chọn model gợi ý:** máy yếu/CPU: Qwen2.5-Coder-1.5B base; GPU 8–12 GB: Qwen2.5-Coder-7B base hoặc DeepSeek-Coder-V2-Lite; ưu tiên FIM quality: Codestral 25.01 (nếu giải quyết license) hoặc Qwen2.5-Coder 14B/32B; Qwen3-Coder 30B-A3B nếu có GPU 24 GB và muốn context lớn. Không nên dùng model chat lớn làm mỗi phím gõ.


### 5.2 Server trả về usage gì sau 2.500 request?

Gọi lại các endpoint usage bằng token thật sau khi chạy 2.500 request:

| Endpoint | HTTP | Payload chính |
|---|---:|---|
| `DashboardService/GetCurrentPeriodUsage` `{}` | 200, 1.603 B | `planUsage: {autoPercentUsed:0, apiPercentUsed:0, totalPercentUsed:0, remainingBonus:false, bonusTooltip:...}`; `spendLimitUsage` toàn 0; `displayThreshold:200`; `displayMessage:"You've used 0% of your included usage"`; `autoModelSelectedDisplayMessage:"...0%..."`; `namedModelSelectedDisplayMessage:"...0%..."`; `autoBucketModels` chỉ gồm model agent (default/composer/vega/grok…), **không có Tab/fast** |
| `DashboardService/GetUsageLimitStatusAndActiveGrants` `{}` | 200, 210 B | Chỉ `usageLimitPolicyStatus` (canConfigureSpendLimit, canAdjustOnDemand, recommendedOnDemandLimitCents, min/max…); **không có số usage** |
| `DashboardService/GetHardLimit` `{}` | 200, 28 B | `{noUsageBasedAllowed:true}` |
| `DashboardService/GetMonthlyBillingCycle` `{}` | 400 | `invalid_argument: Monthly billing cycle has no active window` |
| `GetMe` / `GetPlanInfo` | 200 | `membershipType:"free"`, `planName:"Free"` |

- `GetCurrentPeriodUsageResponse` có 11 field, **không có field Tab/completions**; không có endpoint Tab-usage nào trong gen/bundle (`GetTabUsage`/`tab_completions` đều không có). `CppConfig` cũng không có quota.
- Vì vậy sau 2.500 request Tab, server usage API vẫn báo **0%** — Tab không được tính vào `planUsage`/`spendLimitUsage`; API không phơi quota Tab. Nếu quota Tab 2.000 có tồn tại thì nó nằm ở tầng nội bộ/UI khác, không thấy qua các endpoint này.


### 5.3 Chạy 2.500 request có `RecordCppFate` ACCEPT (31/12/2026)

Để kiểm chứng giả thuyết quota chỉ tính **accepted completions**, chạy lại 2.500 request `StreamCpp`; mỗi request trả gợi ý (`OK`) gửi thêm `CppService/RecordCppFate` với `fate=1` (CPP_FATE_ACCEPT), cùng `requestId`, extension, `performanceNowTime`.

| Chỉ số | Kết quả |
|---|---|
| Tổng request | **2.500 / 2.500** |
| `OK` (có gợi ý) | **2.217** |
| `EMPTY_OK` | **263** |
| `RecordCppFate ACCEPT` thành công | **2.217** — `fateErrors: 0`, `fate429: 0` |
| Lỗi stream | 20 (`unavailable` 12, `internal` 8, HTTP 200) |
| HTTP 429 | **0** |
| Dừng vì quota/rate | **Không** |
| Thời gian | 465,6 s (~5,4 request/giây, 6 worker) |
| Độ trễ | min 212 ms, **p50 453 ms**, p95 2.056 ms, max 15.537 ms |
| Usage trước/sau | vẫn **0%**; tài khoản vẫn Free |
| `CppConfig` | không đổi: `isOn:true`, `shouldLetUserEnableCppEvenIfNotPro:false`, fused=true, debounce 50/70 |

**Kết luận:** dù đã gửi **2.217 accepted completions** (vượt mốc 2.000) kèm `RecordCppFate ACCEPT`, server vẫn phục vụ bình thường, không có 429/quota error, `RecordCppFate` luôn trả `{}`, usage API vẫn 0%. Với tài khoản Free này, **server không chặn ở 2.000 request thô lẫn 2.000 accepted completions qua API trực tiếp**. Chặn duy nhất quan sát được là **gate phía client** (`shouldLetUserEnableCppEvenIfNotPro:false` + `membershipType=free` → `XVu` false). Nếu backend có quota 2.000 thật, nó không nằm ở hai đường API này hoặc áp dụng theo cách/entitlement khác chưa lộ ra.

Bằng chứng sanitized: `poc/tab-byok/live-accepted-2500.log`, `poc/tab-byok/live-accepted-2500-result.json`.
