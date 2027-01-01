# Agent harness của Cursor: cách hoạt động, BYOK, tách SDK và bỏ đăng nhập

> Báo cáo chi tiết, ngày 31/12/2026. Bản đọc nhanh: [agent-harness-byok-tom-tat.md](agent-harness-byok-tom-tat.md).

**Kết luận chính**

1. **Không cần sửa file harness để dùng BYOK** (dùng khoá API hoặc model của riêng mình). Harness gửi mọi yêu cầu model qua một lớp mạng do host cấp (`backendTransport`). Đổi hướng ở lớp đó là đủ; giữ nguyên file `agent-harness.cjs`, sha256 và chữ ký.
2. **Nếu vá thẳng `agent-harness.cjs` thì phải vá cả chữ ký lẫn sha256.** Host kiểm chữ ký số DSSEv1 (`manifest.sig`, ECDSA P-256/P-384) ngay khi nạp từ đĩa, rồi kiểm kích thước + sha256 từng file. Chỉ sửa `manifest.json` sẽ bị từ chối. Muốn vá thẳng phải tắt kiểm chữ ký trong cả `cursor-agent-host/dist/main.js` và `daemon.cjs`, rồi cập nhật sha256; hoặc dùng loader riêng (SDK) không kiểm chữ ký.
3. **Harness chạy được ngoài Cursor.** Đã nạp file gốc bằng Node `vm.compileFunction`, thay 4 native bằng stub, cho model giả trả lời và chạy một lượt agent có tool `Read` trọn vẹn, không mở mạng: nạp ~155 ms, cả lượt ~250 ms, 2 lần gọi model, 1 tool, 5 checkpoint, 14 thao tác blob.
4. **Bỏ màn hình đăng nhập khả thi bằng danh tính giả local.** Workbench chỉ cần cặp `accessToken` + `refreshToken`; Cursor++ đã trả JWT giả (`sub = BYOK_AUTH_ID`) và profile Ultra. Cần thêm bước ghi sẵn token trước khi workbench khởi động (hoặc auto-login), và thay `BootstrapStatsig` bằng cấu hình tĩnh để không gọi Cursor. Chưa chạy trọn từ đầu đến cuối trên app thật.
5. **Tách SDK khả thi về kỹ thuật.** Có hai đường: (a) nạp harness đã cài làm hộp đen, tự viết host và bộ dịch model; (b) tách vòng lặp Cursor++ (`handlers/agent` + `handlers/llm`) thành package độc lập. Báo cáo ở dưới đặc tả cả hai, kèm mã loader/host/transport đã chạy thử.

## Cách đọc báo cáo

| Nhãn | Nghĩa |
|---|---|
| **FACT** | Đọc trực tiếp trong mã, hoặc đã chạy thử |
| **INFERENCE** | Suy ra từ FACT, chưa chạy thử |
| **UNKNOWN** | Chưa xác minh được |

Trích dẫn dạng `m@1526180` là vị trí byte trong file đã nén:

| Ký hiệu | File |
|---|---|
| `h@` | `agent-harness/versions/8ae3876a…/agent-harness.cjs` |
| `m@` | `app/extensions/cursor-agent-host/dist/main.js` |
| `d@` | `app/extensions/cursor-agent-host/dist/agent-host-daemon/dist/bin/daemon.cjs` |
| `e@` | `app/out/main.js` (Electron main) |
| `w@` | `app/out/vs/workbench/workbench.desktop.main.js` |

Lưu ý về nguồn:

- App là bản 3.36.19; harness là bản 3.37.0-pre.25, build 28/12/2026.
- `main.js` và `daemon.cjs` trong ảnh chụp **đã được Cursor++ vá**, nên vị trí byte lệch so với bản gốc của Cursor.
- `daemon.cjs` còn giữ tên hàm dễ đọc và chứa cùng dòng mã với harness. Em đọc logic ở `d@` rồi đối chiếu các điểm chính sang `h@` và `m@`. Hai bản khác phiên bản, nên chi tiết nhỏ có thể lệch.
- Ảnh chụp không có `workbench.glass.main.js`, `extensionHostProcess.js` và 4 module native. Những gì nói về chúng lấy từ `docs/`.

---

## 1. Kiến trúc

**Tóm tắt:** harness là một "động cơ" JavaScript cắm vào agent host. Host lo file, shell, giao diện và mạng. Harness lo suy nghĩ: viết prompt, gọi model, quyết định gọi tool nào.

Ví dụ đời thường: harness là đầu bếp, host là nhà bếp. Đầu bếp nói "lấy cho tôi quả trứng", nhà bếp đi lấy. Đầu bếp không tự mở tủ lạnh.

![Harness nằm trong agent host, giữa workbench và tầng mạng](images/agent-harness/01-ban-ve-kien-truc.svg)

### 1.1 Các thành phần

| Thành phần | Vai trò | Bằng chứng |
|---|---|---|
| Workbench (renderer) | Khung chat, đăng nhập, chọn model, feature gate | `w@` |
| Electron main | Cập nhật app, tải harness, khoá thiết bị DPoP | `e@2213225`, `e@2110985` |
| Agent host | Extension chạy lượt agent, chọn vòng lặp, thực thi tool | `m@6269000–6286000` |
| Daemon | Bản agent host chạy thành tiến trình riêng, thư mục gốc `~/.grok/agent-host-daemon` | `d@2053377` |
| Harness | Vòng lặp agent, tải về theo từng "generation" (một bản build có mã riêng) | `h@6880000` |
| Server local | Fastify của Cursor++ tại `127.0.0.1:39831` | `src/Cursor++/server/index.ts` |

### 1.2 Gói harness gồm những gì

FACT, từ `manifest.json`:

- Entry là `agent-harness.cjs` (6.882.280 byte), đóng gói từ 2.473 file nguồn.
- Worker khai báo: `diff-worker.js`, `diff-patch-worker.js`, `pdf-worker.js`. Kèm `worker.js` (khởi động nhóm luồng piscina), `pdf.worker.mjs` và `pdfjs-cmaps.bin`.
- Native khai báo: `@anysphere/tree-chunk-napi`, `@napi-rs/canvas`, `tree-sitter`, `tree-sitter-bash`. Native là module biên dịch sẵn theo hệ điều hành.
- Năng lực: `managed-local-run`, `seam-run-options`, `turn-prewarm`, `exclude-workspace-context`.
- Yêu cầu `engines.cursor >=3.23.0-pre.17` và `requiredRevision` 2.

Module export: `activate`, `deactivate`, `createManagedToolClient`, `CAPABILITIES`, `HARNESS_INTERFACE_REVISION`, `generationContext`, `hostLoggerBackend`, `hostMetricsBackend`.

### 1.3 Host nạp harness ra sao

![Bảy cổng kiểm tra trước khi harness được chạy](images/agent-harness/02-bay-cong-kiem-tra.svg)

1. Đọc manifest, so tên generation với thư mục.
2. **Kiểm chữ ký.** `manifest.sig` chứa hai chữ ký ECDSA: P-256 (`harness-prod-1`) và P-384 (`harness-prod-p384-1`). Khoá công khai nằm trong host (`d@1972421`, `m@2196620`).
3. Kiểm revision, năng lực, native.
4. Kiểm phiên bản Cursor và mức sàn.
5. So kích thước và sha256 của từng file.
6. Chạy mã bằng `vm.compileFunction` (`m@2128760`, `d@11459365`). `require` chỉ cho module có sẵn của Node và 4 native.
7. Xác nhận module có đủ hàm cần thiết.

Nếu trượt, host thử lần lượt: bản hiện tại → bản chạy được gần nhất → bản đóng kèm app → vòng lặp biên dịch sẵn trong host. Hai host chết trong 10 phút thì bản đó bị giữ lại 24 giờ.

**FACT về chữ ký:**

- Desktop truyền chính sách chữ ký vào loader (`m@6149694–6155200`); chính sách sản phẩm có `enforce:true` (`d@7523404–7524093`).
- Loader gọi `signedManifest` ngay khi nạp từ đĩa (`d@11495903`, `m@2154721`), không chỉ khi tải về.
- Chạy `poc/agent-harness/smoke/00-verify.cjs`: cả hai chữ ký hợp lệ với manifest gốc; thêm 1 byte thì cả hai sai.

**Hệ quả và cách vá nếu cần:** file harness nằm trong generation đã ký; `manifest.sig` là chữ ký trên toàn bộ byte của `manifest.json`. Muốn sửa `agent-harness.cjs` mà vẫn chạy trong app Cursor:
1. Vá `verifyManifestSignature` / chính sách `enforce` trong `cursor-agent-host/dist/main.js` (policy truyền vào loader, `m@6149694–6155200`) và bản daemon `agent-host-daemon/dist/bin/daemon.cjs` (`d@7523404–7524093`), cho kết quả `valid` bỏ qua chữ ký; đồng thời vá `signedManifest`/loader (`m@2154721`, `d@11495903`).
2. Sửa file harness, cập nhật `bytes` và `sha256` trong `manifest.json` (nếu bước 1 không tắt luôn kiểm sha256), giữ nguyên `manifest.sig` (không ký lại được).
3. Vá cả loader `vm.compileFunction` ở host (`m@2128760`, `d@11459365`) nếu muốn `require` thêm module ngoài allowlist.
4. Giữ `cursor.agentHost.updateMode=none` và `patch-main.js` tắt updater; nếu không, Cursor tải generation mới và ghi đè bản vá.
Cách này phải làm lại mỗi khi Cursor đổi host/daemon. Vì vậy đường không vá harness (đổi hướng `backendTransport` ở server local, hoặc dùng loader riêng cho SDK) ít công hơn và bền hơn.

### 1.4 Cập nhật

- Main process đọc `channels/<channel>/latest.json` từ `https://downloads.cursor.com/agent-host-harness/` mỗi 300 giây.
- Giá trị `current: "floor"` là lệnh từ xa quay về bản đóng kèm.
- Trên máy này updater đã bị vá thành tắt: `{kind:"off",reason:"byok-main-protect"}` (`e@2213309`), và `disableUpdates` cũng đã vá (`e@327657`).
- Host tắt harness tải về khi `cursor.agentHost.updateMode=none` hoặc `CURSOR_AGENT_HARNESS=0`; bật khi `CURSOR_AGENT_HARNESS=1` hoặc gate `agent_host_updater` bật (`m@6149694–6149913`).

Biến môi trường khác: `CURSOR_AGENT_HARNESS_ROOT`, `_CDN`, `_CHANNEL`, `_EAGER_LOAD=0`, `_POLL_MS`.

**Điểm dễ nhầm:** `updateMode=none` tắt bản harness **tải về**, không tắt vòng lặp local. Host vẫn còn một bản vòng lặp biên dịch sẵn (chunk 4138). Vì vậy BYOK có thể dùng vòng lặp của Cursor mà không cần bản tải về.

Trong ảnh chụp, `hosts/`, `serving/`, `attempts/` đều rỗng: chưa có dấu vết bản tải về này từng phục vụ lượt nào.

### 1.5 Host chọn vòng lặp cho mỗi lượt

Mã ở `m@1523500–1526400`:

| Điều kiện | Kết quả |
|---|---|
| Có cấu hình private inference | Đi nhánh riêng, đòi team "enabled" |
| Không có client local | `connect` |
| Gate `agent_host_local_loop` tắt | `connect` (lý do `gate-off`) |
| Lượt mang khoá API riêng | `connect` (lý do `byok-connect-routed`) |
| Còn lại | `managed-local`: vòng lặp Cursor chạy trên máy |

- `connect` nghĩa là vòng lặp nằm ở server, qua `AgentService/RunSSE`.
- `managed-local` nghĩa là vòng lặp nằm trong máy và chỉ gọi server để lấy câu trả lời model, qua `InferenceService/RunInference`.
- Cursor++ đã chèn một điều kiện ở dòng cuối: nếu `RunSSE` đang được chuyển về local thì đổi `managed-local` thành `connect` (`m@1526180`, `installer/src/agent-turn-route-guard.js`).
- **Gate `agent_host_local_loop` có mặc định là `false`** (`w@5898454`); giá trị thật lấy từ Statsig, dịch vụ bật/tắt tính năng từ xa. Chặn Statsig mà không tự bật gate này thì mọi lượt rơi về `connect`.

---

## 2. Bên trong harness

### 2.1 Hợp đồng `activate`

`activate` nằm quanh `h@6880000`. Host đưa vào:

| Trường | Ý nghĩa |
|---|---|
| `module` | Thông tin bản harness |
| `backendTransport {unary, stream}` | **Lớp mạng. Đây là điểm cắm BYOK.** |
| `privacyMode` | Chế độ riêng tư |
| `checkFeatureGate?` | Hỏi gate |
| `reactToMessage?`, `maxShellBlockUntilMs?`, `enforcesSubagentSteerAdmission?` | Hành vi phụ |
| `telemetry` | Log và số đo |

Nhận lại `transport {call, prewarm, disposePrewarmed, closePrewarmed, dispose}`.

Bên trong, harness tạo hai client từ cùng lớp mạng: `inferenceClient:s0(Ket, …)` (`h@6880986`) và `agentToolsClient:HQe(…)` (`h@6881012`).

### 2.2 Một lượt chạy

![Trình tự khung của một lượt có đọc file](images/agent-harness/03-trinh-tu-run-inference.svg)

Host gọi `AgentService.run` ngay trong tiến trình, không qua mạng (`h@2101406`, hàm `Zon` quanh `h@6875000`). Tin đầu tiên phải là `runRequest`. Sau đó:

- Harness gửi `execServerMessage` khi cần chạy tool; host chạy rồi trả `execClientMessage`.
- Harness gửi `kvServerMessage` để nhờ host giữ blob (khối dữ liệu lưu theo mã).
- Harness gửi `conversationCheckpointUpdate` để lưu tiến độ.
- Harness gửi `interactionUpdate` để cập nhật giao diện, và `interactionQuery` khi cần hỏi quyền.

Kết quả chạy thử (`poc/agent-harness/smoke/02-turn.log`), model giả, chặn mạng bằng `sandbox-exec`:

| Số đo | Giá trị |
|---|---|
| Lần gọi model | 2 |
| Tool thực thi qua host | 1 (`readArgs`) |
| Checkpoint | 5 |
| Thao tác blob | 14 |
| Tổng thời gian | khoảng 250 ms, gồm nạp harness |
| RPC ra backend | `RunInference`, `RecordAgentFollowupClassification`, `RecordAgentPostTurnLabeling` |

Hai RPC cuối đã có stub (câu trả lời giả) trong Cursor++.

### 2.3 Khung gửi và nhận với model

`InferenceService` có 7 method (`d@11205293`): `Stream`, `RunInference` (hai chiều), `RunInferenceSSE`, `RunInferencePoll`, `StartRunInferenceImagePrecaption`, `RecordAgentFollowupClassification`, `RecordAgentPostTurnLabeling`.

Khi dùng HTTP/1.1, client đổi `RunInference` thành `RunInferenceSSE` cho chiều nhận và `BidiService/BidiAppend` cho chiều gửi (`m@2808076`, `m@2714919`).

**Harness gửi** (`d@8722854`): `run_request`, `invoke_model`, `cancel_invocation`, `finish_run`, `client_heartbeat`, `agent_event`, `run_request_log`, `resolve_subagent_models`, `first_call_timings`, `delta_base_seed`, `resume`, phản hồi làm mới thông tin xác thực.

**Server trả** (`d@8745321`): `heartbeat`, `run_ready`, `invocation_response`, `invocation_end`, `subagent_models_resolved`, yêu cầu làm mới thông tin xác thực.

Trường chính của `RunInferenceInvokeModel` (`d@8739074`): `invocation_id`, `request`, `purpose`, `tool_call_batches`, `delta_base`, `config_fingerprint`, `compressed_request`.

`request` là `InferenceStreamRequest` (`d@8688005`): `messages`, `tools`, `provider_defined_tools`, `model_config`, `requested_model`, `conversation_id`, `system_static_prefix_length`, `compaction_trigger` và các trường theo dõi.

Phản hồi `InferenceStreamResponse` (`d@8700594`): `text_part`, `tool_call_part`, `thinking_part`, `usage`, `extended_usage`, `response_info`, `provider_metadata`, `invocation_id`, `error`, `image_descriptions`, `lineage_tags`.

**`compressed_request` là tuỳ chọn.** Harness chỉ nén khi server bật `requestCompression` trong `runReady`, với yêu cầu từ 32 KB (`d@20122428`). Thử thật: 38.655 byte nén zstd còn 15.241 byte, giải nén rồi chạy tiếp bình thường. Server local chỉ cần không bật cờ này.

### 2.4 Prompt

- Harness tự viết system prompt trên máy. Bản thử có câu "You operate in Grok Build" (`d@14977217`).
- Server **bắt buộc** gửi `promptModelMetadata` trong `runReady`. Thiếu thì lượt dừng với `metadata-unavailable` (`d@20089656`); `promptVersion` lạ thì dừng với `unrecognized-model-family` (`d@20089836`). Cả hai lỗi đã tái hiện được.
- `vendor` hợp lệ: anthropic, openai, google, xai, zai, cursor, unknown. `promptVersion` hợp lệ: `dsv3-1018`, `dsv3-1205`, `cursor-0226`, `latest`, `gpt5-codex`, `codex-cloud`, `haiku` (`d@20107549`).
- Cursor có sẵn bảng mẫu `pinned-run-ready-metadata.json` nhúng tại `d@11273783`. Mục `unclassified` đủ để chạy thử.

### 2.5 Ngữ cảnh và nén hội thoại

- Quyết định nén dựa trên số token đã dùng so với giới hạn (`d@12653917`, `d@16643556`).
- Ngưỡng nén nền và model tóm tắt do server gửi trong `runReady.summarization` (`d@20118915`, schema `d@8752439`).
- Giới hạn token của model nằm ở `promptModelMetadata.agent_token_limit` (`d@8755401`).
- Model tự tóm tắt được nếu server bật `supports_self_summary` (`d@8749285`).
- Bộ tóm tắt thử lại tối đa 3 lần và giới hạn prompt 9 MB (`d@13608113`).

INFERENCE: bộ dịch phải điền `agent_token_limit` và `summarization` đúng theo model. Nếu bỏ trống, hội thoại dài có thể tràn ngữ cảnh thay vì được nén. Bản thử chưa chạy tới bước nén.

### 2.6 Subagent, checkpoint, MCP, plugin

- Subagent (agent con) dựng ở `buildSubagentConfigs` (`d@15561074`): explore, shell, debug, browser-use, cursor-guide, ci-investigator, bugbot, security-review, grind-swarm và loại tuỳ biến. Mặc định tối đa 32 subagent local chạy cùng lúc (`d@11432134`).
- Harness có thể hỏi server nên dùng model nào cho subagent (`resolve_subagent_models`), chỉ khi `runReady.accepts_subagent_model_resolution` bật.
- Số bước tối đa mặc định mỗi lượt là 512; nhịp tim 5 giây; phiên làm nóng sẵn sống 45 giây.
- Harness không tự lưu gì lâu dài: checkpoint và blob đều đẩy sang host.
- MCP (chuẩn nối tool ngoài) và plugin do host nạp; harness chỉ nhận danh sách và gọi qua `exec`.

### 2.7 Tool

Bản thử nhận 17 tool: Shell, Glob, Grep, AwaitShell, Read, Delete, StrReplace, Write, EditNotebook, TodoWrite, ReadLints, WebSearch, WebFetch, GenerateImage, AskQuestion, ListMcpResources, FetchMcpResource.

Chia hai nhóm:

| Nhóm | Chạy ở đâu | Cần làm cho BYOK |
|---|---|---|
| File, shell, MCP | Host trên máy | Không cần làm gì |
| Tool phía server | `AiService` của Cursor | Phải có bản local |

Tool phía server đi qua `aiserver.v1.AiService` (`d@11273783`):

| Method | Vị trí `h@` | Kết quả thử |
|---|---|---|
| `RunWebSearch` | 6850638 | Hỏi quyền host, rồi gọi RPC |
| `RunWebFetch` | 6850730 | Hỏi quyền host, rồi gọi RPC |
| `RunFalconWebSearch` | 6850681 | Chưa thử |
| `RunGenerateImage` | 6850773 | Harness từ chối vì câu hỏi không xin tạo ảnh; không có RPC |
| `RunGenerateVideo` | 6850821 | Chưa thử |
| `RunXSearch` | 6825286 | Chưa thử |
| `ClassifyAgentAutoReview` (bộ phân loại Smart Mode) | 6850911 | Chưa thử qua harness; Cursor++ đã có handler |

**Live test 31/12/2026 (token thật, `modelId:"default"`):** gọi trực tiếp `AiService/RunWebSearch`, `RunFalconWebSearch`, `RunWebFetch`, `RunXSearch`, `RunGenerateImage`, `RunGenerateVideo` trên `api2.cursor.sh` đều trả **HTTP 403 `permission_denied` (`ERROR_NOT_HIGH_ENOUGH_PERMISSIONS`)**: *"Developer, Sand, training, or local agent loop access required"*. Nghĩa là token + model default chưa đủ; server đòi ngữ cảnh local-agent-loop/`callSignature`/`turnToken` (harness lấy `callSignature` từ `toolCallPart` của model). Không có tool nào thực sự chạy. Vì vậy tuyến B/local không nên gọi các RPC này lên Cursor; tự cài local (web search/fetch dùng `handlers/agent/web.ts`; XSearch/image/video trả lỗi rõ ràng).

---

## 3. Điểm tuỳ biến BYOK

![Ba tuyến từ câu hỏi tới model của bạn](images/agent-harness/04-ba-tuyen-byok.svg)

### 3.1 So sánh ba tuyến

| | A. Đang dùng | B. Giữ vòng lặp Cursor | C. Private inference |
|---|---|---|---|
| Đường đi | `connect` → `RunSSE` → vòng lặp Cursor++ | `managed-local` → `RunInferenceSSE` → bộ dịch | File TOML trỏ thẳng tới API |
| Ưu | Đang chạy, kiểm soát toàn bộ | Prompt, tool, nén ngữ cảnh giống bản gốc | Cursor tự dịch ba kiểu API |
| Nhược | Phải tự đuổi theo tính năng mới của Cursor | Phải viết bộ dịch và bật gate | Vướng cổng team; vẫn gọi `AdmitRun`, `ReportUsage` |
| Vá file harness | Không | Không | Không |

**Khuyến nghị:** giữ A làm mặc định, thêm B như một công tắc thử nghiệm. Không chọn C.

Cơ chế tuyến C (FACT): nhánh này đòi team ở trạng thái `enabled`, từ chối khoá API theo lượt (`private-inference-byok-not-supported`, `d@7356585`) và gọi `PrivateInferenceService/AdmitRun` mỗi lượt (`d@11206966`) cùng `ReportUsage`. Muốn dùng C offline phải:
- Trả `team.enabled` trong `GetMe`/`GetTeams` local và giữ `isOnNewPricing`/privacy ở trạng thái phù hợp.
- Stub `PrivateInferenceService/AdmitRun` trả cho phép, `ReportUsage` trả `{}`; thêm rule cho cả service này.
- Trỏ file cấu hình private inference (TOML) tới provider của mình; `modelId` phải có trong catalog local (`AvailableModels`) thay vì catalog Cursor.
C vẫn phụ thuộc protocol `AdmitRun` và định dạng TOML của Cursor, trong khi A/B đã chạy được; vì vậy A/B là đường chính, C chỉ để tham khảo hoặc khi muốn Cursor tự chọn provider/model.

### 3.2 Tuyến B: các chỗ phải đổi

| # | Chỗ đổi | Việc làm cụ thể |
|---|---|---|
| 1 | `installer/src/agent-turn-route-guard.js` | Guard hiện đổi `managed-local` → `connect` khi `RunSSE` đã được chuyển về local. Thêm cờ (ví dụ `routes.json` `byokLocalLoop: true`) để guard **không** đổi khi bật tuyến B; giữ mặc định tắt để tuyến A không đổi. |
| 2 | Gate `agent_host_local_loop` | Gate mặc định `false`; host đọc tại `m@6276741` và `m@1523627`. Bật bằng một trong ba cách: (a) trả gate `true` trong `BootstrapStatsig` local; (b) ghi override vào storage `workbench.experiments.featureFlagOverrides` — `isDevUser` đã mở nhờ `ServerConfig` local; (c) vá trực tiếp điều kiện đọc gate trong `cursor-agent-host/dist/main.js` (và `daemon.cjs` nếu chạy daemon). |
| 3 | Rule định tuyến | Thêm vào **cả** `CCursor/Cursor++/src/server/data/defaults.ts` và `CCursor/installer/src/defaults.js` (cùng thứ tự, test so sánh): `aiserver.v1.InferenceService/RunInferenceSSE`, `aiserver.v1.InferenceService/RunInferencePoll` (nếu client dùng), `aiserver.v1.BidiService/BidiAppend` đã có. Thêm rule cho tool server nếu dùng: `AiService/RunWebSearch`, `RunWebFetch`, `RunFalconWebSearch`, `RunXSearch`, `RunGenerateImage`, `RunGenerateVideo`, `ClassifyAgentAutoReview`. |
| 4 | `server/handlers/agent/session.ts` | `appendMessage` đang giải mã mọi gói thành `AgentClientMessage`. Khi tuyến B chạy, `BidiAppend` mang `InferenceClientMessage`; phải giữ **byte thô** trong hàng đợi theo `requestId`/`appendSeqno`, biết luồng nào đang mở (`RunSSE` hay `RunInferenceSSE`) rồi mới giải mã. Gói có thể tới trước khi stream nhận mở, đến lệch thứ tự hoặc trùng khi retry. |
| 5 | `server/services/core/InferenceService.ts` | Viết `runInferenceSSE` (mục 3.3). Hiện file mới có 3 method unary được stub; cần thêm stream server, giữ `startRunInferenceImagePrecaption`, `recordAgentFollowupClassification`, `recordAgentPostTurnLabeling` như stub. |
| 6 | HTTP/1.1 | Giữ `ServerConfig.http2Config = FORCE_ALL_DISABLED`; router local chỉ chuyển HTTP/1.1. Trong bundle, client tự đổi `RunInference` bidi thành `RunInferenceSSE` + `BidiAppend` (`m@2808076`, `m@2714919`). Nếu host chọn daemon, bản daemon cũng phải chạy HTTP/1.1 (đã ép ở `patch-agent-host.js`). |
| 7 | `runReady` | Server local phải trả `resolvedModel`, `promptModelMetadata` hợp lệ, `acceptsClientHeartbeat`; không bật `requestCompression` nếu chưa muốn giải nén; điền `summarization` và `agent_token_limit` theo model để nén hội thọai đúng. |
| 8 | Model/tool server | `AiService/AvailableModels` local đã có danh sách provider; mỗi model phải kèm metadata (vendor/promptVersion/giới hạn token). Tool server-side chưa có RPC local: nối vào `handlers/agent/web.ts` cho web, ảnh/video trả lỗi rõ ràng. |

**Cách bật gate không cần sửa host:** khi `ServerConfig` local trả `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true`, renderer đặt context `isDevUser` và mở override. Ghi/ghi đè key `workbench.experiments.featureFlagOverrides` (định dạng `{ "agent_host_local_loop": true }` hoặc theo đúng schema StatSig override mà bundle đọc) trước khi mở cửa sổ agent; host main process đọc riêng một số gate như `agent_host_daemon_lifecycle`, nên nếu chạy daemon phải kiểm tra thêm nhánh main.

### 3.3 Hợp đồng của bộ dịch `InferenceService`

Đây là phần khó nhất của tuyến B. Bộ dịch nằm trong Fastify local, nhận luồng Connect server-streaming và phát lại đúng các khung mà harness mong đợi.

**Khung truyền Connect (HTTP/1.1):**

Mỗi message là `[flag:1][length:4 big-endian][payload protobuf]`. `flag = 0` là message thường; `flag & 2` là khung cuối chứa JSON (ví dụ `{}` khi thành công hoặc `{"error":{...}}`). Không cần HTTP/2. Fastify `fastifyConnectPlugin` đã lo phần này nếu handler là async generator yield object generated schema; nếu tự ghi raw stream thì phải đóng gói đúng 5 byte header.

**Luồng hai chiều khi bật HTTP/1.1:**

- Chiều client → server: các unary `BidiService/BidiAppend` mang `InferenceClientMessage`. Server gom theo `requestId` + `appendSeqno`, giữ byte thô, giải mã khi stream `RunInferenceSSE` đã mở.
- Chiều server → client: `InferenceService/RunInferenceSSE` trả `InferenceServerMessage` là một trong: `runReady`, `invocationResponse`, `invocationEnd`, `subagentModelsResolved`, `heartbeat`, `refreshAuth` (tên đúng theo gen `aiserver_v1_pb.ts`).
- Trong `invocationResponse{invocationId, response}`, `response` là `InferenceStreamResponse` with oneof parts: `textPart`, `toolCallPart`, `thinkingPart`, `usage`, `extendedUsage`, `responseInfo`, `providerMetadata`, `invocationId`, `error`, `imageDescriptions`, `lineageTags`.

**Chiều vào — `InferenceClientMessage`:**

| Case | Khi nào | Xử lý ở server local |
|---|---|---|
| `runRequest` | Đầu lượt | Lưu `requestedModel`, `agentMode`, conversation; trả `runReady{resolvedModel, promptModelMetadata, acceptsClientHeartbeat:true}`. |
| `invokeModel` | Harness gọi model | Đọc `invocationId`, `request` (`InferenceStreamRequest`), `purpose`, `toolCallBatches`, `deltaBase`, `configFingerprint`, `compressedRequest`. Chạy provider trong task riêng, stream frame về. |
| `cancelInvocation` | Người dùng dừng / harness huỷ | Tìm `invocationId`, gọi `AbortController.abort()`, đóng phần đó; các invocation khác vẫn chạy. |
| `finishRun` | Kết thúc lượt | Huỷ mọi task còn lại, đóng stream sau khi gửi nốt frame cần thiết. |
| `clientHeartbeat` | Định kỳ | Có thể bỏ qua hoặc trả `heartbeat`; không chặn. |
| `resolveSubagentModels` | Khi `runReady.accepts_subagent_model_resolution` bật | Trả `subagentModelsResolved`; bản đầu nên để cờ này tắt để tránh phải map model con. |
| `agentEvent`, `runRequestLog`, `firstCallTimings`, `deltaBaseSeed`, `resume` | Phụ trợ | Ghi log/ignore; nếu bật resume phải khôi phục blob/checkpoint. |

**`InferenceStreamRequest` cần dịch:**

- `messages[]`: role `INFERENCE_MESSAGE_ROLE_SYSTEM`, `_USER`, `_ASSISTANT`, `_TOOL`; nội dung gồm text, ảnh (đính kèm/URL), thinking (có `signature`), tool call (id/tên/args), tool result (id/tên/result/isError, có `experimentalContent`).
- `tools[]`: 17 tool đã thấy trong PoC (`Shell, Glob, Grep, AwaitShell, Read, Delete, StrReplace, Write, EditNotebook, TodoWrite, ReadLints, WebSearch, WebFetch, GenerateImage, AskQuestion, ListMcpResources, FetchMcpResource`), mỗi tool có schema JSON; phải map sang `tools` của provider.
- `providerDefinedTools[]`: tool do provider định nghĩa (web search native...), có thể bỏ qua bản đầu và chỉ dùng tool do harness khai báo.
- `requestedModel`, `modelConfig`, `conversationId`, `systemStaticPrefixLength`, `compactionTrigger`, `acceptedUnadvertisedToolNames`, `compactionEpoch`, `summarizedMessageCount`.
- `compressedRequest`: nếu server local **không** đặt `requestCompression` trong `runReady`, harness gửi raw; nếu đặt, phải giải `zstd`/`gzip` theo `encoding` (`node:zlib.zstdDecompressSync` / `gunzipSync`). Bản thử đã giải nén request 38.655 byte (zstd còn 15.241 byte) và chạy tiếp được.

**Chiều ra — map event provider sang `InferenceServerMessage`:**

| Event provider | Frame gửi harness |
|---|---|
| Bắt đầu invocation | `invocationResponse{invocationId:{invocationId:<id harness gửi>}, response:{invocationId:{invocationId:<id>}}}` |
| `thinking_delta` | `thinkingPart{text}` (không đặt `isFinal`) |
| `thinking_done` | `thinkingPart{text:'', signature, isFinal:true}` — giữ nguyên `signature` provider |
| `text_delta` | `textPart{text}` — **không** đặt `isFinal:true` cho chữ |
| Kết thúc text | `textPart{text:'', isFinal:true}` — chữ trong frame `isFinal` bị harness bỏ (`d@20078064`) |
| `tool_use_start` | `toolCallPart{toolCallId, toolName}` |
| `tool_use_delta` | `toolCallPart{toolCallId, args}` (chunk) |
| `tool_use_done` | `toolCallPart{toolCallId, toolName, args:<JSON đầy đủ>, isComplete:true}` |
| Kết thúc invocation | `usage{promptTokens, completionTokens, totalTokens}`, `extendedUsage{inputTokens, outputTokens, maxTokens}` (bắt buộc có output tokens, thiếu thì bị báo `nal.empty_response`), `responseInfo{id, model, createdAt, messages:[]}`, rồi `invocationEnd{invocationId}`. |
| Lỗi | `error{...}` với loại `INPUT_TOKEN_LIMIT`, `OUTPUT_TOKEN_LIMIT`, `RATE_LIMIT`, `AUTHENTICATION`, `PERMISSION`, `OVERLOADED`, `CONTENT_FILTER`, `UNKNOWN`; đóng invocation, không đóng cả run nếu còn invocation khác. |

**`runReady` và metadata bắt buộc:**

- `runReady.resolvedModel`: model đã chọn, lấy từ `requestedModel` hoặc default model; phải khớp model trong `AvailableModels`.
- `runReady.promptModelMetadata`: bắt buộc có; thiếu bị dừng với `metadata-unavailable` (`d@20089656`); `vendor` ∈ `anthropic|openai|google|xai|zai|cursor|unknown`; `promptVersion` ∈ `dsv3-1018|dsv3-1205|cursor-0226|latest|gpt5-codex|codex-cloud|haiku`; `promptVersion` lạ → `unrecognized-model-family` (`d@20089836`). Có thể lấy mẫu `pinned-run-ready-metadata.json` trong daemon (`d@11273783`) rồi sửa `vendor`/`promptVersion`/`selfIdentityName`/`agent_token_limit`.
- `runReady.acceptsClientHeartbeat: true` để harness không cảnh báo; `requestCompression` để trống bản đầu; `summarization` và `agent_token_limit` điền theo model nếu muốn nén hội thoại dài (`d@20118915`, `d@8752439`).
- Nếu muốn harness tự tóm tắt: đặt `supports_self_summary` trong `runReady`; nếu không, server local tự nén hoặc tăng `agent_token_limit` đủ lớn cho model.
- `acceptsDeltaInvocations`: **không bật** bản đầu; không bật thì mỗi `invokeModel` gửi đủ lịch sử, dễ dịch; bật thì phải xử lý `deltaBaseSeed`/delta.

**Khung handler có xử lý song song và huỷ (mã minh họa TypeScript, chạy được sau khi nối `providerRuntime`):**

```ts
// Cursor++/src/server/services/core/InferenceService.ts (phần cần viết)
type Invocation = { abort: AbortController; done: Promise<void> }

async function* runInferenceSSE(ctx) {
  const out = new AsyncQueue<InferenceServerMessage>()
  const invocations = new Map<string, Invocation>()
  let closed = false

  // Task đọc message client từ queue byte thô của requestId
  const reader = (async () => {
    for await (const raw of rawClientFrames(ctx.requestId)) {
      const msg = InferenceClientMessage.fromBinary(raw)
      switch (msg.message.case) {
        case 'runRequest': {
          const v = msg.message.value
          out.push(runReady({
            resolvedModel: v.requestedModel,
            promptModelMetadata: metadataFor(v.requestedModel),
            acceptsClientHeartbeat: true,
          }))
          break
        }
        case 'invokeModel': {
          const v = msg.message.value
          const abort = new AbortController()
          const task = streamToOneInvocation(v, abort.signal, out)
            .catch((e) => out.push(errorResponse(v.invocationId, toInferenceError(e))))
            .finally(() => invocations.delete(v.invocationId.invocationId))
          invocations.set(v.invocationId.invocationId, { abort, done: task })
          break
        }
        case 'cancelInvocation': {
          invocations.get(msg.message.value.invocationId?.invocationId)?.abort.abort()
          break
        }
        case 'finishRun': {
          for (const inv of invocations.values()) inv.abort.abort()
          await Promise.allSettled([...invocations.values()].map(x => x.done))
          closed = true; out.close(); return
        }
      }
    }
    closed = true; out.close()
  })()

  try {
    for (;;) {
      const item = await out.shift()
      if (item === DONE) return
      yield item
    }
  } finally {
    for (const inv of invocations.values()) inv.abort.abort()
    await reader.catch(() => {})
  }
}

async function streamToOneInvocation(v, signal, out) {
  const id = v.invocationId
  out.push(invocationResponse(id, { invocationId: id })) // bắt buộc, tránh mismatch
  const { provider, request } = toLLMRequest(v.request)
  let usage = { inputTokens: 0, outputTokens: 0, maxTokens: 200000 }
  for await (const ev of provider.stream(request, { signal })) {
    if (signal.aborted) break
    if (ev.type === 'thinking_delta') out.push(invocationResponse(id, { thinkingPart: { text: ev.text } }))
    if (ev.type === 'thinking_done') out.push(invocationResponse(id, { thinkingPart: { text: '', signature: ev.signature, isFinal: true } }))
    if (ev.type === 'text_delta') out.push(invocationResponse(id, { textPart: { text: ev.text } }))
    if (ev.type === 'tool_use_start') out.push(invocationResponse(id, { toolCallPart: { toolCallId: ev.id, toolName: ev.name } }))
    if (ev.type === 'tool_use_delta') out.push(invocationResponse(id, { toolCallPart: { toolCallId: ev.id, args: ev.argsDelta } }))
    if (ev.type === 'tool_use_done') out.push(invocationResponse(id, { toolCallPart: { toolCallId: ev.id, toolName: ev.name, args: JSON.stringify(ev.args), isComplete: true } }))
    if (ev.type === 'usage') usage = ev.usage
  }
  if (signal.aborted) return // gửi frame lỗi huỷ nếu client cần; không gửi invocationEnd thành công
  out.push(invocationResponse(id, { textPart: { text: '', isFinal: true } })) // luôn gửi mẩu cuối rỗng
  out.push(invocationResponse(id, { usage: toUsage(usage) }))
  out.push(invocationResponse(id, { extendedUsage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, maxTokens: usage.maxTokens } }))
  out.push(invocationResponse(id, { responseInfo: { id: 'resp_' + id.invocationId, model: v.request.requestedModel?.modelId ?? '', createdAt: String(Date.now()), messages: [] } }))
  out.push(invocationEnd(id))
}
```

`AsyncQueue` ở trên là hàng đợi có backpressure: `push` phải chờ consumer lấy nếu buffer đầy; `out.shift()` trả `DONE` khi đóng. Khi bật song song nhiều invocation, mọi `out.push` phải đi qua cùng một hàng đợi tuần tự để harness không thấy các frame trộn invocation. Với `finishRun` phải `abort` mọi provider stream và chờ chúng thoát trước khi đóng HTTP stream, nếu không sẽ rò request.

**Chuyển đổi message (bảng đầy đủ):**

| Harness (`InferenceCoreMessage`) | Cursor++ `LLMMessage` | Anthropic Messages | OpenAI Chat Completions |
|---|---|---|---|
| `SYSTEM` | `system` | `system` | message `system` / `instructions` |
| `USER` text | `user` | `content: [{type:'text', text}]` | `role:'user', content` |
| `USER` ảnh | `user` + `image` | block `image` (`base64`/`url`) | `image_url` / `input_image` |
| `ASSISTANT` text | `assistant` | `content` text | `assistant.content` |
| `ASSISTANT` thinking | `assistant` + `thinking` | block `thinking` + `signature` | reasoning metadata (nếu provider hỗ trợ) |
| `ASSISTANT` tool call | `tool_use` | block `tool_use` | `tool_calls: [{id, type:'function', function:{name, arguments}}]` |
| `TOOL` result | `tool_result` | block `tool_result` (`tool_use_id`, content, `is_error`) | role `tool` (`tool_call_id`, content) |
| `tools[]` | `LLMTool` | `input_schema` | `function.parameters` |
| `tool_choice`, `parallel_tool_calls`, `temperature`, `max_tokens` | `request` options | map tương ứng | map tương ứng |

**Năm bẫy đã kiểm chứng bằng PoC:**

1. `textPart` có `isFinal:true` kèm chữ bị bỏ; phải gửi chữ ở frame thường, cuối cùng gửi `isFinal:true` với text rỗng.
2. Thiếu `outputTokens` trong `extendedUsage` → harness báo `nal.empty_response`.
3. Thiếu `invocationId` trong `invocationResponse` → `Invocation ID mismatch`; luôn gửi đầu tiên.
4. `begin_edit`/tool/thinking phải đúng thứ tự; `toolCallPart` streaming phải cùng `toolCallId` ở start/delta/done.
5. Request đầu tiên đã ~38,7 KB (system + 17 tool + lịch sử); model nhỏ phải kiểm tra tool-calling và context window trước khi chọn.

### 3.4 Chọn model, xác thực, cập nhật

- **Chọn model:** danh sách lấy từ `AiService/AvailableModels`, đã trả từ local. Mỗi model cần thêm một `promptModelMetadata`: vendor, `promptVersion`, giới hạn token.
- **Xác thực:** bộ dịch bỏ qua token Cursor và dùng khoá trong `~/.ccursor/providers.json`. Harness có thể nhận yêu cầu làm mới thông tin xác thực, nhưng server local không cần gửi.
- **Cập nhật:** giữ `updateMode=none` và bản vá updater. Giao thức có thể đổi theo từng bản.
- **Callback của host:** giữ nguyên `privacyMode`, `checkFeatureGate` và phần thực thi tool.

### 3.5 Vá thẳng trong harness và bỏ kiểm chữ ký (nếu thực sự cần)

Ba cách, xếp theo độ bền:

**Cách 1 — không đụng file harness (khuyến nghị cho app Cursor).**
- Với tuyến B: host truyền `backendTransport` vào `activate`; mọi RPC đi qua transport đó. Server local nhận `InferenceService/RunInferenceSSE` nhờ rule định tuyến; harness không biết gì. Không có sha256/chữ ký nào bị đổi.
- Nếu muốn adapter nằm ngay trong tiến trình host: vá `cursor-agent-host/dist/main.js` chỗ gọi `activate` (và `daemon.cjs` nếu dùng daemon) để bọc `backendTransport` bằng adapter của mình. Chỉ sửa host, cập nhật checksum extension theo installer; file harness vẫn nguyên chữ ký.

**Cách 2 — thay `inferenceClient` bên trong harness.**
- Trong `agent-harness.cjs`, `activate` tạo `inferenceClient:s0(Ket,...)` tại `h@6880986` và `agentToolsClient:HQe(...)` tại `h@6881012`. Có thể thay `s0`/`Ket` bằng client tự viết hoặc bọc `backendTransport` ngay trước khi tạo client.
- File harness bị đổi → phải cập nhật `bytes` + `sha256` của `agent-harness.cjs` trong `manifest.json`.
- `manifest.sig` không ký lại được (chỉ Cursor giữ private key), nên phải tắt kiểm chữ ký trong host (xem cách 3). Mỗi bản Cursor mới phải dò lại vị trí `h@6880986`; không nên dùng làm đường chính.

**Cách 3 — vá loader/verifier trong host (dùng khi muốn sửa bất kỳ phần nào của harness).**
Các bước thực hiện trên bản copy, giữ backup:

1. **Tắt kiểm chữ ký manifest** ở cả hai nơi:
   - `cursor-agent-host/dist/main.js`: policy chữ ký được dựng trong loader (`m@6149694–6155200`), `signedManifest`/`verifyManifestSignature` gọi khi nạp (`m@2154721`). Chỗ dễ vá nhất là chỗ policy trả `enforce:true` → đổi thành `enforce:false`, hoặc chỗ so `verdict.status === "valid"` → cho luôn `valid`. Kiểm tra cả `require` stage trong policy.
   - `cursor-agent-host/dist/agent-host-daemon/dist/bin/daemon.cjs`: policy tương ứng (`d@7523404–7524093`), verifier `d@11495903`; vá cùng kiểu. Nếu không vá daemon, daemon sẽ từ chối generation đã sửa và rơi về bản đóng kèm.
   - Khoá công khai (SPKI) nằm trong daemon (`d@1972421`); `manifest.sig` là DSSEv1 PAE: `DSSEv1 <len(payloadType)> <payloadType> <len(manifest)> ` + bytes manifest, ký ECDSA P-256 (sha256) và P-384 (sha384). Không thể tạo chữ ký mới nếu không có private key; chỉ có thể bỏ qua kiểm tra.
2. **Cho phép module mới nếu cần:** loader dùng `vm.compileFunction` và `require` chỉ cho module có sẵn của Node + 4 native (`d@11459365`). Nếu harness sửa đổi cần thêm package, nới `isHostProvidedNative`/`require` trong loader, hoặc bundle mọi thứ vào một file CJS.
3. **Cập nhật manifest:** sửa `bytes` và `sha256` trong `manifest.json` cho file đã đổi; nếu loader vẫn kiểm kích thước/sha256 (`d@11459365`, `m@2128760`) thì hai giá trị này phải khớp. Nếu bước 1 đã tắt cả phần kiểm file thì có thể bỏ qua, nhưng nên cập nhật cho đúng.
4. **Chặn updater ghi đè:** giữ `patch-main.js` (đã tắt updater trong `out/main.js`) và `cursor.agentHost.updateMode=none`; nếu không, generation mới tải về sẽ thay bản vá.
5. **Test lại:** chạy `00-verify`/`01-load`/`02-turn` với loader riêng, rồi mở app thật kiểm tra host nhận generation đã sửa (log host phải ghi generation hiện tại, không rơi về fallback).

**Cách 4 — dùng loader riêng (SDK):** không cần vá chữ ký hay manifest; xem mục 5. Đây là cách sạch nhất để chạy harness ngoài Cursor.

## 4. Phương án local hoàn toàn

**Tóm tắt:** giữ Fastify hiện có, thêm bộ dịch của tuyến B, trỏ provider tới model chạy trên máy.

### 4.1 Giao thức cần có

| Nhóm | Endpoint | Trạng thái |
|---|---|---|
| Agent tuyến A | `AgentService/RunSSE`, `BidiService/BidiAppend` | Có |
| Agent tuyến B | `InferenceService/RunInferenceSSE` | **Chưa có** |
| Tool server | `AiService/RunWebSearch`, `RunWebFetch`, … | Chưa có ở dạng RPC; logic web đã có trong `handlers/agent/web.ts` |
| Model | `AiService/AvailableModels`, `GetDefaultModel` | Có |
| Danh tính | `/auth/*`, `GetMe`, `AuthService` | Có |
| Cấu hình | `ServerConfigService` | Có |
| Gate | `AnalyticsService/BootstrapStatsig` | **Vẫn đi Cursor** |

### 4.2 Model local

Cursor++ hỗ trợ 9 loại provider (`server/handlers/llm/providerRuntime.ts`), gồm `openai-chat`. Ollama, LM Studio, vLLM và llama.cpp thường cung cấp API kiểu OpenAI, nên có thể nối qua loại này (INFERENCE, chưa thử).

Lưu ý khi dùng model nhỏ: riêng yêu cầu đầu tiên đã khoảng 38,7 KB prompt và khai báo tool. Model cần hỗ trợ gọi tool và có cửa sổ ngữ cảnh đủ rộng.

### 4.3 Giữ harness hay thay vòng lặp?

| Tiêu chí | Giữ vòng lặp Cursor (B) | Vòng lặp Cursor++ (A) |
|---|---|---|
| Giống trải nghiệm gốc | Cao | Trung bình |
| Tự kiểm soát prompt | Thấp | Cao |
| Rủi ro khi Cursor đổi bản | Giao thức `InferenceService` | Giao thức `AgentService` |
| Hợp với model nhỏ | Kém, prompt dài | Tốt hơn, tự rút gọn được |

Nên giữ cả hai và cho chọn theo model.

---

## 5. Tách thành SDK

![Bốn lớp của SDK tách rời](images/agent-harness/05-lop-sdk-tach-roi.svg)

Có hai đường tách, dùng chung phần lớn hạ tầng:

- **Đường H — dùng harness của Cursor làm engine hộp đen.** SDK tự viết loader, host và adapter model; harness không bị sửa, không cần chữ ký Cursor. Đã PoC chạy một lượt agent hoàn chỉnh ngoài Cursor.
- **Đường C — tách vòng lặp Cursor++.** SDK dùng lại `CCursor/Cursor++/src/server/handlers/agent` + `handlers/llm`, bỏ phần Fastify/Connect và UI; dễ sửa prompt, dễ chạy model nhỏ, không phụ thuộc file nén của Cursor.

Khuyến nghị: làm **Đường H** trước cho trọn vòng lặp Cursor (PoC đã có), sau đó thêm adapter của **Đường C** làm backend thay thế cho model nhỏ/không cần tool gốc của Cursor. Cả hai dùng chung `transport` + `adapter` + `tool registry`.

### 5.1 Đánh giá kỹ thuật Đường H

| Vấn đề | Mức | Chi tiết |
|---|---|---|
| File harness | Trung bình | 6.882.280 byte, bundle từ 2.473 input; dùng như hộp đen. Sửa bên trong cần dò lại offset mỗi bản Cursor. |
| Loader | Thấp | `vm.compileFunction` + `createRequire`; SDK tự làm loader nên **không** dùng kiểm chữ ký của Cursor. Có thể tự kiểm sha256 để ghim đúng generation. |
| Native | Trung bình | Manifest khai báo `@anysphere/tree-chunk-napi`, `@napi-rs/canvas`, `tree-sitter`, `tree-sitter-bash`. PoC thay cả 4 bằng Proxy stub; khi chạy thật, `tree-sitter().setLanguage` là native được gọi sớm nhất. SDK có thể map các tên này sang package npm tương ứng (`tree-sitter`, `tree-sitter-bash`, `@napi-rs/canvas`), còn `@anysphere/tree-chunk-napi` phải tự cài hoặc thay bằng chunker khác. |
| Worker | Thấp | `worker.js` (pool piscina), `diff-worker.js`, `diff-patch-worker.js`, `pdf-worker.js`, `pdf.worker.mjs`, `pdfjs-cmaps.bin` phải nằm cạnh `agent-harness.cjs`; worker_threads của Node nên dùng đúng đường dẫn `__dirname`. |
| Host contract | Việc chính | Phải tự trả lời `execServerMessage` (tool), `kvServerMessage` (blob), `conversationCheckpointUpdate`, `interactionQuery` (hỏi quyền), `requestContextArgs`. PoC đã cài tối thiểu 3 tool message + blob/checkpoint; còn shell/write/MCP cần bổ sung. |
| Protocol | Việc chính | `transport.call` nhận Connect envelope 5 byte; SDK phải cung cấp `backendTransport {unary, stream}` và một vòng đọc `AgentService/Run` (stream hai chiều). Đã có mẫu chạy được trong PoC. |
| Phiên bản | Cao | Tên biến nén như `Ket`, `zet` đổi mỗi generation; API nội bộ `box.zet` chỉ dùng để đi nhanh trong PoC, SDK thật nên sinh schema từ `src/Cursor++/server/gen` hoặc đọc descriptor từ manifest. |

### 5.2 Hợp đồng tối thiểu để nạp harness

Mã loader đã chạy thật (rút gọn từ `poc/agent-harness/smoke/load.cjs`):

```js
// loader.cjs — nạp generation harness như host của Cursor nhưng không kiểm chữ ký Cursor.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire, isBuiltin } = require('module');

function loadHarness(harnessDir, { nativeMap = {} } = {}) {
  const entry = path.join(harnessDir, 'agent-harness.cjs');
  const req = createRequire(entry);
  const used = new Set();
  const stub = (id) => new Proxy(function () {}, {
    get: (t, k) => k === 'then' ? undefined : k === '__esModule' ? false : stub(id + '.' + k),
    apply: () => { used.add(id); return undefined; },
    construct: () => stub(id + '()'),
  });
  const requireFn = (id) => {
    if (isBuiltin(id)) return req(id);
    if (nativeMap[id]) return nativeMap[id];
    used.add(id); return stub(id);
  };
  const module = { exports: {} };
  const source = fs.readFileSync(entry, 'utf8');
  vm.compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname'],
    { filename: entry })(module.exports, requireFn, module, entry, harnessDir);
  return { mod: module.exports, used };
}
```

- `manifest.json` không bắt buộc với SDK; nếu muốn ghim generation, tự đọc `manifest.files[entry].sha256` và `crypto.verify` với chữ ký của mình. Có thể dùng `manifest.json` gốc chỉ để biết danh sách worker/native/capabilities.
- **Native map cho chạy thật:** `require('tree-sitter')` → package npm; `require('tree-sitter-bash')` → grammar; `require('@napi-rs/canvas')` → canvas; `@anysphere/tree-chunk-napi` → thay bằng package chunker hoặc stub nếu không dùng tool cần nó. PoC cho thấy lúc nạp chỉ gọi `tree-sitter().setLanguage`, không gọi native nào khác.
- Nếu cần debug bundle: `sourceURL` hoặc `vm.Script` với `filename` giúp stack trace chỉ đúng file; không cần bật `--inspect`.

### 5.3 Hợp đồng host ↔ harness

**`activate(options)` trả về:**

| Trường | Kiểu | SDK phải cung cấp |
|---|---|---|
| `backendTransport.unary(service, method, signal, timeoutMs, headers, request)` | Promise<ConnectResponse> | Gọi model/provider hoặc server local; trả object có `stream:false, service, method, header, trailer, message`. |
| `backendTransport.stream(service, method, signal, timeoutMs, headers, input)` | Promise<ConnectResponse> | `input` là async iterable các `{message}` client; trả `stream:true` + `message` async iterable server. Dùng cho `AgentService/Run`, `InferenceService/RunInference*`, `RunWebSearch`… |
| `privacyMode` | number/boolean | Chế độ riêng tư; harness dùng để quyết định có gọi tool server/telemetry hay không. |
| `checkFeatureGate(name)` | Promise<boolean> | Trả gate local (đặc biệt `agent_host_local_loop`, tool web, subagent). |
| `telemetry {tags, log, increment, distribution, gauge}` | object | Log ra console/file; không gửi Cursor. |
| `module` | manifest info | `generation`, `label`, `version`, `capabilities`, `source`. |
| `reactToMessage?`, `maxShellBlockUntilMs?`, `enforcesSubagentSteerAdmission?` | tuỳ chọn | Mặc định bỏ qua ở bản đầu. |

**`transport.call({httpVersion, url, method, header, body, signal})`:** PoC gọi `AgentService/Run` với URL `https://agent-harness.local/agent.v1.AgentService/Run`, body là async iterable các frame `[flag][len][AgentClientMessage]`. Kết quả là `{status, header, body}` với `body` async iterable frame `AgentServerMessage`; SDK tự chạy vòng lặp này trong tiến trình, không cần mở cổng HTTP thật (nhưng có thể expose Fastify nếu muốn).

**Vòng lặp host tối thiểu SDK phải cài:**

1. Gửi frame đầu `runRequest` (conversationState, conversationId, requestedModel, action.userMessageAction.requestContext.env…).
2. Đọc frame server:
   - `kvServerMessage` case `setBlobArgs` → lưu `blobId → blobData` vào store (Map/SQLite), trả `kvClientMessage{id, setBlobResult:{}}`; case get → trả `getBlobResult{blobData: base64}`.
   - `execServerMessage` → theo `execId`/`toolCallId` chạy tool rồi trả `execClientMessage{id, execId, <result>}` + `execClientControlMessage{streamClose:{id}}` cho tool streaming.
   - `conversationCheckpointUpdate` → lưu checkpoint (round, blob refs, token usage).
   - `interactionUpdate` → phát event UI (`textDelta`, `thinkingDelta`, `toolCallStarted`, `toolCallCompleted`, `stepCompleted`, `turnEnded`, `heartbeat`, `tokenDelta`…).
   - `interactionQuery` → hỏi quyền (web search/fetch, shell…) rồi trả `interactionResponse` tương ứng.
3. Khi kết thúc: gửi `finishRun{turnCompleted}`; đóng input stream; giải phóng worker/prewarm.
4. Tool host cần có tối thiểu: `Read`, `Write`, `StrReplace`, `Delete`, `Shell`, `Glob`, `Grep`, `AwaitShell`, `TodoWrite`, `ReadLints`; các tool MCP nhận danh sách từ client và trả `CallMcpTool`/`ListMcpResources`/`FetchMcpResource`. Với bản đầu có thể trả lỗi rõ ràng cho tool chưa hỗ trợ; harness sẽ hiển thị lỗi tool và tiếp tục.
5. Subagent: `Task` tool gọi lại chính host (spawn session con) hoặc trả lỗi; `resolve_subagent_models` chỉ cần khi bật `accepts_subagent_model_resolution`.

**Hợp đồng tool message (mẫu đã chạy):**

```js
// host nhận execServerMessage
if (msg.case === 'execServerMessage') {
  const call = msg.value;
  if (call.message.case === 'readArgs') {
    const { path, maxChars } = call.message.value;
    const content = await readFile(path, maxChars); // cắt theo maxChars
    send({ execClientMessage: { id: call.id, execId: call.execId, readResult: {
      success: { path, content, totalLines: content.split('\n').length, fileSize: String(byteLength(content)) }
    }}});
    send({ execClientControlMessage: { streamClose: { id: call.id } } });
  }
  // writeArgs/strReplaceArgs/shellArgs/... tương tự; lỗi trả { failure: { error: ... } }
}
```

### 5.4 Adapter model dùng chung với tuyến B

Toàn bộ map message và frame ở mục 3.3 dùng lại nguyên vẹn: SDK cung cấp `backendTransport` nhận `InferenceService/RunInferenceSSE` hoặc `RunInference` (bidi) và trả frame; hoặc SDK có thể gọi thẳng `providerRuntime` của Cursor++ nếu muốn dùng 9 provider có sẵn. Bản đầu nên chọn một adapter (Anthropic hoặc OpenAI) và map:

- `runReady` → `resolvedModel` + `promptModelMetadata` (vendor/promptVersion/agentTokenLimit lấy từ bảng local).
- `invokeModel` → `toLLMRequest` (role/content/tool/ảnh/thinking) → provider.stream → `toInferenceFrames` (mục 3.3).
- `RunWebSearch`/`RunWebFetch` → gọi `handlers/agent/web.ts` hoặc fetch trong SDK; `RunGenerateImage/Video`/`RunXSearch` trả lỗi `UNSUPPORTED` ở bản đầu.
- `RecordAgentFollowupClassification`/`RecordAgentPostTurnLabeling` → trả `{}` local.

### 5.5 Cấu trúc SDK đề xuất

```text
my-agent-sdk/
  package.json              type: module; exports: createAgent, events, tools
  src/loader.ts             loadHarness() (vm.compileFunction, nativeMap, sha pin)
  src/protocol/             agent_v1_pb.ts + aiserver_v1_pb.ts (copy/regenerate từ Cursor++ gen)
  src/host/transport.ts     backendTransport unary/stream; adapter Anthropic/OpenAI/Gemini
  src/host/session.ts       vòng lặp AgentService/Run; queue; cancel; timeout
  src/host/store.ts         blob + checkpoint + transcript (SQLite/JSON)
  src/host/tools/*.ts       read/write/edit/shell/glob/grep/await/lints
  src/host/mcp.ts           MCP client; CallMcpTool/ListMcpResources
  src/host/approve.ts       policy: auto-approve, hỏi callback, deny
  src/host/interactions.ts  map interactionQuery ↔ event người dùng
  src/events.ts             event union: text_delta, thinking_delta, tool_call, tool_result, ...
  src/index.ts              createAgent(), agent.run(), agent.resume(), agent.cancel()
  worker/                   copy từ generation: worker.js, diff-*.js, pdf-worker.js, pdf.worker.mjs, pdfjs-cmaps.bin
```

API mục tiêu:

```ts
const agent = await createAgent({
  harnessDir: '~/.cursor/agent-harness/current',
  model: { provider: 'anthropic', modelId: 'claude-sonnet-4', apiKey: process.env.ANTHROPIC_API_KEY },
  cwd: process.cwd(),
  tools: ['read', 'write', 'edit', 'shell', 'grep', 'glob'],
  approve: async (req) => true,           // hoặc callback UI
  store: { kind: 'sqlite', path: '.agent/sessions.db' },
});
const session = agent.session({ sessionId: 'demo' });
for await (const ev of session.run('đọc hello.txt và tóm tắt')) {
  if (ev.type === 'text_delta') process.stdout.write(ev.text);
  if (ev.type === 'tool_call') console.log('tool:', ev.name, ev.args);
}
```

### 5.6 Lưu phiên, nối lại, huỷ

- **Blob:** mỗi blob có `blobId` 32 byte; lưu content + metadata; `kvServerMessage` set/get trả base64. Dùng SQLite bảng `blobs(id BLOB PRIMARY KEY, data BLOB, created_at)`.
- **Checkpoint:** lưu `conversationInstanceId`, round, `tokenDetails`, blob refs của history; khi resume gửi lại checkpoint/khởi tạo conversation state tương ứng. PoC cho thấy một lượt tạo 5 checkpoint; harness không tự lưu bền.
- **Huỷ:** `AbortController` cho `transport.call`; gửi `cancelAction`/`finishRun`; chờ worker dừng; đóng stream và trả `turnEnded`.
- **Nhiều phiên:** mỗi session một `AgentService/Run` stream riêng; tách store theo `conversationId`; không dùng chung mutable queue giữa các session.
- **Prewarm:** `transport.prewarm`/`disposePrewarmed` có trong hợp đồng; bản đầu bỏ qua (host Cursor giữ 45 giây), không ảnh hưởng chức năng.

### 5.7 Đường C — tách vòng lặp Cursor++ thành SDK

Vòng lặp agent của Cursor++ đã là mã nguồn mở trong repo này, không phụ thuộc harness nén:

- **Agent loop:** `CCursor/Cursor++/src/server/handlers/agent/agentOrchestrator.ts`, `conversationRuntime.ts`, `session.ts`, `stream.ts`, `blobStore.ts`, `checkpointManager.ts`, `compactLocal.ts`, `compactRemote.ts`, `contextCatalog.ts`, `toolRegistry.ts`, `toolRuntime.ts`, `toolkit/definitions/*.ts`.
- **LLM/provider:** `CCursor/Cursor++/src/server/handlers/llm/providerRuntime.ts`, `anthropic.ts`, `openai-chat.ts`, `openai-responses.ts`, `gemini.ts`, `ollama-cloud.ts`, `claude-agent.ts`, `github-copilot.ts`, `conversationCodec.ts`, `conversationPolicy.ts`, `types.ts`, `stream` (nằm trong conversationRuntime/stream).
- **Protocol/schema:** `src/server/handlers/agent/protocol/*`, `src/server/gen/*_pb.ts`.
- **Phụ thuộc cần bỏ khi tách:** Fastify/Connect route, `logger`, state toàn cục (`sessions`, `config`), HTTP router, `blobStore` đọc `~/.ccursor/cursor.db` cố định, `providerRuntime` đọc `~/.ccursor/providers.json`. Thay bằng interface injectable: `SessionStore`, `ProviderRegistry`, `ToolHost`, `ApprovalPolicy`, `Logger`.
- **Đóng gói:** tạo package `@your/agent-core` export `createAgentRuntime({store, provider, tools, events})`; adapter cung cấp `run(userMessage)` trả async event stream; giữ nguyên codec message + vòng lặp tool.
- **Lợi ích:** prompt và tool tự do sửa, hỗ trợ model nhỏ/context ngắn, không phụ thuộc generation Cursor, dễ test unit trong repo. **Nhược:** khác trải nghiệm gốc (thiếu một số tool/prompt tinh chỉnh của Cursor); phải giữ tương thích với giao thức `AgentService` nếu muốn dùng chung UI Cursor.

### 5.8 Thứ tự làm SDK

1. **PoC 1 (xong):** loader + activate + một lượt model giả + tool Read, không mạng (~155 ms nạp, ~250 ms lượt, 5 checkpoint, 14 blob).
2. **PoC 2:** thay model giả bằng Anthropic/OpenAI thật; thêm Write/StrReplace/Shell/Grep; chạy trong thư mục tạm; bật `nonet.sb` chỉ cho phép localhost/provider.
3. **PoC 3:** lưu/nối tiếp phiên, cancel giữa lượt, nén hội thoại dài (`agent_token_limit`), subagent tối thiểu, lỗi provider.
4. **SDK dùng được:** native thật (`tree-sitter`, canvas), worker pool, MCP, approval UI, test nhiều generation; publish dưới dạng CLI + library.

## 6. Kế hoạch kiểm thử

| # | Kiểm gì | Cách làm | Đạt khi |
|---|---|---|---|
| 1 | Nạp harness | `01-load.cjs` | `activate` và `dispose` không lỗi. **Đã đạt** |
| 2 | Một lượt có tool | `02-turn.cjs` | Chữ đúng, tool chạy 1 lần. **Đã đạt** |
| 3 | Chữ ký | `00-verify.cjs` | Gốc đúng, sửa 1 byte thì sai. **Đã đạt** |
| 4 | Bộ dịch | Phát lại phản hồi mẫu của từng provider | Khung ra đúng thứ tự |
| 5 | `RunInferenceSSE` + `BidiAppend` | Client Connect thật tới server local; gửi gói đảo thứ tự | Không mất gói, không treo |
| 6 | Lỗi và huỷ | Giả lỗi 401, 429, 529, đứt mạng, bấm Stop | Báo đúng loại, provider ngừng chạy |
| 7 | Nén ngữ cảnh | Hội thoại vượt `agent_token_limit` | Tóm tắt rồi chạy tiếp |
| 8 | BYOK trên app | Bật tuyến B, hỏi một câu có tool | Log local có `RunInferenceSSE` |
| 9 | Không gọi Cursor | Chặn mọi tên miền Cursor bằng tường lửa, ghi lại lần thử kết nối | Agent vẫn chạy; danh sách kết nối bị chặn được rà hết |
| 10 | Khởi động chưa đăng nhập | Hồ sơ người dùng mới, `--user-data-dir` tạm | Vào được app không cần tài khoản thật |
| 11 | Cập nhật | Để app chạy hơn 5 phút | Không có yêu cầu tới `agent-host-harness/` |

Chạy lại các bài đã đạt:

```bash
sandbox-exec -f poc/agent-harness/smoke/nonet.sb node poc/agent-harness/smoke/00-verify.cjs
sandbox-exec -f poc/agent-harness/smoke/nonet.sb node poc/agent-harness/smoke/01-load.cjs
sandbox-exec -f poc/agent-harness/smoke/nonet.sb node poc/agent-harness/smoke/02-turn.cjs
```

**Chỉ chạy app thật mới biết:** giá trị gate theo tài khoản; client có thật sự chọn SSE cho `RunInference` khi ép HTTP/1.1 hay không; giao diện có chịu được stub rỗng không; native thật trên máy; hành vi khi Statsig bị chặn.

---

## 7. Danh mục phụ thuộc máy chủ Cursor

Trạng thái theo `installer/src/defaults.js` hiện tại:

- **Local:** server local trả lời có nghĩa.
- **Stub:** trả rỗng hoặc từ chối để app không lỗi.
- **Đi thẳng:** vẫn tới Cursor.
- **Tắt:** đã vá hoặc tắt bằng cài đặt.

Cột "Chặn bỏ đăng nhập" trả lời: thiếu nó thì có vào và dùng agent được không?

Số "đang mở" là số method workbench có vẻ gọi mà chưa có rule. Con số do quét tự động theo tên hàm nên **có nhiễu**, chỉ dùng để thấy quy mô.

### 7.1 Đăng nhập và danh tính

| Endpoint | Mục đích | Trạng thái | Thay bằng | Chặn bỏ đăng nhập |
|---|---|---|---|---|
| `/auth/login_intent` | Bắt đầu đăng nhập gắn khoá thiết bị | Có rule, server local không có route nên trả 404 (đủ để bỏ khoá thiết bị) | Giữ | Có, đã xử lý |
| `/auth/poll` | Lấy token | Local, JWT giả | Giữ | Có, đã xử lý |
| `/auth/logout` | Đăng xuất | Local | Giữ | Không |
| `/oauth/token` (main process) | Làm mới token gắn DPoP | Đi thẳng, router không thấy | Không dùng token `session_rt_` | Có, nếu còn phiên thật |
| `DashboardService/GetMe` | Hồ sơ | Local | Giữ | Có, đã xử lý |
| `AuthService/*` | Email, privacy | Local cho method cần; còn lại chưa có handler | Thêm khi log báo lỗi | Không |
| `/auth/use-mc-auth-sot`, OAuth xAI | Đăng nhập xAI | Đi thẳng, nhiều khả năng tắt | Bỏ qua | Không |

### 7.2 Feature gate

| Endpoint | Mục đích | Trạng thái | Thay bằng | Chặn bỏ đăng nhập |
|---|---|---|---|---|
| `AnalyticsService/BootstrapStatsig` | Tải 549 gate, 61 thử nghiệm | **Đi thẳng** | Bản cấu hình tĩnh, bật có chọn lọc | Không chặn vào app, nhưng chặn mục tiêu offline |
| `ServerConfigService` | Cấu hình client, ép HTTP/1.1, mở `isDevUser` | Local | Giữ | Có, đã xử lý |
| `/tev1/v1/rgstr` | Gửi lượt xem gate | Có rule | Giữ | Không |

### 7.3 LLM và inference

| Endpoint | Mục đích | Trạng thái | Thay bằng | Chặn bỏ đăng nhập |
|---|---|---|---|---|
| `AgentService/RunSSE`, `BidiAppend` | Lượt agent tuyến A | Local | Giữ | Có, đã xử lý |
| `InferenceService/RunInference*` | Gọi model tuyến B | Đi thẳng, đang được né | Bộ dịch mục 3 | Không, nếu dùng A |
| `InferenceService/Record*`, `StartRunInferenceImagePrecaption` | Gắn nhãn, mô tả ảnh | Stub | Giữ | Không |
| `AiService/AvailableModels`, `GetDefaultModel` | Danh sách model | Local | Giữ | Có, đã xử lý |
| `NameTab`, `WriteGitCommitMessage`, `WriteGitBranchName`, `EvaluatePromptHook`, `CreateTranscriptOverview`, `ClassifyAgentAutoReview` | Tác vụ LLM nhỏ | Local qua provider | Giữ | Không |
| `RunWebSearch`, `RunWebFetch`, `RunXSearch`, `RunGenerateImage/Video` | Tool server của harness | Đi thẳng khi dùng B | Nối `web.ts`; ảnh, video trả lỗi rõ ràng | Không |
| `AgentService/GetPromptContextUsage`, `WarmUp`, `UpdateConversationMetadata` | Phụ trợ | Đi thẳng | Stub rỗng | Không |
| `PrivateInferenceService/*` | Private inference | Đi thẳng, chỉ khi bật | Không dùng | Không |

### 7.4 Tab (gợi ý khi gõ)

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `AiService/StreamCpp` | Đi thẳng | Tắt Tab, hoặc viết riêng (khoảng 40 trường) | Không |
| `CppConfig`, `CppEditHistoryStatus`, `CppService/*` | Local/stub | Giữ | Không |

### 7.5 Tài khoản, thanh toán, mức dùng

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `/auth/full_stripe_profile`, `/auth/stripe_profile`, `/auth/has_valid_payment_method` | Local | Giữ | Có, đã xử lý |
| `GetPlanInfo`, `GetCurrentPeriodUsage`, `GetHardLimit`, `GetUserPrepaidBilling`, `IsOnNewPricing` | Stub | Giữ | Không |
| `GetTeams`, `GetTeamAdminSettings`, `GetTeamRepos` | Stub rỗng | Giữ | Không |
| `GetUserPrivacyMode`, `SetUserPrivacyMode` | Local/stub | Giữ | Không |
| `GetAggregatedUsageEvents`, `GetMonthlyBillingCycle`, `GetDailySpendByCategory` | Đi thẳng | Stub rỗng | Không |
| `GetXaiCommerceBearerToken` | Từ chối | Giữ | Không |
| Còn lại của `DashboardService` | Đi thẳng, khoảng 112 method đang mở | Mặc định từ chối, mở dần | Không |

### 7.6 MCP, plugin, marketplace

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `GetMcpConfig`, `GetAvailableMcpServers`, `ProbeMcpUrl`, `CompleteMcpOAuth`, … | Stub | MCP khai báo trong `mcp.json` | Không |
| `GetEffectiveUserPlugins`, `ListMarketplacePlugins`, `InstallUserPlugin` | **Đi thẳng** (stub rỗng từng gây lỗi "đã cài vẫn hiện nút Cài") | Kho plugin local có lưu trạng thái | Không |
| `PluginMarketplaceService` (12), `McpControlService` (12), `McpToolService` (7) | Đi thẳng, một phần sau gate | Giữ gate tắt | Không |
| `MCPRegistryService/GetKnownServers` | Stub | Giữ | Không |

### 7.7 Cloud agent, SCM, PR

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `BackgroundComposerService` | 10 method stub, khoảng 91 đang mở | Ẩn tính năng; không có bản local tương đương | Không |
| `RemoteAgentHostPresenceService` (3) | Đi thẳng | Tắt điều khiển từ xa | Không |
| `scmapi.v0.ScmService` (20), `origin.v1.OriginService` (12) | Đi thẳng | `git` và `gh` trên máy | Không |

### 7.8 Đồng bộ file, chỉ mục, snapshot

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `RepositoryService` | Stub | Grep và Glob; chỉ mục local nếu cần | Không |
| `CodebaseSnapshotService` | Stub | Giữ | Không |
| `FileSyncService` (8 method) | Stub, báo tắt | Giữ | Không |

### 7.9 Giọng nói

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `TextToSpeech` | Local (giọng macOS) | Giữ | Không |
| `StreamStt`, `StreamSttSSE` | Stub kết thúc ngay | Whisper local | Không |
| `MintRealtimeVoiceSecret`, `wss://api.x.ai` | Đi thẳng, router không thấy | Tắt | Không |

### 7.10 Đo đạc, cập nhật, sự cố

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `AnalyticsService/Batch`, `SubmitLogs`, `IngestConversation` | Stub | Giữ | Không |
| `TraceService`, `ProfilingService`, `PerformanceEventService`, `WebProfilingService` | Đi thẳng | Stub rỗng | Không |
| `MetricsService` (`api3`), `OnlineMetricsService` | Đi thẳng | Stub, hoặc chặn tên miền | Không |
| Sentry `metrics.cursor.sh` | Đi thẳng | Chặn tên miền | Không |
| Cập nhật app, tải harness | **Tắt** | Giữ | Không |
| `cursorStartupHttp` (main) | Tắt bằng cài đặt, chưa vá mã | Vá thêm | Không |

### 7.11 Automations, app, onboarding, gợi ý, Bugbot

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `AutomationsService` (30), `AppPublishService` (28), `CustomerEvalsService` (5) | Đi thẳng | Ẩn, hoặc danh sách rỗng | Không |
| `OnboardingChecklistService`, `RecommendedActionsService` | Đi thẳng | Danh sách rỗng | Không |
| `InAppAdService` | Stub | Giữ | Không |
| `StreamBugBot*` | Stub kết thúc ngay | Review bằng agent local | Không |

### 7.12 Mạng và khác

| Endpoint | Trạng thái | Thay bằng | Chặn |
|---|---|---|---|
| `NetworkService` | Local | Giữ | Không |
| `HealthService` | Có rule nhưng handler rỗng, nên trả lỗi "chưa hỗ trợ" | Thêm `Ping` đơn giản nếu cần màn hình chẩn đoán mạng | Không |
| Shared Connect relay | Đi thẳng, không qua lớp chặn của renderer | Bọc thêm | Không |
| HTTP/2, WebSocket | Chỉ cảnh báo hoặc không thấy | Ép HTTP/1.1 | Không |
| `mcpProcessMain.js`, các extension chưa vá | Đi thẳng | Chặn tên miền | Không |

**Kết luận mục 7:** những thứ thật sự cần để vào app và chạy agent đều đã có bản local. Phần còn hở chủ yếu là tính năng đám mây và đo đạc. Muốn "không gọi Cursor lần nào" thì cách chắc nhất là thêm một lớp chặn theo tên miền, vì danh sách rule không thấy được main process, HTTP/2 và WebSocket.

---

## 8. Bỏ đăng nhập

### 8.1 App kiểm tra đăng nhập thế nào

FACT: workbench coi là đã đăng nhập khi có **cả** access token và refresh token (`w@31065551`):

```js
isAuthenticated(){ const e=this.accessToken(), t=this.refreshToken(); … return !!(e&&t) }
```

Có khoảng 158 chỗ gọi `isAuthenticated()`. Vì vậy **nên cấp danh tính giả, không nên xoá từng chỗ kiểm tra**.

### 8.2 Các luồng còn dựa vào danh tính

| Luồng | Cần gì | Đã giả chưa |
|---|---|---|
| Màn hình chào | `isAuthenticated()` | Có, sau khi bấm Log In |
| Token | JWT có `sub`, refresh token **không** bắt đầu bằng `session_rt_` | Có (`server/index.ts`, `buildByokAuthPollResponse`) |
| DPoP | Khoá thiết bị ký từng yêu cầu, chạy trong main process | Né được: `login_intent` trả 404 thì client đăng nhập không cần khoá thiết bị (`w@30961908`) |
| Hồ sơ | `GetMe.authId` khớp `sub` | Có, dùng chung `BYOK_AUTH_ID` |
| Gói dịch vụ | `/auth/full_stripe_profile` | Có |
| Model | `AvailableModels` | Có |
| Gate | Người dùng trong cấu hình Statsig phải khớp | **Chưa**, vẫn đi Cursor |
| Chính sách team | Đọc thông tin thành viên | Có, team rỗng |

Token giả có hạn 365 ngày. JWT này không ký (`alg: none`), nên chỉ có giá trị với server local; máy chủ Cursor sẽ không nhận.

### 8.3 Hai mức bỏ đăng nhập

**Mức 1 — bấm Log In một lần, không cần tài khoản Cursor thật.**
Các mảnh đã có trong Cursor++:
- `/auth/login_intent` bị rule chặn → trả 404; client rơi sang luồng không DPoP.
- `/auth/poll` trả `{accessToken, refreshToken, authId}`; access token là JWT `alg:none` có `payload.sub = BYOK_AUTH_ID`, hạn 365 ngày; refresh token là `byok-refresh-token` (không bắt đầu bằng `session_rt_`, vì client coi tiền tố đó là token gắn thiết bị).
- `/auth/full_stripe_profile` trả Ultra; `GetMe.authId` cùng `BYOK_AUTH_ID`; `AuthService/getEmail` + `setPrivacyMode` local; `GetUserPrivacyMode` local.
- `server/index.ts` đã có `buildByokAuthPollResponse()` và hằng `BYOK_AUTH_ID`; đổi cả hai nơi cùng lúc nếu đổi authId.

UNKNOWN duy nhất của mức 1: trên bản 3.36.19, sau khi token được lưu, có còn cửa sổ/bước nào mở browser Cursor nữa không; cần chạy app với profile sạch để xác nhận.

**Mức 2 — không hiện màn hình đăng nhập.**
Workbench coi là đã đăng nhập khi `accessToken()` và `refreshToken()` đều khác rỗng. Có hai cách cấp sẵn, đều không đụng 158 chỗ gọi `isAuthenticated()`:

*Cách A — ghi token vào storage trước khi workbench tạo (ưu tiên):*
- Khoá storage: `cursorAuth/accessToken`, `cursorAuth/refreshToken` (vị trí trong main `e@2103586`; kiểm tra thêm các key `cursorAuth/*` liên quan trong `state.vscdb`).
- Trong `out/main.js` (hoặc installer patch main) thêm bước trước khi tạo cửa sổ: nếu BYOK đang bật và chưa có phiên thật, ghi 2 token giả; lưu bản backup giá trị cũ (nếu có) để khôi phục khi BYOK tắt.
- Nếu dùng daemon/agent-host, key phải có trong cùng user-data-dir mà daemon đọc; kiểm tra `state.vscdb` của đúng profile.
- Token phải cùng `sub = BYOK_AUTH_ID` với `GetMe`; nếu lệch, client coi là tài khoản khác và gọi lại auth/profile liên tục.

*Cách B — vá getter token trong renderer:*
- Trong hook renderer (đã có trong `patch-inject.js`), bọc `accessToken()`/`refreshToken()` trả token giả khi cờ BYOK bật, không ghi storage thật.
- Cần tìm đúng lớp auth trong workbench (chuỗi `isAuthenticated()` ở `w@31065551`); ít xâm lấn storage nhưng phải sửa lại mỗi bản Cursor.

*Cả hai cách:* khi `byokMode` chuyển OFF phải trả lại trạng thái thật (bỏ token giả hoặc tắt cờ) để không gửi JWT giả lên Cursor và không làm hỏng phiên thật.

### 8.4 Server danh tính tối thiểu

```text
POST /auth/login_intent            → 404 (đủ để bỏ DPoP)
GET  /auth/poll                    → { accessToken, refreshToken, authId }
POST /auth/logout                  → 200
GET  /auth/full_stripe_profile     → membershipType ultra
GET  /auth/stripe_profile          → JSON hợp lệ (chuỗi "byok_local")
GET  /auth/has_valid_payment_method→ JSON hợp lệ
DashboardService/GetMe             → authId = BYOK_AUTH_ID, email/plan giả
DashboardService/GetTeams          → rỗng
DashboardService/GetUserPrivacyMode→ NO_TRAINING (hoặc chế độ chọn)
DashboardService/SetUserPrivacyMode→ {} (không ghi Cursor)
DashboardService/GetHardLimit / SetHardLimit / GetUserPrepaidBilling → local
AuthService/getEmail, setPrivacyMode → local
ServerConfigService/GetServerConfig→ ép HTTP/1.1 + isDevUser
AiService/AvailableModels          → model của bạn
AnalyticsService/BootstrapStatsig  → cấu hình gate tĩnh (mục 8.5)
```

Tham khảo: Cursor có danh sách RPC vẫn được phép khi bật private inference (`m@2625217–2650344`) — hồ sơ, team, privacy, cấu hình MCP, plugin, mức dùng. Đó cũng là danh sách method UI gọi sớm khi khởi động, dùng làm checklist khi bật chặn tên miền.

### 8.5 `BootstrapStatsig` tĩnh — mảnh còn thiếu để offline hoàn toàn

Hiện `AnalyticsService/BootstrapStatsig` **không** nằm trong `BYOK_REDIRECT`, nên app vẫn tải 549 gate + 61 experiment từ Cursor. Muốn bỏ hẳn Cursor:

1. Thêm `aiserver.v1.AnalyticsService/BootstrapStatsig` vào cả `defaults.ts` và `installer/src/defaults.js`.
2. Viết handler trả `{ config: <JSON string>, generatedAtMs }`. JSON cần tối thiểu:
   ```json
   {
     "has_updates": true,
     "user": { "userID": "", "customIDs": {} },
     "feature_gates": {
       "agent_host_local_loop": {"name":"agent_host_local_loop","value":false,"rule_id":"byok","id_type":"userID","secondary_exposures":[]},
       "chat-auto-title": {"name":"chat-auto-title","value":true,"rule_id":"byok","id_type":"userID","secondary_exposures":[]}
     },
     "dynamic_configs": {},
     "layer_configs": {}
   }
   ```
   `user` phải khớp user mà client hydrate (nếu chưa login hoặc user giả, dùng cùng `userID = BYOK_AUTH_ID` / rỗng theo cache key); `has_updates: true` bắt buộc để store nhận config.
3. Giữ danh sách gate **chọn lọc**, không bật bừa:
   - Không bật: `agent_host_daemon_lifecycle`, `cursor_agent_host_move_exec`, `nal_websocket_client`, `mcp_control_service_client_cutover`, `hosted_mcp_routing_enabled`, `cursor_blame` (nếu bật phải chặn `IngestConversation`).
   - Bật khi cần: `agent_host_local_loop` (chỉ tuyến B), `chat-auto-title`, `enable_cc_plugin_import` theo nhu cầu.
4. Stub `AnalyticsService/LogStatsigExposures`, `REST:/tev1/v1/rgstr` (đã có rule) và các telemetry còn lại (mục 7.10).
5. Test: chạy app với mạng Cursor bị chặn; log không có request tới `api2.cursor.sh/analytics`/Statsig; UI vẫn vào được Settings/Models/Agent.

### 8.6 Quy trình kiểm tra bỏ đăng nhập

1. Tạo profile mới: chạy bằng `--user-data-dir` tạm, đảm bảo không có `cursorAuth/*` gốc.
2. Bật BYOK + chặn toàn bộ `*.cursor.sh`, `*.cursor.com`, `metrics.cursor.sh` (trừ provider LLM được phép); mở app.
3. Kiểm tra: không hiện màn hình login hoặc tự qua login; `isAuthenticated()` true; `GetMe` trả `authId` khớp token; Settings/Models/Agent chạy được; không có request auth ra ngoài.
4. Chạy một lượt agent có tool; khởi động lại app; kiểm tra lịch sử/model vẫn còn (token giả được ghi lại hoặc tạo lại).
5. Tắt BYOK (nếu có phiên thật): khôi phục token cũ; xác nhận app dùng tài khoản thật bình thường.
6. Soát log network xem còn host Cursor nào bị gọi (đặc biệt `out/main.js`, `mcpProcessMain.js`, extension, WebSocket). Các host còn sót xử lý theo mục 7.12.

**Danh sách host cần chặn để test offline:** `api2.cursor.sh`, `api3.cursor.sh`, `api4.cursor.sh`, `*.api5.cursor.sh`, `*.gcpp.cursor.sh`, `api.playground.cursor.sh`, `repo42.cursor.sh`, `api.cursor.com`, `api.origin.cursor.com`, `marketplace.cursorapi.com`, `downloads.cursor.com`, `metrics.cursor.sh`, `api.x.ai` (voice), `cursor.sh`, `cursor.com` (một số chỗ dùng subdomain khác). Nếu chỉ chặn theo rule mà không chặn tên miền, main process/HTTP2/WebSocket vẫn có thể lọt.

## 9. Lộ trình

### 9.1 Các giai đoạn

Thời gian dưới đây là thời gian **em (AI) tự làm**, tính từ lượng chữ và mã phải sinh ra. Lượng token là ước lượng của em, có thể lệch khoảng hai lần. Chưa tính thời gian chạy test, cài đặt, và lúc anh mở app để thử.

| GĐ | Việc | Token ước lượng | Thời gian em làm | Xong khi |
|---|---|---|---|---|
| 0 | Công tắc tuyến B, ghi mẫu khung, bài test nền | 20 nghìn | khoảng 2,5 phút | Bật/tắt được, A không đổi |
| 1 | Bộ dịch bản đầu: chữ + tool, một provider | 60 nghìn | khoảng 7 phút | Bài 4, 5, 8 đạt |
| 2 | Thinking, ảnh, lỗi, huỷ, nén, subagent, thêm provider | 130 nghìn | khoảng 16 phút | Bài 6, 7 đạt |
| 3 | Tool server: web search, web fetch; ảnh/video báo lỗi rõ | 35 nghìn | khoảng 4 phút | Tool web chạy bằng cấu hình local |
| 4 | Statsig tĩnh, token cấp sẵn, chặn tên miền | 60 nghìn | khoảng 7 phút | Bài 9, 10 đạt |
| 5a | SDK PoC 2 và 3 | 100 nghìn | khoảng 12 phút | Sửa file thật ngoài Cursor |
| 5b | SDK dùng được | 220 nghìn | khoảng 27 phút | MCP, subagent, nối lại phiên |

Giai đoạn 0–4 cộng lại khoảng 37 phút; thêm SDK khoảng 39 phút nữa. Phần chờ dài nhất sẽ là các vòng thử trên app thật, vì mỗi vòng cần cài bản vá, khởi động lại Cursor và xem kết quả.

**Thứ tự nên làm:** 0 → 1 → dừng lại thử trên app → rồi mới quyết định 2–4. Giai đoạn 1 trả lời câu hỏi lớn nhất: vòng lặp Cursor có cho kết quả tốt hơn vòng lặp Cursor++ hay không. Nếu không tốt hơn, dừng ở đó.

### 9.2 Rủi ro

| Rủi ro | Khả năng | Giảm bằng cách |
|---|---|---|
| Cursor đổi giao thức | Cao | Khoá phiên bản, tắt cập nhật, test theo từng bản |
| Gate từ xa đổi hành vi | Trung bình | Statsig tĩnh |
| Dịch sai chữ ký thinking | Trung bình | Giữ nguyên `signature`, test nhiều lượt |
| Lộ dữ liệu qua đường chưa chặn | Trung bình | Chặn tên miền, bài kiểm 9 |
| Mất phiên đăng nhập thật | Trung bình | Sao lưu trước khi ghi token giả |
| Cursor đổi loader/daemon | Trung bình | Chỉ dùng đường không vá harness; nếu vá thì ghi lại anchor và test lại mỗi bản |

### 9.3 Điều chưa biết

1. `RunInference` trên app thật có chuyển sang SSE khi ép HTTP/1.1 không. Mã cho thấy có; chưa chạy.
2. Gate `agent_host_local_loop` đang bật hay tắt với tài khoản của anh.
3. Vòng lặp tĩnh trong host có giống hệt bản harness tải về không. Hai bản khác phiên bản.
4. Ai cung cấp `getLocalAgentInferenceRoute` (`m@6226885`). Không thấy trong các file của ảnh chụp.
5. Bốn native thật có nạp được ngoài Electron không.
6. Nén ngữ cảnh, subagent và ảnh qua server giả: chưa thử.
7. Giao diện phản ứng ra sao khi Statsig trả cấu hình tĩnh.
8. Chất lượng của vòng lặp Cursor với model không phải model Cursor đã tinh chỉnh.

---

## Phụ lục: bằng chứng chạy thử

| File | Nội dung |
|---|---|
| `poc/agent-harness/smoke/00-verify.cjs` | Kiểm chữ ký manifest |
| `poc/agent-harness/smoke/01-load.cjs` | Nạp và tắt harness |
| `poc/agent-harness/smoke/02-turn.cjs`, `02-turn.log` | Một lượt agent đầy đủ |
| `poc/agent-harness/smoke/03-variants.cjs` | Thiếu metadata, sai phiên bản prompt, nén zstd, tool web, tạo ảnh |
| `poc/agent-harness/smoke/invoke1.json` | Yêu cầu model đầu tiên, đủ prompt và tool |
| `poc/agent-harness/inventory.json` | Kết quả quét method theo service |

Giới hạn của các bài thử: model giả, native giả, host giả tối thiểu, chạy trong một tiến trình. Chúng chứng minh hợp đồng của harness, **không** chứng minh app Cursor chạy tuyến B. Các script dùng đường dẫn tương đối theo bố cục bản copy phân tích (`agent-harness/`, `app/`, `src/`); muốn chạy lại, đặt chúng cạnh bản copy snapshot tương ứng hoặc sửa `H`/`root` ở đầu file.
