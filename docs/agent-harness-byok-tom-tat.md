# Agent harness của Cursor: BYOK, bỏ Cursor server, tách SDK — bản tóm tắt

> Ngày 31/12/2026. Bằng chứng, mã mẫu và phân tích đầy đủ: [agent-harness-byok-chi-tiet.md](agent-harness-byok-chi-tiet.md).

**Kết luận:** dùng harness gốc của Cursor với model BYOK được mà **không cần sửa file harness**. Việc cần làm là một bộ dịch `InferenceService/RunInference*` ở server local (tuyến B), hoặc dùng loader riêng để chạy harness như SDK. Bỏ màn hình đăng nhập khả thi bằng danh tính giả local + `BootstrapStatsig` tĩnh.

## 1. Harness nằm ở đâu, làm gì

Harness là vòng lặp agent: dựng prompt, gọi model, quyết định gọi tool nào, nén hội thoại, quản lý subagent. Nó cắm trong extension `cursor-agent-host` và nhận lại kết quả tool từ host.

![Harness nằm trong agent host](images/agent-harness/01-ban-ve-kien-truc.svg)

- File: `~/Library/Application Support/Cursor/agent-harness/versions/<hash>/agent-harness.cjs` (6.882.280 byte, bundle từ 2.473 input).
- Manifest: `generation`, `mainVersion` (bản đang có: `3.37.0-pre.25`), `workers` (`worker.js` piscina, `diff-worker.js`, `diff-patch-worker.js`, `pdf-worker.js`), `natives` (`@anysphere/tree-chunk-napi`, `@napi-rs/canvas`, `tree-sitter`, `tree-sitter-bash`), `capabilities`, `engines.cursor >=3.23.0-pre.17`, `requiredRevision: 2`.
- Host nạp bằng `vm.compileFunction`; `require` chỉ cho Node builtin + 4 native. Export: `activate`, `deactivate`, `createManagedToolClient`, `CAPABILITIES`, `HARNESS_INTERFACE_REVISION`, `generationContext`, `hostLoggerBackend`, `hostMetricsBackend`.
- Host kiểm **chữ ký DSSEv1** (`manifest.sig`, ECDSA P-256 + P-384) khi nạp từ đĩa, rồi kiểm `bytes` + `sha256` từng file. Đây là lý do sửa `agent-harness.cjs` + sửa sha256 không chạy nếu không tắt verifier.

## 2. Hợp đồng cốt lõi: `activate`

Host truyền vào:

| Trường | Vai trò |
|---|---|
| `backendTransport {unary, stream}` | **Điểm cắm BYOK.** Mọi request model đi qua đây. |
| `privacyMode` | Chế độ riêng tư |
| `checkFeatureGate(name)` | Hỏi gate local |
| `telemetry {log, increment, distribution, gauge, tags}` | Log/số đo |
| `module` | Thông tin generation/manifest |

Harness trả `transport {call, prewarm, disposePrewarmed, closePrewarmed, dispose}`. Bên trong, nó tạo `inferenceClient` và `agentToolsClient` từ cùng `backendTransport`; không có kết nối mạng trực tiếp nào khác.

**Một lượt chạy thực tế (đã chạy PoC, model giả, không mạng):** nạp ~155 ms; tổng lượt ~250 ms; 2 lần gọi model; 1 tool `Read`; 5 checkpoint; 14 thao tác blob; frame gửi đi gồm `runRequest`, `invokeModel`, `finishRun`, trả về `runReady`, `invocationResponse`, `invocationEnd`.

![Trình tự khung của một lượt có đọc file](images/agent-harness/03-trinh-tu-run-inference.svg)

## 3. Ba tuyến dùng model riêng

![Ba tuyến từ câu hỏi tới model của bạn](images/agent-harness/04-ba-tuyen-byok.svg)

| Tuyến | Đường đi | Cần sửa gì | Kết luận |
|---|---|---|---|
| **A — đang dùng** | `connect` → `AgentService/RunSSE` → vòng lặp Cursor++ | Không | Ổn định, kiểm soát hoàn toàn |
| **B — giữ vòng lặp Cursor** | `managed-local` → `InferenceService/RunInference` (HTTP/1.1: `RunInferenceSSE` + `BidiAppend`) → server local dịch sang provider | Gate `agent_host_local_loop`, rule `InferenceService/RunInferenceSSE`, handler stream, queue byte thô cho `BidiAppend`, `runReady.promptModelMetadata` | Nên thử; ít công hơn vá harness |
| **C — private inference** | File TOML trong Cursor, gọi provider qua cổng Cursor | Đòi team `enabled`, `AdmitRun`/`ReportUsage` mỗi lượt; muốn offline phải stub `PrivateInferenceService` | Chỉ tham khảo; không phải đường BYOK chính |

**Tuyến B cần đúng các mảnh sau:**
1. Bật gate `agent_host_local_loop` (mặc định `false`): qua `BootstrapStatsig` local, override storage (`isDevUser` đã mở nhờ `ServerConfig` local), hoặc vá host.
2. Bỏ chuyển hướng `managed-local → connect` trong `installer/src/agent-turn-route-guard.js` khi bật tuyến B.
3. Thêm rule `aiserver.v1.InferenceService/RunInferenceSSE` (+ `RunInferencePoll`) vào cả `src/server/data/defaults.ts` và `installer/src/defaults.js`.
4. `server/handlers/agent/session.ts`: `BidiAppend` phải giữ **byte thô** theo `requestId`/`appendSeqno`; chỉ giải mã thành `AgentClientMessage` hay `InferenceClientMessage` khi biết luồng đang mở.
5. `InferenceService.ts`: viết `runInferenceSSE` với hàng đợi tuần tự cho nhiều invocation song song, `cancelInvocation` → `AbortController`, `finishRun` → huỷ hết.
6. `runReady`: trả `resolvedModel`, `promptModelMetadata` (bắt buộc — thiếu bị dừng `metadata-unavailable`; `promptVersion` lạ bị `unrecognized-model-family`), `acceptsClientHeartbeat: true`; không bật `requestCompression` bản đầu.
7. Map response đúng 5 bẫy: không đặt chữ vào `textPart.isFinal`; luôn gửi `textPart{text:'', isFinal:true}` cuối; phải có `outputTokens` trong `extendedUsage` (thiếu bị `nal.empty_response`); gửi `invocationId` đầu tiên (thiếu bị `Invocation ID mismatch`); không bật `acceptsDeltaInvocations` bản đầu.

## 4. Muốn vá thẳng harness?

Được, nhưng phải làm đủ 4 bước: tắt kiểm chữ ký trong **cả** `cursor-agent-host/dist/main.js` và `daemon.cjs`; sửa `agent-harness.cjs` (ví dụ thay `inferenceClient` tại `h@6880986`); cập nhật `bytes`/`sha256` trong `manifest.json`; giữ `updateMode=none` + updater đã tắt. `manifest.sig` không ký lại được vì không có private key. Vị trí code đổi theo mỗi generation Cursor → tốn công bảo trì hơn tuyến B hoặc loader SDK. Chi tiết từng anchor trong báo cáo chi tiết mục 3.5.

## 5. Tách thành SDK riêng

![Bốn lớp của SDK tách rời](images/agent-harness/05-lop-sdk-tach-roi.svg)

**Đường H — dùng harness như hộp đen:** SDK tự viết loader `vm.compileFunction` + `createRequire` (không kiểm chữ ký Cursor), map 4 native sang package thật, tự chạy `AgentService/Run` với `backendTransport`, trả lời `execServerMessage` (tool), `kvServerMessage` (blob), `conversationCheckpointUpdate`, `interactionQuery` (hỏi quyền). Adapter model dùng chung với tuyến B. Đã chạy được PoC 1.

**Đường C — tách vòng lặp Cursor++:** dùng `CCursor/Cursor++/src/server/handlers/agent` (agentOrchestrator, conversationRuntime, stream, blobStore, checkpointManager, toolkit/definitions…) + `handlers/llm` (providerRuntime, anthropic, openai-chat, gemini, ollama-cloud…). Dễ sửa prompt, hợp model nhỏ, không phụ thuộc bundle nén; nhược điểm là khác trải nghiệm gốc.

SDK tối thiểu gồm: `loader`, `backendTransport`, `session` (vòng Run + queue + cancel), `store` (blob/checkpoint SQLite), `tools` (read/write/edit/shell/grep/glob), `approve`, `events`, và copy worker pool cạnh entry. Chi tiết API, mã loader/host/transport và lộ trình PoC 2–3 ở báo cáo chi tiết mục 5.

## 6. Bỏ login và bỏ Cursor server

![Bảy cổng kiểm tra trước khi harness được chạy](images/agent-harness/02-bay-cong-kiem-tra.svg)

**Login:** workbench chỉ đòi `accessToken` + `refreshToken` (`isAuthenticated()` tại `w@31065551`, ~158 chỗ gọi). Cursor++ đã trả JWT giả `alg:none` có `sub = BYOK_AUTH_ID`, refresh token `byok-refresh-token`, profile Ultra, `GetMe` cùng authId; `/auth/login_intent` trả 404 để tránh DPoP. Để không thấy màn hình login: ghi sẵn `cursorAuth/accessToken` + `cursorAuth/refreshToken` trong `state.vscdb` trước khi workbench tạo (main `e@2103586`) hoặc vá getter token trong renderer; khi tắt BYOK phải trả lại phiên thật.

**Server Cursor còn phụ thuộc:**
- `AnalyticsService/BootstrapStatsig` (549 gate + 61 experiment) **vẫn đi Cursor** — phải thay bằng JSON tĩnh (`has_updates:true`, `user`, `feature_gates` chọn lọc; không bật gate đổi transport).
- Plugin/MCP: `GetEffectiveUserPlugins`, marketplace, `McpToolService` vẫn đi Cursor; cần store local stateful hoặc ẩn UI.
- Cloud agent/Background Composer, `scmapi.v0.ScmService`, vài nhóm billing/usage, telemetry ngoài `Batch`/`SubmitLogs`/`IngestConversation`, voice realtime.
- Main process `out/main.js` chưa patch: update, crash metrics/Sentry, extensions-control, `cursorStartupHttp`, DPoP; `mcpProcessMain.js` + extension `cursor-mcp`/`cursor-agent-exec`/`cursor-deeplink` + `repo42.cursor.sh` cũng chưa chặn.

**Đã local/BYOK:** tài khoản giả, `GetMe`, profile, model catalog (`AvailableModels`), `RunSSE` + `BidiAppend`, blob/checkpoint/compaction, unary LLM phụ (`NameTab`, commit message, branch name, prompt hook, transcript overview, auto-review), `FileSyncService`/`RepositoryService`/`CodebaseSnapshotService` (chặn upload), STT/TTS cơ bản, và các rule `BYOK_REDIRECT` khác.

Danh mục đầy đủ 12 nhóm endpoint + trạng thái từng nhóm: báo cáo chi tiết mục 7. Quy trình test không gọi Cursor: mục 8.6.

## 7. Đã kiểm chứng tới đâu

- **Đã chạy:** nạp harness ngoài Cursor (155 ms), một lượt agent với model giả + tool Read (~250 ms), kiểm chữ ký manifest gốc/chỉnh 1 byte, nén zstd request, thiếu metadata/sai promptVersion bị từ chối đúng lỗi, tool web/ảnh gọi đúng RPC.
- **Chưa chạy:** app Cursor thật chạy tuyến B; model thật; native thật ngoài Electron; nén hội thoại dài; subagent; luồng không đăng nhập từ profile sạch.
- **UNKNOWN:** `RunInference` trên app có tự chuyển sang `RunInferenceSSE` khi ép HTTP/1.1 không (mã cho thấy có); giá trị gate thật của tài khoản; `getLocalAgentInferenceRoute` do ai cấp; 4 native thật có nạp được ngoài Electron không.
