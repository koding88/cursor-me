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

## Giá trị cao, công vừa hoặc lớn

- **BootstrapStatsig (đường A) / field `isDevDoNotUse…` (đường B):** điều khiển 549 gate. Bật **selective** (đừng bật bừa gate transport), và chặn `IngestConversation` trước vì bật `cursor_blame` sẽ upload transcript.
- **3 LLM unary + 2 agent unary:** `WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`, `EvaluatePromptHook`, `CreateTranscriptOverview` → route sang provider BYOK.
- **MCP/plugins:** stub `GetMcpConfig`, `GetAvailableMcpServers`, `ProbeMcpUrl`, `CompleteMcpOAuth`, `DeleteMcpOAuthToken`, `GetPluginMcpConfig`, `AddMcpServersFromPlugin`; **`GetEffectiveUserPlugins`** mạnh nhưng rủi ro (trả plugin kèm `mcp_servers` → client khởi chạy MCP server/skills/hooks; cần stateful).
- **Bảo vệ bản mod:** tắt update feed + harness updater (`--disable-updates`, `cursor.agentHost.updateMode=none`), tắt `cursor.experimental.startupConnectTransport`/xoá gate, hoặc patch `out/main.js`.

## Đầu tư lớn / tùy nhu cầu

- `StreamCpp` (Tab) thành BYOK — server-streaming, api4, ~40 field (và `FileSyncService` vẫn upload file nếu không chặn).
- `InferenceService/RunInferenceSSE` translator; hoặc chặn dứt khoát `StartRunInferenceImagePrecaption`.
- `scmapi.v0.ScmService` (PR — tên thật là `scmapi.v0.ScmService`, **không phải** `aiserver.v1.SCMService`); `BackgroundComposerService` fake cloud agent (bundle có sẵn `MockBackgroundComposerClient` `@31447228`).
- `RepositoryService` + `CodebaseSnapshotService` (chặn upload code/packfile; chỉ hiệu lực khi BYOK ON ép HTTP/1.1); `GetXaiCommerceBearerToken` + `grok_api_v2.GrokBuildBilling`; `StreamBugBotAgentic`, `StreamStt`, voice.
- Mở rộng router: bọc `http2.connect`, bật `interceptFetch` cho always-local, thêm host `api.origin.cursor.com`/`api.cursor.com`/`repo42.cursor.sh`, patch `mcpProcessMain.js`, `molten host.cjs`, popout CSP, `cursor-mcp`/`cursor-agent-exec`, shared Connect relay, `cursorStartupHttp`.
- **Dùng agent-harness official với BYOK (để sau):** khả thi nếu patch `inferenceClient` / dịch `InferenceService/RunInference*` (protobuf nội bộ Cursor) sang provider, stub tool server-side, tắt turn route guard và patch `agent-harness.cjs` + sha256 manifest; đắt, dễ vỡ theo generation. Hiện chưa dùng: BYOK ON đi `RunSSE` (loop CCursor), updater harness tắt (`updateMode=none`). Chi tiết ở báo cáo §5.

## Bỏ qua (giá trị thấp / không có call site / server-side)

- `AutomationsService`, `AppPublishService`, `CustomerEvalsService`, `AgentStoreService` (gate off), `OnboardingChecklistService`, `RemoteAgentHostPresenceService` (gate off), `ConversationsService`.
- `SandBoxService`, `UnifiedDashboardService`, `TeamCreditsService`, `UsageSimulationService`, `XaiUnificationPartnerService`, `SuperGrokPairReleaseService`, `XaiSubscriptionAdminService`, `GrokBotService` (không có call site UI; admin/partner — quyền server UNKNOWN).
- Trial/promo/referral server-side (`StartSandTrial`, `CheckPromotionEligibility`, `CreateTeamWithFreeTrial`…).
- `ShadowWorkspaceService` (local IPC — đừng đụng), `AgentHostService`/`PtyHostService`/`TmuxSessionService`/`PrivateWorkerApiService` (local/agent-host).
- xAI OAuth trong `out/main.js` (khó, ít giá trị; `orbitBuild:false`, handoff nhiều khả năng đang tắt).

## Rủi ro / lưu ý

- Bật bừa 549 gate dễ phá transport (`agent_host_daemon_lifecycle`, `cursor_agent_host_move_exec`, `nal_websocket_client`, `agent_host_local_loop`…); hai gate `agent_host*` còn được **main process** đọc riêng.
- Rule service-level với service bị drift proto (Automations, AppPublish, Auth, InAppAd, BackgroundComposer, Dashboard, AgentService…) → 404 cho method mới. Dùng method-level hoặc regenerate gen.
- Bidi không route được qua server local HTTP/1.1; mẫu đúng là unary + bản `...SSE` + ép HTTP/1.1.
- `out/main.js` không patch → update/harness có thể ghi đè bản vá; `cursorStartupHttp`/`requestService` lọt qua rule.
- Server-side vẫn kiểm tra thật với trial/promo/admin; stub chỉ đổi UI.

## Chưa chắc (UNKNOWN)

Giá trị gate thật theo user; `cursorStartupHttp` có thực sự được dùng không; provider của shared relay trong Agent Window; always-local có lúc nào rơi về HTTP/2 không; format Connect-web của `GrokBuildBilling`; quyền server-side của service admin; worker/popout/molten có gọi Cursor API không; hành vi UI khi thêm rule cho 6 handler BC.
