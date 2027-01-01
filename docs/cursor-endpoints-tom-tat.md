# Tóm tắt nhanh: còn gì "đục" được ở Cursor (ngoài 46 rule Cursor++ đang chặn)

**30/12/2026 · Cursor "Grok Build" 3.36.19 · Cursor++ 0.0.20 · cập nhật sau fix 30/12/2026**

> Bản đầy đủ (bảng, bằng chứng, offset bundle): [`cursor-endpoints-bao-cao.md`](cursor-endpoints-bao-cao.md).
>
> **✅ Đã fix 30/12/2026 (mục LÀM NGAY):** bỏ comment `GetMe`; rule `MCPRegistry/GetKnownServers`; stub `AuthService/getEmail` + `setPrivacyMode`; rule `AiService/CppConfig`, `AiService/CppEditHistoryStatus`, `CppService/AvailableModels`, `CppService/RecordCppFate`; rule 6 handler `BackgroundComposerService`; `ClientLoggerService/GetDebuggingDataUploadUrl` → `{url:""}`; rule `AnalyticsService/SubmitLogs` + `IngestConversation`; `REST:/auth/login_intent` + `/auth/poll` JWT có `sub` + `refreshToken`; `/auth/stripe_profile` trả JSON string. **Fix thêm:** `InAppAdService/GetNotices → 404` (Fastify route JSON/proto) + stub `resetUserAdViews`/`getAllAdPreviews`. Rule tổng hiện **62** (6 REST · 5 nguyên service · 51 method), **28 service** đăng ký. Chưa làm: `SetUserPrivacyMode`/`GetHardLimit`/`GetUserPrepaidBilling`, `LogStatsigExposures` (không có trong gen), `FileSyncService/FSIsEnabledForUser`, `REST:/tev1/v1/rgstr`, telemetry lẻ.

## Đọc nhanh 8 dòng

1. **CCursor chặn 62 rule** (6 REST · 5 nguyên service · 51 method) cho **28 service** đăng ký. Client Cursor gọi **33 service**; heuristic ~**473 method / 21 service** vẫn đi official.
2. **Feature gate là đòn mạnh nhất:** `AnalyticsService/BootstrapStatsig` (client gọi thật, **không** bị chặn) trả config điều khiển **549 gate + 61 experiment**. Chặn nó và trả JSON giả → bật/tắt gate tuỳ ý. Đường 2 chỉ cần thêm 1 field `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true` vào `ServerConfig` → mở `isDevUser` → override gate.
3. **LLM vẫn ra official nhiều:** `WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`, `EvaluatePromptHook`, `CreateTranscriptOverview` (unary, dễ route); `StreamCpp` (Tab) đi `api4.cursor.sh`; `InferenceService/RunInference*` là pipeline LLM đầy đủ của agent-host (hiện né nhờ guard ép sang `RunSSE`).
4. **Account/billing có lỗi stub sẵn:** `GetMe` stub có nhưng rule bị **comment** (`defaults.ts:84`); `AuthService` chặn nguyên service nhưng chỉ có `markPrivacy` → `getEmail`, `setPrivacyMode` client gọi thật nhận 404; `/auth/poll` thiếu `refreshToken` + JWT `sub`; `/auth/stripe_profile` trả `text/plain` trong khi client `.json()`.
5. **Telemetry gần như chưa chặn:** chỉ `Batch` bị stub. `SubmitLogs`, `IngestConversation` (upload toàn bộ transcript nếu bật `cursor_blame`), `LogStatsigExposures`, `MetricsService`, `TraceService`, `ProfilingService`, `PerformanceEventService`, `OnlineMetricsService`… đi official.
6. **`out/main.js` không được patch:** update feed, **agent-harness updater** (đã tự tải bản `3.37.0-pre.25` về `~/.../agent-harness`), DPoP auth, kênh `cursorStartupHttp` (gate đang bật trong `state.vscdb`), crash metrics, `requestService`. Thêm: `mcpProcessMain.js`, molten `host.cjs`/workers/popout CSP, `cursor-mcp`/`cursor-agent-exec`/`cursor-agent-worker`/`cursor-deeplink` chưa bị đụng.
7. **Transport lọt:** `http2.connect` và WebSocket không bị bọc; always-local **không** bật `interceptFetch`; shared Connect relay gọi thẳng transport; host `repo42.cursor.sh`, `api.origin.cursor.com`, `api.cursor.com`, `marketplace.cursorapi.com` ngoài regex router.
8. **Nhiều stub chết:** 15/27 service đăng ký không có rule; 5 rule service-level thiếu handler (`InAppAd/GetNotices → 404` đã fix 30/12; `HealthService` vẫn rỗng 7/7); `CppService`, `MCPRegistryService`, 6 handler `BackgroundComposerService`, `AiService/CppConfig`… đã thêm rule 30/12.

## Việc nên làm trước (rẻ, ít rủi ro)

| Việc | Vì sao | Chỗ sửa |
|---|---|---|
| ✅ Bỏ comment `GetMe` | Stub sẵn ở `DashboardService.ts:100`; client gọi thật (`@30775200`) | `defaults.ts:84` (1 dòng) |
| ✅ Thêm rule `MCPRegistryService/GetKnownServers` | Stub `{}` sẵn, caller catch lỗi, an toàn | `defaults.ts` |
| ✅ Stub `AuthService/getEmail` + `setPrivacyMode` | Whole service đang chặn → 404; `getEmail` ở Settings gây unhandled rejection | `AuthService.ts` |
| ✅ Rule cho stub chết: `AiService/CppConfig`, `CppEditHistoryStatus`, `CppService/AvailableModels`, `RecordCppFate`; **6 handler `BackgroundComposerService`** (5 method client gọi thật) | Handler đã có, chỉ thiếu dòng redirect | `defaults.ts` (+ test UI vì BC stub trả `{}`) |
| ✅ Sửa `/auth/stripe_profile` trả JSON | Đang `text/plain` → `SyntaxError` nếu fallback legacy | `src/server/index.ts` |
| ✅ Chặn telemetry rò dữ liệu: `SubmitLogs`, `IngestConversation`, `LogStatsigExposures`; `ClientLoggerService/GetDebuggingDataUploadUrl` → `{url:""}`; `REST:/tev1/v1/rgstr` | Privacy; `IngestConversation` upload cả transcript | handlers + `defaults.ts` — **đã fix `SubmitLogs`, `IngestConversation`, `ClientLogger` upload URL; chưa: `LogStatsigExposures` (không có trong gen), `REST:/tev1/v1/rgstr`** |
| ✅ `REST:/auth/login_intent` + sửa `/auth/poll` (JWT có `sub` + `refreshToken`) | Hoàn tất chuỗi fake login; hiện DPoP poll trong main lọt qua stub | `index.ts` + `defaults.ts` |
| ⏳ Stub `DashboardService/SetUserPrivacyMode` (`{}`), `GetHardLimit`, `GetUserPrepaidBilling` | `SetUserPrivacyMode` có thể ghi official; `readSettings` cần 2 method kia | `DashboardService.ts` — **chưa làm** |
| ✅ `InAppAdService/GetNotices → 404` (fix thêm) | `GetNotices` mới hơn gen; thêm Fastify route JSON/proto + stub `resetUserAdViews`/`getAllAdPreviews` | `index.ts` + `InAppAdService.ts` |

## Giá trị cao, công vừa hoặc lớn (Tier A — ✅ đã xong 31/12/2026)

- ✅ **BootstrapStatsig (đường A) / field `isDevDoNotUse…` (đường B):** chọn đường B — `GetServerConfig` bật `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true`; `BootstrapStatsig` vẫn passthrough official; `IngestConversation`/`SubmitLogs` đã chặn.
- ✅ **3 LLM unary + 2 agent unary:** `WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`, `EvaluatePromptHook`, `CreateTranscriptOverview` → đã route sang provider BYOK.
- ✅ **MCP/plugins:** stub `GetMcpConfig`, `GetAvailableMcpServers`, `ProbeMcpUrl`, `CompleteMcpOAuth`, `DeleteMcpOAuthToken`, `GetPluginMcpConfig`, `AddMcpServersFromPlugin` đã làm; ⏳ `GetEffectiveUserPlugins` vẫn passthrough official (rủi ro inject MCP/skill, cần stateful).
- ✅ **Bảo vệ bản mod:** `patch-main.js` ép `disableUpdates=true` (`--disable-updates`), tắt `cursor.experimental.startupConnectTransport`, set `cursor.agentHost.updateMode="none"` trong `out/main.js`.

## Đầu tư lớn / tùy nhu cầu (Tier B — xử lý 31/12/2026)

- ⏳ `StreamCpp` (Tab) thành BYOK — bỏ qua đợt này (server-streaming ~40 field); `FileSyncService` đã chặn upload.
- ⏳ `InferenceService/RunInferenceSSE` translator — bỏ qua; ✅ đã chặn `StartRunInferenceImagePrecaption` + `RecordAgent*` (SKIPPED/rỗng).
- ⏳ `scmapi.v0.ScmService` / `BackgroundComposerService` fake cloud — bỏ qua (không có `scmapi.v0` trong gen; fake VM ngoài phạm vi).
- ✅ `RepositoryService` + `CodebaseSnapshotService` + `FileSyncService`: stub đầy đủ, chặn upload code/packfile. ✅ `GetXaiCommerceBearerToken` từ chối cấp token; ✅ BugBot/STT streams stub kết thúc ngay (`StreamBugBot`, `StreamBugBotAgentic/SSE`, `StreamStt/SSE`); ⏳ `GrokBuildBilling`/Poll/voice bỏ qua.
- ✅ Router: host regex mở rộng `api.cursor.com`/`api.origin.cursor.com`/`repo42.cursor.sh` (dùng chung), `http2.connect` chỉ chẩn đoán/cảnh báo; ⏳ chưa bật `interceptFetch` always-local, chưa patch `mcpProcessMain.js`/`molten host.cjs`/popout CSP/`cursor-mcp`/`cursor-agent-exec`.
- ⏳ Shared Connect relay + `out/main.js` `cursorStartupHttp` — bỏ qua, ghi TODO; đã tắt `startupConnectTransport`/`updateMode` ở Tier A.
- **Dùng agent-harness official với BYOK:** không cần sửa `agent-harness.cjs`; chỉ cần bộ dịch `InferenceService/RunInference*` ở server local và bật gate `agent_host_local_loop`. Host kiểm cả chữ ký `manifest.sig` nên vá file harness là hướng xấu. Có thể chạy harness ngoài Cursor để làm SDK riêng. Hiện BYOK ON vẫn đi `RunSSE` (loop CCursor), updater harness tắt (`updateMode=none`). Chi tiết: [agent-harness-byok-chi-tiet.md](agent-harness-byok-chi-tiet.md).

## Bỏ qua (giá trị thấp / không có call site / server-side)

Đã rà lại ngày 31/12/2026 theo bằng chứng trong báo cáo (không kiểm lại bundle). "Bỏ qua" nghĩa là không thêm rule/stub; gate "default false" vẫn có thể được Statsig official bật.

| Mục | Trạng thái | Lý do |
|---|---|---|
| `AutomationsService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật (31 method), UI bật default; chạy trên cloud nên stub chỉ đổi UI |
| `AppPublishService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site, nhưng gate `glass_apps_publish` default false; drift 34 method |
| `CustomerEvalsService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site nhưng giá trị thấp; không có rule nên vẫn đi official |
| `AgentStoreService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Gate `agent_store_sync_client` default false; giá trị thấp |
| `OnboardingChecklistService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật; giá trị thấp, stub `{items:[]}` rẻ |
| `RecommendedActionsService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật (glass); chỉ nên trả `{actions:[]}`, không bịa prompt |
| `ConversationsService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site (`GetCommitMetrics`) nhưng giá trị thấp; vẫn đi official |
| `RemoteAgentHostPresenceService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site, giá trị thấp; nhãn "gate off" chưa có tên gate làm bằng chứng (UNKNOWN) |
| `SandBoxService`, `UnifiedDashboardService`, `TeamCreditsService`, `UsageSimulationService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site UI (chỉ descriptor); xử lý ở server |
| `XaiUnificationPartnerService`, `SuperGrokPairReleaseService`, `XaiSubscriptionAdminService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site; API partner/admin, giả local không cấp được quyền (quyền server: UNKNOWN) |
| `GrokBotService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site UI; chỉ gọi được qua shared Connect relay (thuộc Tier B) |
| Trial/promo/referral (`StartSandTrial`, `CheckPromotionEligibility`, `CreateTeamWithFreeTrial`…) | ✅ Đã xử lý (bỏ qua có chủ đích) | Server kiểm tra thật; không có call site, trừ nhóm P2P referral (có call site, stub chỉ đổi UI) |
| `ShadowWorkspaceService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Local IPC do workbench tự chạy; **không đụng** |
| `AgentHostService`, `PtyHostService`, `TmuxSessionService`, `PrivateWorkerApiService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Control-plane/terminal/worker của agent-host; **không đụng**, chặn có thể làm hỏng agent hoặc terminal |
| xAI OAuth trong `out/main.js` | ✅ Đã xử lý (bỏ qua có chủ đích) | Khó, giá trị thấp; `orbitBuild:false`, handoff nhiều khả năng tắt (INFERENCE) |

**Cần làm thêm (Tier C, tùy chọn — chưa sửa code):** chưa có bằng chứng mục nào làm crash UI vì 404. Các service này không có rule nên request đi official, không phải nhận 404 từ server local.

1. `RecommendedActionsService` → `{actions:[]}`: báo cáo đánh giá stub này an toàn; tác dụng là không nhận gợi ý prompt/cài plugin từ server.
2. `OnboardingChecklistService` → `{items:[]}`: chỉ để UI checklist trống; ưu tiên thấp.
3. `AutomationsService` (method list/get): chỉ làm nếu log runtime cho thấy UI lỗi, vì stub sẽ che automation thật trên cloud.

Trước khi code: đối chiếu tên method và response trong `src/server/gen/*_pb.ts`, thêm handler cùng rule **method-level** (không dùng rule nguyên service), rồi test UI.

## Rủi ro / lưu ý

- Bật bừa 549 gate dễ phá transport (`agent_host_daemon_lifecycle`, `cursor_agent_host_move_exec`, `nal_websocket_client`, `agent_host_local_loop`…); hai gate `agent_host*` còn được **main process** đọc riêng.
- Rule service-level với service bị drift proto (Automations, AppPublish, Auth, InAppAd, BackgroundComposer, Dashboard, AgentService…) → 404 cho method mới. Dùng method-level hoặc regenerate gen.
- Bidi không route được qua server local HTTP/1.1; mẫu đúng là unary + bản `...SSE` + ép HTTP/1.1.
- `out/main.js` không patch → update/harness có thể ghi đè bản vá; `cursorStartupHttp`/`requestService` lọt qua rule.
- Server-side vẫn kiểm tra thật với trial/promo/admin; stub chỉ đổi UI.

## Chưa chắc (UNKNOWN)

Giá trị gate thật theo user; `cursorStartupHttp` có thực sự được dùng không; provider của shared relay trong Agent Window; always-local có lúc nào rơi về HTTP/2 không; format Connect-web của `GrokBuildBilling`; quyền server-side của service admin; worker/popout/molten có gọi Cursor API không; hành vi UI khi thêm rule cho 6 handler BC.
