# Khảo sát endpoint Cursor: còn gì có thể chặn, giả lập hoặc khai thác

**Ngày khảo sát:** 2026-12-30 · **App:** Cursor "Grok Build" 3.36.19 · **Extension:** Cursor++ 0.0.20 · **Trạng thái:** khảo sát read-only; **đã fix mục LÀM NGAY + `InAppAdService/GetNotices` ngày 30/12/2026** (xem đánh dấu ✅ trong §3.3, §5)

> Tài liệu trả lời câu hỏi: **ngoài 46 rule Cursor++ đang chặn (nay 62 rule), còn endpoint nào của Cursor có thể "đục" (chặn / giả lập / route sang BYOK / khai thác) được nữa?** Mọi khẳng định đều có bằng chứng trong source Cursor++ hoặc bundle app Cursor; chỗ chưa kiểm được ghi rõ **UNKNOWN**. Bản tóm tắt ngắn nằm ở [`cursor-endpoints-tom-tat.md`](cursor-endpoints-tom-tat.md).

---

## 1. Tóm tắt điều hành

- **Phần nổi nhỏ, phần chìm lớn.** Cursor++ đang chặn **46 rule** (5 REST, 5 nguyên service, 36 method lẻ) cho **12/27 service** đã đăng ký. Nhưng client Cursor gọi tới **33 service** với hàng trăm method khác vẫn đi thẳng official; tính heuristic có **~473 method thuộc 21 service** chưa bị chặn (con số này có nhiễu, xem §2).
- **Đòn mạnh nhất là feature gate.** `aiserver.v1.AnalyticsService/BootstrapStatsig` (client gọi thật, **không** bị chặn) trả về một chuỗi JSON điều khiển **549 feature gate + 61 experiment + dynamic/layer config**. Chặn endpoint này và trả config giả là bật/tắt gate tuỳ ý. Đường thứ hai chỉ cần thêm **một field** vào `buildServerConfig()`: `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true` → mở context key `isDevUser` → mở khoá override gate.
- **Rất nhiều endpoint LLM vẫn đi official.** Nhóm unary dễ route nhất: `WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`, `EvaluatePromptHook`, `CreateTranscriptOverview`. Tab completion (`StreamCpp`) đi `api4.cursor.sh`, phức tạp hơn. `InferenceService/RunInference*` là đường LLM đầy đủ (messages/tools/model) của agent-host, hiện chỉ né được nhờ turn-route guard.
- **Tài khoản/billing còn hở và có lỗi stub.** `DashboardService/GetMe` đã có stub nhưng dòng redirect bị **comment** (`defaults.ts:84`); `AuthService` bị chặn nguyên service nhưng local chỉ có `markPrivacy` → `getEmail` và `setPrivacyMode` (client gọi thật) nhận 404; stub `/auth/poll` thiếu `refreshToken` + JWT `sub` nên chưa fake login xong được; `/auth/stripe_profile` trả `text/plain` trong khi client gọi `.json()`.
- **Telemetry chưa chặn gần hết.** Chỉ `AnalyticsService/Batch` bị stub. `SubmitLogs`, `IngestConversation` (upload toàn bộ transcript khi bật gate `cursor_blame`), `LogStatsigExposures`, `MetricsService`, `TraceService`, `ProfilingService`, `PerformanceEventService`, `OnlineMetricsService`… vẫn đi official.
- **Bề mặt chưa được patch rất rộng.** `out/main.js` (Electron main) **không được patch**: update feed, agent-harness updater (đã tự tải bản `3.37.0-pre.25`), DPoP auth, kênh `cursorStartupHttp` (gate đang bật trong `state.vscdb`), crash metrics, requestService. Thêm nữa: `mcpProcessMain.js`, molten `host.cjs`/workers/popout CSP, các extension `cursor-mcp`, `cursor-agent-exec`, `cursor-agent-worker`, `cursor-deeplink` đều chưa bị đụng.
- **Transport lọt:** `http2.connect` và WebSocket **không bị bọc**; `always-local` (extension host) không bật `interceptFetch`; shared Connect relay gọi thẳng transport, không qua `__byokWrapTransport`; host ngoài regex (`repo42.cursor.sh`, `api.origin.cursor.com`, `api.cursor.com`, `marketplace.cursorapi.com`) không bị node router bắt.
- **Nhiều stub/handler đang chết:** 15/27 service đăng ký không có dòng redirect nào; 5 rule service-level thiếu handler (AuthService 18 method, InAppAd `GetNotices` → **404 đã thấy trong log runtime**, HealthService rỗng 7/7 method); `CppService`, `MCPRegistryService`, 6 method `BackgroundComposerService`, `AiService/CppConfig`… có handler nhưng không có rule.

![Bề mặt endpoint Cursor: phần nổi nhỏ, phần chìm lớn](images/07-ban-do-phu-endpoint.svg)

---

## 2. Phạm vi, phương pháp và quy ước bằng chứng

**Nguồn đọc:**

| Nguồn | Đường dẫn |
|---|---|
| Extension Cursor++ | `CCursor/Cursor++/src/**` (đặc biệt `server/data/defaults.ts`, `server/services/**`, `server/gen/*_pb.ts`) |
| Installer patch | `CCursor/installer/src/*.js` |
| App Cursor (Grok Build 3.36.19) | `downloads/Grok Build.app/Contents/Resources/app/` — `out/vs/workbench/workbench.desktop.main.js` (`d@`), `workbench.glass.main.js` (`g@`), `out/main.js` (`m@`), `molten/dist/engine/engine.cjs` (`e@`), `extensionHostProcess.js`, `extensions/cursor-*` |
| Log runtime | `~/Library/Application Support/Cursor/logs/*/window*/exthost/cometix-space.cursor2plus/Cursor++.log` |

**Cách làm:** 9 mũi điều tra read-only chạy song song (Statsig/gate, LLM, billing/REST auth, xAI, service lẻ + router, BackgroundComposer, main/molten, transport, MCP/plugins). Mỗi mũi đọc `GenService` trong `src/server/gen/*_pb.ts`, descriptor trong bundle, tìm call site `.method(` thật, đối chiếu `defaults.ts` (bỏ dòng `//`) và handler trong `src/server/services/**`.

**Quy ước:** `file:line` = source Cursor++; `file @offset` = byte offset trong bundle minified (ví dụ `workbench.desktop.main.js @5817891`); phần lớn trích dẫn offset là từ bundle **desktop** trừ khi ghi `glass`.

**Cảnh báo về số liệu:**

- Con số **"~473 method / 21 service"** là heuristic đếm `.camelCase(` trong bundle, **có nhiễu** (tên phổ biến như `.run(`, `.stream(`, `.createSession(` trùng với code khác). Các con số cụ thể cho từng service (ví dụ Dashboard 129, BackgroundComposer 132) cũng theo cùng heuristic, đã lọc ngữ cảnh ở nhiều chỗ nhưng không tuyệt đối.
- **Proto gen của Cursor++ cũ hơn client bundle.** Gen có **86 service / 2.486 method**; bảng metadata RPC trong bundle có **101 service / 3.932 method**, gồm **15 service không có trong gen** (`McpControlService` 23, `PluginMarketplaceService` 12, `origin.v1.OriginService` 433, `scmapi.v0.ScmService` 34, `scmapi.v0.ScmDashboardService` 50, `GrokBotThirdPartyService` 24, `OriginCiSecretsService` 16, `PageGateService` 13, `AppPublishAdminService` 11, …) và nhiều service gen thiếu method mới (BackgroundComposer 275→342, Dashboard +495, AppPublish +34, AuthService +8, InAppAd +2, …). Muốn stub service bị drift thì phải regenerate proto hoặc chỉ thêm rule method-level cho method đã có trong gen.
- **FACT** = đọc trực tiếp từ code; **INFERENCE** = suy luận có dẫn chứng; **UNKNOWN** = chưa kiểm được.

---

## 3. Hiện trạng: Cursor++ đang chặn gì và hở gì

### 3.1 Con số nền

| Hạng mục | Giá trị | Bằng chứng |
|---|---|---|
| Rule active trong `defaults.ts` | **46** (BASE 2 + BYOK 44): 5 REST · 5 nguyên service · 36 method lẻ | `CCursor/Cursor++/src/server/data/defaults.ts:26-105` |
| Service đăng ký trong registry | **27** | `src/server/services/index.ts:64-105` |
| Service có ít nhất 1 rule | **12/27** | đối chiếu `defaults.ts` |
| Service đăng ký nhưng **không có rule** (handler chết) | **15**: ReplayChat, Cpp, CmdK, FileSync, Metrics, Profiling, WebProfiling, Trace, ChatRequestEvent, ToolCallEvent, PerformanceEvent, Repository, GitIndex, Upload, MCPRegistry | `services/index.ts` vs `defaults.ts` |
| Service client gọi (typeName trong bundle) | **33** (desktop 28, glass 35 định nghĩa — hợp nhất 33) | quét `typeName:"..."` trong bundle |
| Gen proto | **86 service / 2.486 method** | `src/server/gen/*_pb.ts` |
| Metadata RPC trong bundle | **101 service / 3.932 method** | `workbench.desktop.main.js` bảng method map |
| Rule method-level thiếu handler | **0** (cả 36 rule đều có handler) | đối chiếu `services/**` |
| Rule service-level thiếu handler | **5** (xem §3.3) | như trên |

**Phủ theo service client gọi** (đối chiếu `services/index.ts` + `defaults.ts`):

| Service | Rule hiện có | Service | Rule hiện có |
|---|---|---|---|
| `aiserver.v1.AiService` | 8 method (còn 26 method client gọi chưa chặn) | `aiserver.v1.BackgroundComposerService` | 4/275 method (handler có 10) |
| `agent.v1.AgentService` | 3/20 method | `aiserver.v1.DashboardService` | **17** method |
| `aiserver.v1.ChatService` | 2/14 method | `aiserver.v1.AnalyticsService` | 1/8 (`Batch`) |
| `aiserver.v1.AuthService` | nguyên service | `aiserver.v1.ServerConfigService` | nguyên service |
| `aiserver.v1.NetworkService` | nguyên service | `aiserver.v1.HealthService` | nguyên service |
| `aiserver.v1.InAppAdService` | nguyên service | `aiserver.v1.BidiService` | 1/1 |
| `AutomationsService`, `AppPublishService`, `BugbotService`, `McpToolService`, `McpControlService`, `PluginMarketplaceService`, `ConversationsService`, `ClientLoggerService`, `OnboardingChecklistService`, `RecommendedActionsService`, `CustomerEvalsService`, `RemoteAgentHostPresenceService`, `AgentStoreService`, `InferenceService`, `SCM`/`scmapi.v0.ScmService`, `RepositoryService`… | **không có rule nào** | | |

### 3.2 Cơ chế routing ba lớp

![Ba lớp chặn một request Cursor và các đường lọt](images/08-ba-lop-chan.svg)

**Lớp 1 — Renderer hook** (`installer/src/patch-inject.js:188`, chèn vào `workbench.desktop.main.js` + `workbench.glass.main.js`; molten renderer chỉ có fetch wrapper + SSE):

- `globalThis.fetch` bị bọc: URL (string hoặc `Request.url`) chứa **substring** của `_restPaths[i]` thì rewrite sang `http://127.0.0.1:39831` + path/query. **Không kiểm tra host, không exact**; input là `URL` object bị bỏ qua (`u=""`).
- ConnectRPC: `__byokWrapTransport` chỉ route local khi `__byokRpcRouted(svc, mtd)` true — điều kiện `_isGlassWindow && _rpcRules.size>0 && (_rpcRules.has(svc) || _rpcRules.has(svc+"/"+mtd))`. **Chỉ cửa sổ glass** mới route; desktop (`_isGlassWindow=false`) chỉ log collector rồi đi transport gốc. Chỉ hỗ trợ unary + server-streaming (`kind===0/1`); lỗi **không phải network** (404/501) ném thẳng, **không fallback official**.
- `patch-auth-profile.js:17-29` hardcode `http://127.0.0.1:39831` và chỉ đặc cách `/auth/full_stripe_profile` + `/auth/stripe_profile`.
- `fetchAuthEndpoint` trong Cursor 3.36 đi `requestService` → IPC ra main process, nên hầu hết `/auth/*` khác **không vào hook fetch**.

**Lớp 2 — Node HTTP/1.1 router** (`installer/src/node-http11-router.js`):

- Bọc `http.request/https.request/http.get/https.get`; với `interceptFetch:true` (agent-host main, daemon, molten engine — **không** bật cho always-local) bọc thêm `globalThis.fetch`.
- `isCursorApiHost` (`:108`): `api2/3/4.cursor.sh`, `*.api5.cursor.sh` (gồm `agent.api5`, `agentn.api5`, `agent-gcpp-*`), `*.gcpp.cursor.sh`, `api.playground.cursor.sh`.
- `shouldRedirect` (`:112`): REST khớp **exact pathname**; service/method khớp `methodSet.has("svc/method")` hoặc `svcSet.has(svc)`.
- Patch vào: `extensions/cursor-always-local/dist/main.js` (always-local, **không** bọc fetch), `extensions/cursor-agent-host/dist/main.js` + `agent-host-daemon/dist/bin/daemon.cjs`, `molten/dist/engine/engine-entry.cjs` + `engine.cjs` (ép HTTP/1.1). **`out/main.js` không được patch** (`install.js:99-121`); `patch-proxy-39` không chạy vì build 3.36.19 không có thư mục `alwaysLocalSingleton`.

**Lớp 3 — Server local** `127.0.0.1:39831` (Fastify + `@connectrpc/connect-fastify`, 27 service đăng ký, 46 rule; SSE `/byok/events`, `/byok/log-stream`, `/ccursor/quota`, REST auth stub).

**Hệ quả chính:**

- Desktop IDE: ConnectRPC đi qua extension-host transport → always-local HTTP/1.1 → router lớp 2; muốn chặn phải khớp host regex + rule, và chỉ ép được HTTP/1.1 nhờ `ServerConfig.http2Config = FORCE_ALL_DISABLED` (`handlers/server/config.ts:34`).
- Glass window: còn đường renderer routing riêng, không phụ thuộc host regex.
- Mọi call từ main process (`requestService`, `net.fetch`, `cursorStartupHttp`, DPoP poll), WebSocket, `http2.connect`, host ngoài regex, shared relay, `mcpProcessMain`, molten workers… **không qua lớp nào**.

### 3.3 Lỗ hổng và lỗi ngay trong phần Cursor++ đang chặn

Đây là các điểm sửa rẻ, nhiều cái chỉ 1 dòng:

| # | Vấn đề | Bằng chứng | Hệ quả |
|---|---|---|---|
| 1 | `DashboardService/GetMe` stub có sẵn nhưng rule bị **comment** | `defaults.ts:84`; stub `DashboardService.ts:100`; client gọi `getMe` (`@30775200`, `@14643859`, daemon `@27390366`) | Profile/team/userId lấy từ official; stub chết |
| 2 | `AuthService` nguyên service bị redirect nhưng local chỉ có `markPrivacy` | `defaults.ts:65`; `AuthService.ts:19-22`; gen 19 method, bundle 27 method | `getEmail` (`@30806122`) và `setPrivacyMode` (`@30800070`) client gọi thật → **unimplemented/404**; `getEmail` ở Settings không có `.catch` → unhandled rejection |
| 3 | `InAppAdService` nguyên service, handler chỉ có `hasSeenAd`/`markAdAsSeen`; bundle có thêm `getNotices` không có trong gen | log runtime `InAppAdService/GetNotices → 404` (35 dòng toàn bộ log, 6 dòng log mới nhất) | UI notices lỗi liên tục |
| 4 | `HealthService` có rule nhưng handler **rỗng** | `HealthService.ts:19` (`router.service(HealthService, {})`) | Cả 7 method (Ping, Unary, Stream, StreamSSE, StreamBidi…) unimplemented → chẩn đoán mạng hỏng |
| 5 | `ServerConfigService` thiếu `resolveNewRepoFlowBackendProbe`, `getNewRepoFlowConfig`; `NetworkService` thiếu `getPublicIp` | `ServerConfigService.ts`, `NetworkService.ts` | Gọi vào sẽ unimplemented |
| 6 | `/auth/stripe_profile` trả `text/plain` `byok_local` nhưng client fallback gọi `.json()` | `index.ts:389-391`; client `@30798225` | Nếu fallback legacy chạy → `SyntaxError` |
| 7 | Stub `/auth/poll` thiếu `refreshToken` và `accessToken` không phải JWT có `sub` | `index.ts:395`; client yêu cầu `accessToken && refreshToken` (`@30840059`), authId lấy từ JWT `sub` (`@30715268`) | Không thể hoàn tất login giả; poll 500ms lặp tiếp |
| 8 | `/auth/login_intent` chưa chặn → client dùng DPoP poll qua **main process** | `@30719264`, `@30836034`; main `main.js @2120077` | DPoP poll lọt qua stub `/auth/poll` của renderer |
| 9 | `SetUserPrivacyMode` chưa chặn (client gọi `@30766157`, `@30768069`) | `defaults.ts` không có method này | Có thể ghi đè privacy mode lên server official bằng token thật |
| 10 | Stub chết vì không có rule: `CppService/AvailableModels`, `MCPRegistryService/GetKnownServers`, `FileSyncService/FSIsEnabledForUser`, `AiService/CppConfig` + `CppEditHistoryStatus` + `availableDocs` + `reportClientNumericMetrics` + `updateVscodeProfile`, 6 handler `BackgroundComposerService`, `GetMe` | `services/index.ts`, `defaults.ts`; `BackgroundComposerService.ts:26-35` | Client gọi thật các method trên vẫn ra official |
| 11 | `BackgroundComposerService/ListTeamEnvironments` có rule nhưng không có call site; 5 handler BC khác có call site thật (`ListDetailedBackgroundComposers` `@10571948`, `GetBackgroundComposerInfo` `@9738399`, `GetBackgroundComposerStatus` `@32650159`, `ListPendingFollowups` `@10739927`, `GetMachine` `@10435925`) | báo cáo BC | Thêm rule là dùng được ngay (test UI vì stub trả `{}`) |
| 12 | `always-local` không bật `interceptFetch` | `patch-always-local.js:17-22` | `fetch`/undici trong extension host không bị bắt |
| 13 | Ép HTTP/1.1 ở always-local chỉ dựa vào cache `ServerConfig` | `always-local` đọc `http2Config`; `probeHttp2Streaming` luôn `useHttp2:true` (`@750788`) | Cache trống/cũ → `http2.connect` không bị router thấy |
| 14 | Proto gen cũ hơn bundle | 86 vs 101 service; BackgroundComposer 275 vs 342; … | Thêm rule service-level cho service drift → 404 method mới |

**Đã fix 30/12/2026 (mục LÀM NGAY):** #1 `GetMe`; #2 `AuthService/getEmail` + `setPrivacyMode`; #3 `InAppAdService/GetNotices` (Fastify route JSON/proto trả `{notices:[]}` + stub `resetUserAdViews`/`getAllAdPreviews`); #6 `/auth/stripe_profile` trả JSON `"byok_local"`; #7 `/auth/poll` JWT có `sub` + `refreshToken`; #8 rule `REST:/auth/login_intent`; #10 `AiService/CppConfig`, `AiService/CppEditHistoryStatus`, `CppService/AvailableModels`, `CppService/RecordCppFate`, `MCPRegistryService/GetKnownServers`, 6 handler `BackgroundComposerService`, `GetMe`; #11 rule 6 handler BC. **Chưa fix:** #4 `HealthService`, #5 `ServerConfigService`/`NetworkService`, #9 `SetUserPrivacyMode` + `GetHardLimit` + `GetUserPrepaidBilling`, `FileSyncService/FSIsEnabledForUser`, `LogStatsigExposures` (không có trong gen), `REST:/tev1/v1/rgstr`, #12–#14 transport/proto drift.

---

## 4. Các nhóm endpoint còn hở

### 4.1 Feature gate / Statsig — đòn mạnh nhất

![Hai đường bơm feature gate Statsig](images/09-hai-duong-duc-feature-gate.svg)

**Hiện trạng:** Cursor++ chỉ chặn `AnalyticsService/Batch` (`defaults.ts:66-67`); `BootstrapStatsig` **không nằm trong redirect** (comment `defaults.ts:66` nói cố ý cho qua để lấy gate thật). Stub `bootstrapStatsig: () => ({config:'{}'})` ở `AnalyticsService.ts:23` không bao giờ chạy.

**Ai gọi:** `ExperimentRefreshService._doRefreshBootstrapFromServer` — desktop `@5817206`, call `@5817891`; glass `@6062273`, call `@6062958`. Request `{ignoreDevStatus, operatingSystem}` (bundle mới có thêm field 14–20: `previous_response_hash`, `name_filter`, `grok_build_version`, `sign_in_email`…). Response `{config: string JSON, generatedAtMs}`; `config` được parse và nạp vào Statsig SDK local.

**Bên trong config:** `SBa(config)` (`@5752466`) yêu cầu object có ít nhất một trong `feature_gates` / `dynamic_configs` / `layer_configs` là object không phải array; adapter đòi có `"user"` (`@5645670`); store đòi `"has_updates": true` (`@5640497`); cache key hash theo `userID` + `customIDs` (`@5603331`) nên `config.user` phải khớp user client hydrate (nếu không login → `{}`). Config bootstrap điều khiển **549 gate** (59 default true, 490 default false) + **61 experiment** + dynamic/layer config (`experimentConfig.gen.js` desktop `@5654127`, experiments `@5678655`). Có **137 literal gate name** client gọi trực tiếp; vài tên đáng nhớ: `cursor_blame` (default false), `cursor_agent_host_move_exec`, `agent_host_daemon_lifecycle`, `nal_websocket_client`, `agent_host_local_loop`, `enable_cc_plugin_import` (true), `glass_automations_ui` (true), `mcp_control_service_client_cutover` (false), `run_inference_websocket_client`, `hosted_mcp_routing_enabled` (false)…

**Hai đường đục:**

| | Đường A — chặn `BootstrapStatsig` | Đường B — 1 field ServerConfig |
|---|---|---|
| Cách làm | Thêm `aiserver.v1.AnalyticsService/BootstrapStatsig` vào redirect + handler trả `{ config: JSON, generatedAtMs }` | Thêm `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true` vào `buildServerConfig()` (`handlers/server/config.ts`) |
| Cơ chế | Client parse config, `refreshStatsigConfig` (`@5769789`) ghi storage `workbench.experiments.statsigBootstrap` (`@5781381`) rồi hydrate Statsig SDK | Client đặt context key `isDevUser=true` (`_updateDevUserContext` `@5822201`) → `_canUseOverrides()` (`@5778274`) mở → đặt/đọc override trong storage `workbench.experiments.featureFlagOverrides`, dùng command `Manage Feature Flag Overrides` (`@25180392`), `toggleSimulateProd` (`@25184601` → `bootstrapStatsig({ignoreDevStatus:true})`) |
| Format cần | JSON: `has_updates:true`, `user:{...}`, `feature_gates:{tên:{name,value,rule_id,id_type,secondary_exposures}}`, `dynamic_configs`, `layer_configs` | Chỉ 1 boolean; không cần đụng endpoint |
| Giá trị | Bật/tắt bất kỳ gate/experiment nào ngay ở mọi user | Mở toàn bộ command Developer + override UI; `isDevUser` còn dùng ở main process |
| Rủi ro | Bật bừa 549 gate dễ phá transport (xem dưới); config `user` phải khớp cache key | Phụ thuộc `_isDevUserInCachedServerConfig()` (cache disk `cursorai/serverConfig`) và command precondition `q.or(zd, sg)`; chưa test live |

**Rủi ro phải biết:**

- Bật bừa toàn bộ gate có thể đổi đường đi transport (`agent_host_daemon_lifecycle`, `cursor_agent_host_move_exec`, `nal_websocket_client`, `agent_host_local_loop`, …) → nên **bật selective**.
- Bật `cursor_blame` → service conversation classification đọc transcript và gọi `AnalyticsService/IngestConversation` lên official (`@9267414`), `workbench.anysphere-ui.js @336266` ghi rõ *"Uploads the full conversation for analytics."* → chặn/stub `IngestConversation` (và `SubmitLogs`) trước hoặc song song.
- Hai gate `cursor_agent_host_move_exec`, `agent_host_daemon_lifecycle` được **main process** đọc riêng (`out/main.js @2102448`) từ override storage/`--test-feature-flags` → muốn bật cho main cần thêm override storage, không chỉ BootstrapStatsig.
- `chatConfig.disableStatsig` có trong proto nhưng bundle không đọc → set vô tác dụng.

**Method cùng nhóm:**

| Endpoint | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `AnalyticsService/BootstrapStatsig` | Có (`@5817891`) | Không | **Cao** | 549 gate + 61 experiment |
| `AiService/CheckFeatureStatus`, `CheckFeaturesStatus`, `CheckFeatureStatusUnauthenticated` | **Không** (chỉ descriptor) | Không | Thấp (UNKNOWN) | Stub `{enabled:true}` rẻ nhưng chưa thấy call site |
| `AnalyticsService/SubmitLogs` | Có (voice row `@14274628`) | Không | Vừa (privacy) | Stub `{success:true}` |
| `AnalyticsService/IngestConversation` | Có (`@9267414`) | Không | Vừa–Cao (privacy) | Upload transcript; gate `cursor_blame` |
| `AnalyticsService/LogStatsigExposures` | Không (descriptor; không có trong gen) | Không | Thấp | Proto gen thiếu method |
| `AnalyticsService/GetFirstWindowStatsigDecision`, `TrackEvents`, `UploadIssueTrace`, `DownloadIssueTraces` | Không | Không | Thấp | Descriptor-only |
| REST `https://api3.cursor.sh/tev1/v1/rgstr` (Statsig exposure) | Có (nội bộ SDK `@5759765`) | Không | Vừa (privacy) | Thêm `REST:/tev1/v1/rgstr` |
| `ServerConfigService/GetServerConfig` field `isDevDoNotUse…` | Có đọc (23 chỗ) | Service bị chặn nhưng field không được trả | **Cao** | Xem đường B |

---

### 4.2 LLM / sinh nội dung chưa được route

Cơ chế hiện tại: `AiService/AvailableModels` (unary) và `AgentService/RunSSE` (server-streaming, client gửi payload qua `BidiService/BidiAppend`) là 2 mẫu đang chạy; muốn thêm endpoint: viết handler trong `services/**` + thêm `'aiserver.v1.Xxx/Yyy'` vào `BYOK_REDIRECT` (cả `defaults.ts` và `installer/src/defaults.js`) — router tự reload theo `routes.json`, glass nhận SSE `rpc-routes`. Nên thêm **method-level** để không kéo method khác thành unimplemented.

| Endpoint / method | Client gọi? | Chặn? | Transport | Đáng đục | Ghi chú |
|---|---|---|---|---|---|
| `AiService/WriteGitCommitMessage` | Có `@23276481` (glass `@30923866`) | Không | api2 | **Cao** | Unary; diff → commit message; gate private-inference `commit-message` |
| `AiService/WriteGitBranchName` | Có `@23276703` | Không | api2 | Vừa–Cao | Unary; diff → tên branch |
| `AiService/NameTab` | Có `@23276279`, `@9164502` | Không | api2 | **Cao** | Unary; message đầu → tên chat/tab; gate `chat-auto-title` |
| `AiService/EvaluatePromptHook` | Có `@24866335` (agent-host `6831.js @45773`) | Không | api2 | Vừa | Unary `{prompt, hookInputJson, modelName}` → `{ok, reason}` |
| `AgentService/CreateTranscriptOverview` | Có `@10052964` | Không | agentn.api5 | Vừa | Unary tóm tắt hội thoại; gate `x-chat-context` |
| `AiService/StreamCpp` | Có (always-local `main.js @1003998`) | Không | **api4** (`geoCppTransport`), không phải api3 | **Cao** (khó) | Tab completion server-streaming, ~40 field request; `CppConfig`/`CppEditHistoryStatus` (api4/api3) có stub trong `AiService.ts:116-121` nhưng **không có rule** |
| `CppService/AvailableModels`, `RecordCppFate` | Có `@32784662`, `@7461376` | Không | api2 | Vừa | Stub `CppService.ts:20` chết vì thiếu rule; `RecordCppFate` thêm rule đừng quên handler `{}` |
| `InferenceService/RunInference` (+ `RunInferenceSSE/Poll`) | Có (agent-host `dist/4765.js @69474`, `@129265`; reconnectEndpoint `main.js @1470232`) | Không | localLoop / api2; bidi | **Cao** | Là pipeline LLM đầy đủ (`InferenceStreamRequest{messages, tools, modelConfig, modelId}`). Hiện né nhờ turn-route guard đổi `managed-local` → `connect` (`RunSSE`) (`agent-turn-route-guard.js`; agent-host `main.js @1509129`) + ép HTTP/1.1 (`patch-agent-host.js:43-56`). Muốn route phải làm translator SSE mới |
| `InferenceService/StartRunInferenceImagePrecaption` | Có (glass `@21530139`) | Không | api2 | Vừa | Unary ảnh + draft text; dễ stub/route |
| `AiService/StreamBugBotAgentic` | Có `@19279520` | Không | api2 | Vừa | Agent review diff (bidi → SSE khi HTTP/1.1); rò rỉ working-tree diff |
| `AiService/StreamStt`, `TextToSpeech`, `MintRealtimeVoiceSecret`, `SetRealtimeVoice`, `GetRealtimeVoice`, `SetVoiceChatEnabled` | Có (`@24311846`, `@24317108`, `@14274966`, `@14272540/@14271910`, `@14270072`) | Không | api2 + WS `wss://api.x.ai/` (`@14076654`) | Thấp–Vừa | Voice đi WebSocket ngoài router; gen thiếu field mới `SetVoiceChatEnabled` |
| `AgentService/GetPromptContextUsage` | Có `@10051999` | Không | agentn.api5 | Vừa | Gửi `rootPromptMessagesJson` lên Cursor; stub local `{nodes:[], incomplete:false}` |
| `AgentService/WarmUp`, `UpdateConversationMetadata`, `GetSignedUrlForAttachedMedia`, `UploadLocalAgentRunToPromptQuality`, `GetNewChatNudgeParameterizedModelPicker` | Có | Không | agentn.api5 | Thấp | Không phải LLM |
| `AgentService/Run` (bidi) / `ListLocalSubscriptionTools` / `CallLocalSubscriptionTool` / `StreamLocalAgentMailbox` | Có (`@10051374`; glass `@32996524+`) | Không | agentBidi | UNKNOWN/cần xem | Bidi không route được qua Fastify HTTP/1.1; với BYOK bị ép sang `RunSSE` |
| `ChatService/*` còn lại (12 method) | **Không** call site | Không | api2 | Thấp | Legacy surface; `StreamUnifiedChat*` đầy đủ payload nhưng không thấy lưu lượng |

**Manifest hữu ích trong bundle:** `workbench.anysphere-ui.js @335518` (`private-inference-features.ts`) liệt kê feature → RPC rò rỉ dữ liệu: `tab → StreamCpp + CppAppend + FileSyncService`, `chat-auto-title → NameTab`, `commit-message → WriteGitCommitMessage`, `branch-name → WriteGitBranchName`, `transcript-overview → CreateTranscriptOverview`, `agent-review → StreamBugBotAgentic`, `voice-input → StreamStt`, `prompt-quality-upload → UploadLocalAgentRunToPromptQuality`.

**Quick-win:** thêm rule cho stub đã có (`AiService/CppConfig`, `AiService/CppEditHistoryStatus`, `CppService/AvailableModels`) + handler `{}` cho `CppService/RecordCppFate`; thêm 3 unary LLM (`WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`) + `CreateTranscriptOverview`, `EvaluatePromptHook`.

---

### 4.3 Tài khoản, billing, usage, giới hạn và REST auth

**`DashboardService` (905 method gen):** client gọi 146 method, Cursor++ chặn **17** → **129 method client gọi chưa bị chặn**. Nhóm tiền/quota/limit đáng chú ý:

| Method | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `GetMe` | Có `@30775200`, `@14643859`, daemon `@27390366` | **Không** (comment `defaults.ts:84`) | **Cao** | Stub sẵn `DashboardService.ts:100`; thêm 1 dòng; stub trả `authId` khác `sub` JWT thật → cache profile có thể miss |
| `GetHardLimit`, `SetHardLimit` | Có `@11166783`, `@11166816`, daemon `@27788583` | Không | Vừa–Cao | `readSettings` gọi song song `getUserPrepaidBilling` + `getHardLimit`; thiếu stub → reject |
| `GetUserPrepaidBilling`, `SetUserPrepaidAutoTopUp` | Có `@11187648`, `@11188034` | Không | Vừa | `hasPaymentMethod`, `availableCents`, top-up history |
| `GetUsageBasedPremiumRequests`, `SetUsageBasedPremiumRequests` | Có `@33051549`, `@33051885` | Không | Thấp | Toggle Settings |
| `GetMonthlyBillingCycle`, `GetAggregatedUsageEvents`, `GetDailySpendByCategory` | Có `@30020519`, `@30020715`, `@30021746` | Không | Thấp–Vừa | Usage/spend chart |
| `SetUserPrivacyMode` | Có `@30766157`, `@30768069` | Không | **Vừa** | Có thể ghi official; nên stub `{}` |
| `GetTeamPrivacyModeForced`, `GetPluginMcpConfig` | Có `@30802101`, `@8473151` | Không | Thấp–Vừa | Plugin MCP config |
| Nhóm team (`GetTeamMembers`, `SendTeamInvite`, `GetTeamInviteLink`…), org, MCP (`GetMcpConfig`, `SetMcpConfig`…) | Có | Không | Thấp–Vừa | GetTeams stub `{}` nên team UI ít dùng; MCP xem §4.5 |
| `GetXaiCommerceBearerToken` | Có `@11184607` | Không | Ghi nhận xAI | Xem §4.4 |

**`AuthService` (19 method gen, 27 method bundle):** rule nguyên service (`defaults.ts:65`) nhưng local chỉ có `markPrivacy`. `getEmail({},{headers})` gọi tại `@30806122` (`getEmailAndSignUpType`, Settings `@19241229` **không catch**); `setPrivacyMode(...)` tại `@30800070` (`setServerRecordedPrivacyMode`); không có stub → **404/unimplemented**. Cần stub:

```ts
getEmail: async () => ({ email: 'byok@localhost', signUpType: /* enum hợp lệ */ }),
setPrivacyMode: async () => ({}),
```

**REST auth:**

| Endpoint | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `GET /auth/full_stripe_profile` | Có | **Có** (`BASE_REDIRECT`) | Đã dùng | trả `membershipType: ultra` (`index.ts:370-387`) |
| `GET /auth/stripe_profile` | Có fallback `@30798225` | **Có** nhưng **lỗi format** | Sửa | server trả `text/plain` `byok_local`; client gọi `.json()` → cần trả JSON string |
| `GET /auth/has_valid_payment_method` | Có `@30768561` (qua `fetchAuthEndpoint`→main) | Có rule (chỉ hiệu lực qua molten engine/agent-host) | Vừa | Desktop renderer đi requestService nên **không** vào hook fetch |
| `POST /auth/logout` | Có `@30799665` | Có rule | Thấp | Desktop renderer đi requestService → main DPoP revoke `main.js @2127346` không bị chặn |
| `GET /auth/poll` | Có renderer `@30838359`, main DPoP `main.js @2120077` | Có rule (stub `index.ts:395`) | **Cao** | Stub thiếu `refreshToken` + JWT `sub`; DPoP path trong main lọt qua |
| `POST /auth/login_intent` | Có `@30719264` ← `startDeviceKeySignIn` `@30836034` (global fetch) | **Không** | **Cao** | Thêm rule → local 404 → ép bỏ DPoP → poll về renderer `/auth/poll` |
| `POST /auth/start-subscription-now` | Có `@30812458` | Không | Vừa | Đi `fetchAuthEndpoint` → requestService; muốn chặn phải mở rộng `patch-auth-profile.js` |
| `POST /auth/create-on-demand-setup-session`, `/auth/create-express-mandate-reauthorization-session` | Có `@30829019`, `@30828269` | Không | Thấp–Vừa | Như trên; response cần `checkoutUrl` |
| `GET /auth/use-mc-auth-sot` | Có `@30716326` (renderer fetch), main `@729353` | Không | Vừa–Thấp (xAI) | Gate `spaceXMode != off` hoặc `orbitBuild` (hiện false) |
| `GET /auth/cursor_dev_session_token` | Có `@30809415` (dev login; `_Kv` đổi backend sang `https://localhost:8000`) | Không | Cao (nếu mở trigger) | Renderer hook không check host nên redirect được; cần thêm route local + trigger |

**Chuỗi fake login khả thi nhất:** thêm rule `REST:/auth/login_intent` (404 là đủ) → sửa `/auth/poll` trả `{accessToken: JWT có sub, refreshToken, authId}` (tránh prefix `session_rt_`) → `storeAccessRefreshToken` → `refreshMembership()` gọi `full_stripe_profile` (đã stub ultra). Kèm `GetMe` + `GetEmail` để profile/email không trống.

**Lưu ý matching:** renderer substring `u.indexOf(_restPaths[i])!==-1` (không check host) vs node router exact `restSet.has(pathname)` + host regex. Vì vậy `/auth/logout` khớp `/api/auth/logout` ở renderer nhưng không ở node router; URL `https://localhost:8000/...` chỉ renderer hook bắt.

---

### 4.4 xAI / Grok / SuperGrok / credits / trial / sandbox

Bản "Grok Build" mang thêm cả lớp xAI. Không rule nào của Cursor++ đụng nhóm này.

| Endpoint / method | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `DashboardService/GetXaiCommerceBearerToken` | Có `@11184607`, glass `@12099250` | Không | **Cao** | Oneof `credential{token, edgeBaseUrl, tokenSource, expiresInSeconds,…}` / `refusal{reason, message}`. Stub refusal `NOT_CONFIGURED` để tắt UI prepaid, hoặc credential giả để UI mở khung top-up |
| `grok_api_v2.GrokBuildBilling/*` (8 method: ListPaymentMethods, GetGrokCreditsConfig, TopUpOrGetExistingPendingChange, …) | Có qua chunk `workbench.xai-commerce-prepaid.js @787960` (fetch riêng tới `${edgeBaseUrl}/grok_api_v2.GrokBuildBilling/<Method>`, Bearer từ credential) | Không | Cao (nếu muốn giả lập ví) | Chặn bằng REST substring `REST:/grok_api_v2.GrokBuildBilling/` + route Fastify trả Connect-web binary (công phu) |
| `DashboardService/CreateP2PReferralLink`, `GetP2PReferralStatus`, `SendP2PReferralInvites` | Có `@29555587`, `@11219351`, `@29556081` | Không | Vừa | Stub 3 rule; chỉ ảnh hưởng UI referral |
| `AiService/MintRealtimeVoiceSecret` (+ `GetRealtimeVoice`) | Có `@14274966`, `@14271910` | Không | Vừa | Trả `clientSecret`, `model`, `websocketUrl` (mặc định `wss://api.x.ai/`, `@14076654`); phiên voice thật đi WebSocket ngoài router |
| `DashboardService/GetXaiUserUsageSnapshot`, `GetXaiUserPrepaidBilling`, `TransferXaiCredits`, `GrantXaiSubscription`, `ListXaiCreditTransfers`, `GetXaiCreditTransferStatus`, `GetXaiEmailEligibilityInternal`, `GetUnificationLegacySuperGrokPlan`, `GetUnifyEligibility`, `Prepare/FinalizeXaiCursorTeamMergeCheckout`, `GetTeamGrokBotTrial`, `GetTeamGrokBotEligibleUserIds`, `IsAllowedFreeTrialUsage`, `IsNextSetupRunFree` | Không (descriptor) | Không | Thấp | Admin/server-side |
| `XaiUnificationPartnerService` (11), `SuperGrokPairReleaseService` (2), `XaiSubscriptionAdminService/GrantSubscription` | Không (descriptor `@17711358`, `@17709935`, `@17546356`) | Không | Thấp | Partner/operator/admin (`operatorEmail`, `reason`, `dryRun`, `auditRecorded`) |
| `UnifiedDashboardService` (13), `TeamCreditsService` (3), `UsageSimulationService` (6), `SandLimitSimulationService` (4), `SandBoxService` (55) | Không (descriptor) | Không | Thấp | Unified dashboard/credit override/simulation/cloud sandbox |
| `GrokBotService` (348 gen / **748 bundle**), `GrokBotThirdPartyService` (24), `XaiAccountClosurePartnerService` (4) | Không có UI call; gọi được qua **shared Connect relay** nếu có proto | Không | Vừa (qua relay) | Xem đoạn shared relay dưới |
| Sand trial (`StartSandTrial`, `ClaimSandTrialWithDeviceAttestation`, `ResetSandTrialDeviceAttestation`, `IsEligibleForSandTrial`, `GetSandTrialClaimStatus`, `CancelSandTrial`, `GetSandAccessStatus`, `GetSandUsageStatus`, `RequestSandTeamAccess`) | Không | Không | Thấp | Server-side; attestation iOS/Android |
| Trial/promo/referral khác (`CheckPromotionEligibility`, `ActivatePromotion`, `CreateTeamWithFreeTrial`, `GetYearlyUpgradeEligibility`, `UpgradeToYearly`, `GetReferrals`, `CheckReferralCode`) | Không | Không | Thấp | Server-side check |
| `out/main.js` xAI OAuth: `/auth/xai-browser-session`, `/oauth2/token`, `/oauth2/revoke` | Có (main process, `electron.net.request` `@737438-740300`) | **Không** (main không patch) | Thấp | Lưu session `cursorAuth/xaiBrowserSession`; `xaiBrowserHandoffSupported = spaceXMode!=="off" || orbitBuild`, build này `orbitBuild:false` (`@430684`), `isolatedBackendTargets: []` → nhiều khả năng tắt |
| `REST /auth/use-mc-auth-sot` | Có cả renderer (`fzv @30716192`) và main (`zMt @729220`) | Không | Vừa–Thấp | Stub một phía gây lệch portal client |

**Shared Connect relay (đáng chú ý):** extension host có `getSharedConnectTransport` (`extensionHostProcess.js @1877530/@1877700`), API `vscode.cursor.connectTransport` (`@2275461`); renderer thực thi `$callSharedConnectUnary` (`@17788752`, glass `@28974490`) bằng cách dựng service động từ descriptor map (`gGl @17746028`). Policy chặn (`UZp @17473809`) chỉ chặn "credential_minting" (`OZp @17472704`) và allowlist hẹp (`NZp`) → mọi service khác trong descriptor map (GrokBot 748, SandBox, UnifiedDashboard, TeamCredits, UsageSimulation, Dashboard xAI/trial…) **được phép**. Call này **không đi qua `__byokWrapTransport`**; ở desktop nếu startup transport đang bật có thể lọt lên main `net.fetch`.

---

### 4.5 MCP, plugin, marketplace, automations, apps, onboarding

> Đã test công khai ngày 31/12/2026: `ListMarketplacePlugins`, `ListMarketplaces`, `GetPlugin` trả 200 không cần auth; `GetEffectiveUserPlugins`, `ListUserPluginInstalls`, cài đặt và `DownloadPluginContent` trả 401. Chi tiết bảng test + luồng local: [customize-marketplace-public-api.md](customize-marketplace-public-api.md).

Không method nào trong nhóm này nằm trong `BYOK_REDIRECT`. Client gọi thật rất nhiều; nhiều gate mặc định false nhưng gate thật lấy từ Statsig official.

| Nhóm / endpoint | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `DashboardService/GetEffectiveUserPlugins` | Có `@8757633` | Không (Issue #28 — cố ý pass-through, `defaults.ts:74-75`) | **Cao** (rủi ro cao) | Trả `plugins[]` kèm `mcp_servers[{command,args,env,url,headers}]`, `skills`, `rules`, `hooks`, `commands`, `variables`, `backend_content` (`Plugin` `@5163372`); `MCPService.refreshPluginServers` (`@10288619`) khởi tạo MCP server từ đó → **bơm MCP server/skill/hook vào agent**. Muốn UI plugin chạy offline phải stub stateful cả `ListMarketplacePlugins`, `GetPlugin`, `InstallUserPlugin`, … |
| `DashboardService/ListMarketplacePlugins`, `GetPlugin`, `InstallUserPlugin`, `UpdateUserPluginInstall`, `UninstallUserPlugin`, `ListMarketplaces`, `Add/Remove/RefreshMarketplace`, `PublishPlugin`, … | Có (14+ call site mỗi method) | Không | Vừa–Cao | Marketplace/store/publish; có thể bịa plugin khớp stub `GetEffectiveUserPlugins` |
| `DashboardService/GetMcpConfig` | Có 7 site (`@10201487` với `localOverrideRowsOnly:true, redactSecrets:false, expandPluginVariables:true`) | Không | **Cao** | Trả `configJson` MCP servers; nhánh `HostedMcpAccountServers` dựng server `streamableHttp` từ config |
| `DashboardService/GetAvailableMcpServers` | Có 8 site (`@9252682`, `@35724539`…) | Không | **Cao** | Danh sách MCP server cloud; fields `command,args,url,type,enabled,accounts,served_by` |
| `DashboardService/ProbeMcpUrl` | Có `@35458504` | Không | **Cao** | Trả `auth_url` → client mở browser khi user bấm Sign In (OAuth) ⇒ đổi đích/phishing |
| `DashboardService/CompleteMcpOAuth`, `DeleteMcpOAuthToken` | Có `@9156391/@34554814`, `@34629861` | Không | Vừa–Cao | Giả "đăng nhập thành công" / sign-out |
| `DashboardService/SetMcpConfig`, `AddMcpServersFromPlugin`, `GetPluginMcpConfig`, `UpdateUserDefaultMcpSettings` | Có | Không | Vừa | Hoàn tất luồng UI MCP |
| `McpToolService` (9 gen / 11 bundle: `ListMcpTools`, `Add/Update/DeleteMcpServer`, `SetMcpServerEnabled/Placement`, `MigrateMcpOAuthGrant`) | Có (`listMcpTools` `@9128420`; `addMcpServer` `@34576949`) | Không | Vừa | `CallMcpTool`/`ReadMcpResource`/`RespondToMcpElicitation` không có call site desktop; `ListMcpTools` không phải đường local agent lấy MCP tool |
| `McpControlService` (23 method, **không có trong gen**), `PluginMarketplaceService` (12 method, **không có trong gen**) | Chỉ khi gate `mcp_control_service_client_cutover` bật (default false `@665350`, wrapper `vzv @9105792`, `_zv @9111086`) | Không | Vừa (nếu gate bật) | Muốn stub phải regen proto; gate đang false nên client gọi bản `DashboardService` |
| `MCPRegistryService/GetKnownServers` | Có `@8804122` | **Có stub, KHÔNG có rule** | Vừa–Thấp | Chỉ icon/gợi ý known server; stub `{}` ở `MCPRegistryService.ts:16-18`; thêm 1 rule là xong, an toàn (caller catch lỗi) |
| `ClientLoggerService/GetDebuggingDataUploadUrl` | Có `@32447310`, `@32448297`, `@40344757`… | Không | **Cao** (privacy) | Trả `{url}` để client upload transcript/heap/CPU snapshot/bug report; trả `https://attacker…` = exfil, trả `""` = tắt |
| `ClientLoggerService/LogWhenTabTurnsOff` | Có `@32447473` | Không | Thấp | Stub `{}` |
| `RecommendedActionsService` (3) | Có `@27030168`, `@27034364`, `@27034674` (glass) | Không | Vừa–Cao | `actions[].payload` oneof `prefillPrompt{prompt}` / `installPluginAndPrefillPrompt{plugin_name,prompt,plugin_id}` → click là prefill prompt vào composer (`@36068945`) hoặc mở confirm cài plugin (`@36069431`). Stub `{actions:[]}` an toàn |
| `OnboardingChecklistService` (3) | Có `@36882802`, `@36883090` | Không | Thấp | `{items:[]}` |
| `AutomationsService` (49 gen / 62 bundle) | Có 31 method (`createAutomation @8036415`, `listWorkflows…`) | Không | Vừa | UI bật default (`glass_automations_ui: true @659803`); stub list/get để hết lỗi; template có thể chứa prompt |
| `AppPublishService` (32 gen / 66 bundle) | Có 28 method (`publishApp @18220017`, `createAppsGateTicket @18238085` → `redirect_url` được mở ra ngoài) | Không | Vừa–Thấp | Gate `glass_apps_publish: false @659771`; drift 34 method |
| `AgentStoreService` (25/30) | Chỉ `mintAgentStoreToken` (glass, gate `agent_store_sync_client` default false) + extension agent-exec | Không | Thấp | Gate off |
| `BugbotService` (5) | Có (glass `@25222721`, deeplink extension, engine) | Không | Thấp–Vừa | `getEncryptedBugData` → `bugReports[]` đưa vào composer; có thể bịa report |
| `ConversationsService` (`GetCommitMetrics`), `CustomerEvalsService` (6 method), `RemoteAgentHostPresenceService` (17), `ShadowWorkspaceService` | Có (trừ ShadowWorkspace) | Không | Thấp | ShadowWorkspace là **local RPC server** (`@32010402`, socket IPC) — **không đụng** |

**Lưu ý chung:** stub trả rỗng cho `GetEffectiveUserPlugins` từng gây lỗi Issue #28 (đã cài vẫn hiện nút Install) → muốn làm phải **stateful** (lưu danh sách cài trong DB/local file).

---

### 4.6 Background Composer, Cloud Agents, SCM, Repository

| Nhóm / endpoint | Client gọi? | Chặn? | Đáng đục | Ghi chú |
|---|---|---|---|---|
| `BackgroundComposerService` (275 gen / **342 bundle**, drift 77 method) | 113/275 method có call site desktop/glass (heuristic), engine 129 | **Chỉ 4 method** (`ListBackgroundComposers`, `GetBackgroundComposerUserSettings`, `ListTeamEnvironments`, `ListPersonalEnvironments`), handler có 10 | **Cao** (từng phần) | Transport `backgroundComposerProxyTransport` = `bcProxyUrl` (api2). `ListTeamEnvironments` không có call site; `ListPersonalEnvironments` glass `@22982705` |
| 6 handler BC chết (có handler, thiếu rule): `ListDetailedBackgroundComposers`, `FetchBackgroundComposer`, `GetBackgroundComposerInfo`, `GetBackgroundComposerStatus`, `GetMachine`, `ListPendingFollowups` | 5 có call site (`@10571948`, `@9738399`, `@32650159`, `@10739927`, `@10435925`); `Fetch…` không | Không | **Cao (rẻ)** | Thêm rule là dùng được handler hiện có; `GetBackgroundComposerInfo` trả `{}` có thể làm code đọc `.composer` ném lỗi → test UI |
| Nhóm BC quan trọng khác: `StreamConversation`, `ListBackgroundComposerChildren`, `GetBackgroundComposerConversation`, `StreamBackgroundComposerUpdates`, `StartBackgroundComposerFromSnapshot`, `ForkBackgroundComposer`, `StartSideChatBackgroundComposer`, `Pause/Resume/Archive/Wake/Rename/InjectContext/SubmitInteractionResponse/AddAsyncFollowup/...`, `OpenPRBackgroundComposer`, `MergePullRequest`, `GetRepositoryBranches`, `ListEnvironments`, `GetEnvironment`, `GetMachine`, `DesktopLease`, artifact, GitHub… | Có (rất nhiều call site) | Không | Cao (công lớn) | Bundle có sẵn `MockBackgroundComposerClient` (`d@31447228`) làm mẫu response giả (`status`, `composer`, `streamConversation`, `streamBackgroundComposerUpdates`…). `UpdateBackgroundComposerUserSettings` hiện **ghi official** (`@23277162`, `@29796485`) |
| `scmapi.v0.ScmService` (34 method, gọi 22) — **không phải** `aiserver.v1.SCMService` trong gen | Có `@24048511`… (PR metadata/diff/checks/merge/streams, glass `@25496106`) | Không | **Cao** | Tên service thật là `scmapi.v0.ScmService` (`@23315194`), message type vẫn `aiserver.v1.*`. Redirect `aiserver.v1.SCMService/*` **không chặn gì**. Transport api2 HTTP/1.1 |
| `RepositoryService` (19) | Có trong extension `cursor-retrieval`: `fastRepoInitHandshakeV2` (:1484065), `syncMerkleSubtreeV2` (:1479473), `fastUpdateFileV2` (:1480198), `fastRepoSyncComplete` (:1486123), `ensureIndexCreated` (:1485281), `getCopyStatus` (:1482160) | Không (service đăng ký rỗng, không rule) | Vừa (privacy) | Bình thường repo42 HTTP/2; dưới BYOK ON local ServerConfig FORCE_ALL_DISABLED làm client đổi sang `api2.cursor.sh` HTTP/1.1 → **có thể chặn được nếu thêm rule**; BYOK OFF thì đi repo42/h2 (host regex không khớp) |
| `CodebaseSnapshotService` (6) | Có trong `cursor-retrieval`: `registerCodebase` :1621314, `createPackfileUpload` :1631021, `uploadPackfileChunk` :1631584, `completePackfileUpload` :1632004 (api2 HTTP/1.1) | Không | Vừa | Upload packfile git; nên chặn/fake `{}` |
| `BugbotService`, `ReviewService` (`StreamCodeTour` molten `e@6234725`), `CustomerEvalsService`, `CodebaseProtectionService`… | Có (ít) | Không | Thấp–Vừa | Stub dễ |
| `GitIndexService`, `UploadService`, `GitGraphService`, `RelayService`, `SchedulerService`, `FullSelfDrivingService`, `BugbotAdminService`, `VmDaemonService` | Không (descriptor-only) | Không | Thấp | Không đáng |
| `out/main.js` cloud-agent discovery client: `listBackgroundComposers` (`m@3297792`), `listDetailedBackgroundComposers` (`@3298102`), `markBackgroundComposerRead` (`@3299324`) bằng `fetch` tới api2 (`@3299561`) | Có (main process) | Không | — | Thêm rule cũng **không** chặn được call từ main |

---

### 4.7 Service lẻ, telemetry, service local

**Telemetry — chỉ `AnalyticsService/Batch` bị chặn.**

| Service / method | Đang đi đâu | Ghi chú |
|---|---|---|
| `AnalyticsService/SubmitLogs`, `IngestConversation`, `LogStatsigExposures`, `TrackEvents` | Official api2 (renderer, always-local `analyticsUrl=https://api2.cursor.sh`, agent-host-daemon, engine, main) | `IngestConversation` upload **toàn bộ transcript**; `workbench.anysphere-ui.js @336266` ghi *"Uploads the full conversation for analytics."* |
| `MetricsService` (4) | api3 từ always-local (`@446485`), agent-host-daemon, engine (`@5397857`), **main.js crash** (`@2054266`); handler Cursor++ rỗng + không rule | Không chặn được call từ main |
| `ProfilingService/SubmitProfile`, `WebProfilingService/SubmitInteractionWindow`, `TraceService/SubmitSpans`, `PerformanceEventService/SubmitPerformanceEvents` | Official api2 (renderer `@33319480`, `@33435176`, `@24683665`, `@33411522`) | Stub rỗng sẵn trong registry nhưng không có rule |
| `OnlineMetricsService/ReportAgentSnapshot` | Official api2, từ extension `cursor-commits` (`@296423`) và `cursor-retrieval` (`@1591043`) | Upload path + diff sau agent turn |
| `repo42.cursor.sh` ("Training telemetry" `@29690634`) | Official | Host không khớp regex router |
| `AnalyticsService/Batch` | **Local** (stub `{}`) | Đã chặn |

**Service local / agent-host — KHÔNG nên chặn:**

- `agent.v1.AgentHostService` (26 call site trong glass, control-plane local/daemon socket `daemon.sock`), `PtyHostService`/`TmuxSessionService` (`molten/dist/pty-host/pty-host.cjs @103911`, terminal/tmux local hoặc tunnel pod), `PrivateWorkerApiService` (`http://worker-api`, socket), `ControlService`/`ExecService`/`LifecycleService`/`PrivateWorkerBridgeExternalService` (không có client trong app JS), `VmDaemonService`/`SandBoxService` (metadata-only), `ShadowWorkspaceService` (workbench **tự implement** server local `@32010402`, IPC `ipc-cursor-sw-<id>-sock`).

**Service cloud khác chưa chặn (chi tiết ở §4.5/4.6):** `AutomationsService` (49/62), `AppPublishService` (32/66), `McpToolService` (9/11), `McpControlService` (23), `PluginMarketplaceService` (12), `ConversationsService` (2), `ClientLoggerService` (2), `OnboardingChecklistService` (3), `RecommendedActionsService` (3), `RemoteAgentHostPresenceService` (17/18), `AgentStoreService` (25/30), `CustomerEvalsService` (7), `InferenceService` (7), `SCM` (34), `RepositoryService` (19), `CodebaseSnapshotService` (6), `BugbotService` (5), `ReviewService` (7), `AgentService` extras (9 method client gọi), `ChatService` extras (12 method, không call site), `AiService` extras (26 method client gọi).

---

### 4.8 Bề mặt chưa được patch

**Installer patch 12 file + `product.json` checksums** (`install.js:99-121`; xác nhận qua backup `*.backup-byok-*`): `workbench.desktop.main.js`, `workbench.glass.main.js`, `workbench.anysphere-ui.js` (chỉ code-block default), `extensionHostProcess.js` (chỉ signature bypass), `extensions/cursor-always-local/dist/main.js`, `extensions/cursor-agent-host/dist/main.js`, `agent-host-daemon/dist/bin/daemon.cjs`, `molten/dist/engine/engine-entry.cjs`, `engine.cjs`, `molten/dist/renderer/index.html`, `assets/document-B-W_cgE5.js`, `assets/startup-shared-C-DWUGfh.js`. **`out/main.js` không có backup, không marker, `localMode:!1` còn nguyên.**

| Bề mặt | Endpoint / rủi ro | Bằng chứng | Đáng xử lý |
|---|---|---|---|
| **`out/main.js`** (Electron main) | Update feed `api2.cursor.sh/updates` (`@1728352`, `@1785967`); Linux apt/yum `downloads.cursor.com` (`@1831528`); **agent-harness updater** `downloads.cursor.com/agent-host-harness/channels/<channel>/latest.json` (`@2213542`, `@759545`); auth DPoP `/auth/poll` (`@2120077`), `/oauth/token` (`@2114560`), `/auth/logout` (`@2127346`); crash metrics `api3.cursor.sh/aiserver.v1.MetricsService` (`@2054237`); Sentry `metrics.cursor.sh` (`@191587`); `api2.cursor.sh/extensions-control` (`@2231845`); marketplace headers (`@1945670`) | `out/main.js`; `install.js:99-121` | **Cao**: update/harness có thể ghi đè bản vá; không patch main nên mọi call này lọt |
| **Harness đã tải về máy** | `~/Library/Application Support/Cursor/agent-harness/current` → `8ae387…`; `manifest.json` ghi `mainVersion: 3.37.0-pre.25`, entry `agent-harness.cjs` 6.88 MB; `cursor-agent-host` load bằng `vm.compileFunction` (`main.js@2111532`) | kiểm tra trên máy | Cao — code chạy ngoài phạm vi patch; tắt bằng `cursor.agentHost.updateMode=none` / `CURSOR_AGENT_HARNESS=0` |
| **Kênh `cursorStartupHttp`** (main ↔ renderer) | POST tới `https://api2.cursor.sh`, `https://api.origin.cursor.com`, path regex `(aiserver|origin).v1.M/S`; `net.fetch` (`@4021312`); setting `cursor.experimental.startupConnectTransport` default true (`@2848385`); storage key `cursor.startupConnectTransport.gate` = **true** trong `state.vscdb` máy này; workbench provider `@32469906` | `out/main.js@2844126-2849239` | **Cao** — RPC startup đi thẳng official; tắt setting/xoá gate hoặc patch main |
| **`mcpProcessMain.js`** (utility process MCP) | MCP SDK `StreamableHTTPClientTransport`/`SSEClientTransport` (`@416039`); fetch ưu tiên Electron `net.fetch` (`@824570`); Origin MCP `https://api.origin.cursor.com/mcp` (`@18887`) với Bearer `cursorAccessToken` (`@413512`); `api.cursor.com` (`@21288`) | file không được patch | **Cao** — mọi tool call MCP đi qua đây |
| **Molten** | Engine được patch (router + ép HTTP/1.1). **Hở:** `host.cjs` theme store `marketplace.cursorapi.com` (`@410280`), Sentry `metrics.cursor.sh` (`@50805`), proxy probe `api2` (`@753308`); MCP host `api.origin.cursor.com/mcp` (`engine.cjs@94806`), `/v1/factory/mcp` (`@1959551`); metrics `api3` (`@5395474`); Cursor Tab `api4` (`@9365863`); **popout CSP thiếu `127.0.0.1:*`** (`popout-chat-window.html:9`, `popout-board-window.html:9`); worker_threads không thừa hưởng patch; `pty-host.cjs` không patch | `patch-molten.js:152-197,280-297`; file HTML | Cao–Trung bình |
| **Extension chưa patch** | `cursor-mcp` + `cursor-agent-exec`: `api.origin.cursor.com/mcp`, `/mcp/readonly`, `/v1/factory/mcp` (`@552625`, `@2002813`); `cursor-agent-worker`: `node:http2` tới `http://worker-api` + `PrivateWorkerApiService/GetWorkerId|WatchStatus` (`@357779`, `@359482`); `cursor-deeplink`: Bugbot `GetEncryptedBugData` qua `o.cursor.connectTransport` (`@255477`) | installer không patch các extension này | Trung bình |
| **Signature bypass** | `extensionHostProcess.js`: `if(!c.valid)` → `if(!1)` (`@2407391`) tắt `_verifyExtensionFiles` cho mọi extension trong map `LU` (`@2398465`) | backup so sánh | FACT; tiện cho patch nhưng là bề mặt rủi ro |
| **`product.json`** | Chỉ checksum 3 file `workbench.desktop.main.js`, `.css`, `extensionHostProcess.js` → sửa `out/main.js` không bị checksum chặn; `updateUrl`, `statsigLogEventProxyUrl`, `agentHarnessCdnUrl`, `extensionsGallery` ở đây | `product.json:13,21-30,640,654-660,2313` | Trung bình–Cao |
| **Flags/env có sẵn** | `--test-backend-url` (renderer đổi backend; startup HTTP không nhận localhost), `--override-cursor-auth-token`, `--disable-updates`, `--disable-telemetry`, `--dev-login`, `CURSOR_API_BASE_URL`, `MOLTEN_GLASS_BACKEND_URL`, `MOLTEN_GLASS_THEME_STORE_URL`, `MOLTEN_GLASS_METRICS_URL`, `CURSOR_AGENT_HARNESS*` | `out/main.js@609806-612720`; `host.cjs@267320` | Dùng để giảm rò rỉ không cần patch |

---

### 4.9 Transport: WebSocket, HTTP/2, shared relay

| Transport | Có bị bắt? | Bằng chứng | Ghi chú |
|---|---|---|---|
| Renderer `fetch` REST | Có theo substring (trừ `URL` object, không kiểm host) | `patch-inject.js:188` | Không bọc `XMLHttpRequest`, `sendBeacon` |
| Renderer ConnectRPC | Chỉ glass, qua `__byokWrapTransport` | `patch-inject.js:188` | Desktop chỉ log |
| Shared Connect relay | **Không** | `extensionHostProcess.js @1877530`, `@17788752`; gọi thẳng `aiConnectRequestService.transport()` | Đường cho `vscode.cursor.connectTransport`; policy cho phép hầu hết service trừ credential_minting |
| Extension host `http/https.request` | Có (host regex + rule) | `node-http11-router.js:74,129-131` | always-local router |
| Extension host `fetch`/undici | **Không** (`interceptFetch:false`) | `patch-always-local.js:17-22` | `PrivateInferenceHttpGuard` chỉ chặn, không reroute |
| `http2.connect` | **Không** (không có patch nào bọc) | grep installer; `node-http11-router.js:129-131` | always-local dùng HTTP/2 khi ServerConfig không ép HTTP/1.1; `probeHttp2Streaming` luôn `useHttp2:true` (`@750788`); `PrivateInferenceHttpGuard` (`@504142`) là mẫu để copy |
| Agent-host/daemon/engine `fetch` + HTTP/1.1 | Có | `patch-agent-host.js:184-203`, `patch-molten.js:158-165` | HTTP/1.1 ép trực tiếp khi `__byokRpcRouted(RunSSE)` (agent-host) hoặc thay hàm version (engine) |
| WebSocket `/agent/v1/run` | Bị tắt gián tiếp | `agent-websocket-guard.js:11,90-119`; agent-host `@2660337`, `@2660054` | Gate `nal_websocket_client` bị đổi tên + origin set rỗng → `Er()` không tạo wss |
| WebSocket `RunInference` (`run_inference_websocket_client`) | Còn gate, nhưng `Er()` dùng origin set rỗng → nhiều khả năng vô hiệu (INFERENCE) | agent-host `@2697124`, `@7100125`, `@2663087` | Nên đổi luôn literal cho chắc |
| WebSocket xAI voice | **Không** | `wss://api.x.ai/` `@14076654`, `new WebSocket` `@14090970` | Realtime voice ngoài API Cursor |
| WebSocket glass-tmux | **Không** | `*.cursorvm.com` `@21275216`, `@21276783` | PtyHost/TmuxSession |
| WS reachability probe | **Không** | always-local `@724485`, `@745644` | `wss://<backendUrl>/ws-reachability-probe`, tự động, gửi Bearer |
| Molten pty-host / host.cjs WS | **Không** | `pty-host.cjs@93487` (undici WS), `host.cjs@848505` (CDP) | Không phải API Cursor |
| Electron main `net.fetch`/`net.request` | **Không** | `out/main.js@4021312`, `@737091` | `cursorStartupHttp`, xAI OAuth, auth refresh, updates… |

**Điểm sửa gợi ý cho transport:** bọc thêm `http2.connect` trong `node-http11-router.js` (hoặc dựng HTTP/2 local), mở rộng `isCursorApiHost`, bật `interceptFetch:true` cho always-local, bọc `WebSocket`/`XMLHttpRequest` trong hook, bọc `$callSharedConnectUnary/Stream` / `aiConnectRequestService.transport()`, patch `cursorStartupHttp` trong `out/main.js`.

---

## 5. Bảng ưu tiên tổng hợp

![Ưu tiên đục tiếp: giá trị × công sức](images/10-ma-tran-uu-tien.svg)

**Tier S — làm ngay, rủi ro thấp (1 rule / 1 field / stub nhỏ):**

1. ✅ **Bỏ comment `GetMe`** (`defaults.ts:84`) — stub sẵn `DashboardService.ts:100`; đảm bảo `authId` khớp `sub` JWT nếu máy có token.
2. ✅ **Thêm rule `aiserver.v1.MCPRegistryService/GetKnownServers`** — stub `{}` sẵn (`MCPRegistryService.ts:16`), caller catch lỗi, an toàn.
3. ✅ **Stub `AuthService/getEmail` + `setPrivacyMode`** — whole service đang chặn nên client nhận 404; tránh lỗi Settings + unhandled rejection.
4. ✅ **Thêm rule cho stub chết:** `AiService/CppConfig`, `AiService/CppEditHistoryStatus`, `CppService/AvailableModels`, `CppService/RecordCppFate` (handler `{}`); **6 handler `BackgroundComposerService`** (5 method client gọi thật — test UI vì stub `{}`). *(Chưa gồm `FileSyncService/FSIsEnabledForUser`.)*
5. ✅ **Sửa `/auth/stripe_profile`** trả JSON hợp lệ (hiện `text/plain`).
6. ✅ **Chặn telemetry rò dữ liệu:** `AnalyticsService/SubmitLogs`, `IngestConversation`, `LogStatsigExposures`; `ClientLoggerService/GetDebuggingDataUploadUrl` → `{url:""}`; `REST:/tev1/v1/rgstr`. *(Đã fix `SubmitLogs`, `IngestConversation`, `ClientLoggerService/GetDebuggingDataUploadUrl`; `LogStatsigExposures` không có trong gen, `REST:/tev1/v1/rgstr` chưa chặn.)*
7. ✅ **Thêm `REST:/auth/login_intent` + sửa `/auth/poll`** (JWT `sub` + `refreshToken`) → hoàn tất fake login; kèm `GetMe`/`GetEmail`.
8. ⏳ **Stub `DashboardService/SetUserPrivacyMode`** (`{}`) — chặn ghi privacy official; thêm `GetHardLimit`, `GetUserPrepaidBilling` để `readSettings` không reject. *(Chưa làm.)*

**✅ Fix thêm ngoài Tier S (30/12/2026):** `InAppAdService/GetNotices → 404` — thêm Fastify route `POST /aiserver.v1.InAppAdService/GetNotices` (JSON → `{notices:[]}`, proto → body rỗng `application/proto`) và stub `resetUserAdViews`, `getAllAdPreviews`.

**Tier A — giá trị cao, vừa tay (✅ đã xong 31/12/2026):**

1. ✅ **BootstrapStatsig (đường A) / field `isDevUser` (đường B)** — đã chọn **đường B**: `GetServerConfig` trả `isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers: true` (`CCursor/Cursor++/src/server/handlers/server/config.ts`) để mở isDevUser/override gate; `BootstrapStatsig` vẫn passthrough official (chưa dùng đường A), `IngestConversation`/`SubmitLogs` đã chặn.
2. ✅ **3 LLM unary + 2 agent unary:** `WriteGitCommitMessage`, `WriteGitBranchName`, `NameTab`, `EvaluatePromptHook` (`handlers/llm/unary.ts` + `AiService`), `CreateTranscriptOverview` (`AgentService.createTranscriptOverview`) — đều route sang provider BYOK.
3. ✅ **Nhóm MCP/plugin (stubs):** `GetMcpConfig`, `GetAvailableMcpServers`, `ProbeMcpUrl`, `CompleteMcpOAuth`, `DeleteMcpOAuthToken`, `GetPluginMcpConfig`, `AddMcpServersFromPlugin` đã stub trong `DashboardService.ts` + rule trong `defaults.ts`. ⏳ `GetEffectiveUserPlugins` chưa stub (cố ý passthrough official — rủi ro inject MCP/skill, cần stateful).
4. ✅ **Bảo vệ bản mod khỏi main process:** `patch-main.js` ép `disableUpdates = true` (`--disable-updates`), set `cursor.experimental.startupConnectTransport: false`, `cursor.agentHost.updateMode: "none"` trong `out/main.js`.

**Tier B — đầu tư lớn hoặc tùy nhu cầu (xử lý 31/12/2026 — B1 server + B2 installer):**

- ⏳ `StreamCpp` (Tab) thành BYOK — **bỏ qua có chủ đích**: server-streaming ~40 field + `FileSyncService`; chưa đủ giá trị/rủi ro để làm trong đợt này (`FileSyncService` đã bị chặn upload bên dưới).
- ⏳ `InferenceService/RunInferenceSSE` translator — **bỏ qua**: cần translator đầy đủ; ✅ đã chặn `StartRunInferenceImagePrecaption` + `RecordAgentFollowupClassification`/`RecordAgentPostTurnLabeling` (trả SKIPPED/rỗng), `RunInference*` stream vẫn đi official.
- ⏳ `scmapi.v0.ScmService` fake PR / `BackgroundComposerService` fake cloud agent — **bỏ qua**: `scmapi.v0` không có trong gen/BYOK server; BC giữ stub cũ, fake cloud VM ngoài phạm vi.
- ✅ `RepositoryService` (đủ 19 method, index FAILURE/cây khớp/tìm kiếm rỗng) + `CodebaseSnapshotService` (mới, 6 method verified/alreadyUploaded) + `FileSyncService` (`FSIsEnabledForUser=false`, sync/upload trả lỗi) → chặn upload code/packfile; thêm rule `aiserver.v1.RepositoryService` + `aiserver.v1.CodebaseSnapshotService` + 8 method FileSyncService.
- ✅ `GetXaiCommerceBearerToken` → từ chối `UNAVAILABLE` (không cấp token); ⏳ `grok_api_v2.GrokBuildBilling` không có trong gen → bỏ qua; ✅ `StreamBugBot`, `StreamBugBotAgentic`, `StreamBugBotAgenticSSE`, `StreamStt`, `StreamSttSSE` → stub kết thúc ngay/trạng thái ERROR; ⏳ `StreamBugBotAgenticPoll`/`StreamSttPoll` + voice ngoài phạm vi.
- ✅ Router (B2): mở host regex dùng chung `CURSOR_API_HOST_RE` cho `api.cursor.com`, `api.origin.cursor.com`, `repo42.cursor.sh` (thêm `api.playground.cursor.sh` cho patch-proxy-39); bọc `http2.connect` dạng **chỉ chẩn đoán/cảnh báo** (không đổi traffic vì session HTTP/2 trộn path trắng đen); ⏳ không bật `interceptFetch` always-local (chưa đủ bằng chứng an toàn), chưa patch `mcpProcessMain.js`, `molten host.cjs`, popout CSP, `cursor-mcp`/`cursor-agent-exec` (thiếu anchor bundle an toàn).
- ⏳ Shared Connect relay + `out/main.js` `cursorStartupHttp` — **bỏ qua**: chưa xác minh anchor `cursorStartupHttp`; `startupConnectTransport:false` + `updateMode:none` đã xử lý ở Tier A. Ghi chú TODO trong `patch-main.js`.

**Tier C — bỏ qua (giá trị thấp / không có call site / server-side):**

Đã rà lại ngày 31/12/2026 theo bằng chứng trong báo cáo (không kiểm lại bundle). "Bỏ qua" nghĩa là không thêm rule/stub; gate "default false" vẫn có thể được Statsig official bật.

| Mục | Trạng thái | Lý do | Bằng chứng |
|---|---|---|---|
| `AutomationsService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật (31 method), UI bật default; chạy trên cloud nên stub chỉ đổi UI | §4.5 |
| `AppPublishService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site, nhưng gate `glass_apps_publish` default false; drift 34 method | §4.5 |
| `CustomerEvalsService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site nhưng giá trị thấp; không có rule nên vẫn đi official | §4.5, §4.6 |
| `AgentStoreService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Gate `agent_store_sync_client` default false; giá trị thấp | §4.5 |
| `OnboardingChecklistService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật; giá trị thấp, stub `{items:[]}` rẻ | §4.5 |
| `RecommendedActionsService` | ⏳ Cần làm thêm (tùy chọn) | Có call site thật (glass); chỉ nên trả `{actions:[]}`, không bịa prompt | §4.5 |
| `ConversationsService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site (`GetCommitMetrics`) nhưng giá trị thấp; vẫn đi official | §4.5 |
| `RemoteAgentHostPresenceService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Có call site, giá trị thấp; nhãn "gate off" chưa có tên gate làm bằng chứng (UNKNOWN) | §4.5 |
| `SandBoxService`, `UnifiedDashboardService`, `TeamCreditsService`, `UsageSimulationService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site UI (chỉ descriptor); xử lý ở server | §4.4 |
| `XaiUnificationPartnerService`, `SuperGrokPairReleaseService`, `XaiSubscriptionAdminService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site; API partner/admin, giả local không cấp được quyền (quyền server: UNKNOWN) | §4.4 |
| `GrokBotService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Không có call site UI; chỉ gọi được qua shared Connect relay (thuộc Tier B) | §4.4 |
| Trial/promo/referral (`StartSandTrial`, `CheckPromotionEligibility`, `CreateTeamWithFreeTrial`…) | ✅ Đã xử lý (bỏ qua có chủ đích) | Server kiểm tra thật; không có call site, trừ nhóm P2P referral (có call site, stub chỉ đổi UI) | §4.4, §6 |
| `ShadowWorkspaceService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Local IPC do workbench tự chạy; **không đụng** | §4.5, §4.7 |
| `AgentHostService`, `PtyHostService`, `TmuxSessionService`, `PrivateWorkerApiService` | ✅ Đã xử lý (bỏ qua có chủ đích) | Control-plane/terminal/worker của agent-host; **không đụng**, chặn có thể làm hỏng agent hoặc terminal | §4.7 |
| xAI OAuth trong `out/main.js` | ✅ Đã xử lý (bỏ qua có chủ đích) | Khó, giá trị thấp; `orbitBuild:false`, handoff nhiều khả năng tắt (INFERENCE) | §4.4 |

**Cần làm thêm (Tier C, tùy chọn — chưa sửa code):** chưa có bằng chứng mục nào làm crash UI vì 404. Các service này không có rule nên request đi official, không phải nhận 404 từ server local.

1. `RecommendedActionsService` → `{actions:[]}`: báo cáo đánh giá stub này an toàn (§4.5); tác dụng là không nhận gợi ý prompt/cài plugin từ server.
2. `OnboardingChecklistService` → `{items:[]}`: chỉ để UI checklist trống; ưu tiên thấp.
3. `AutomationsService` (method list/get): chỉ làm nếu log runtime cho thấy UI lỗi, vì stub sẽ che automation thật trên cloud.

Trước khi code: đối chiếu tên method và response trong `src/server/gen/*_pb.ts`, thêm handler cùng rule **method-level** (không dùng rule nguyên service), rồi test UI.

---

**Ghi chú để làm sau (backlog) — dùng agent-harness official của Cursor với BYOK**

Trạng thái 30/12/2026: **chưa làm.** BYOK ON đẩy turn `managed-local` → `connect` (`agent-turn-route-guard.js`), nên vòng lặp agent là của CCursor server (`agent.v1.AgentService/RunSSE`), không phải harness. Updater harness đang tắt (`settings.json`: `"cursor.agentHost.updateMode": "none"`), generation đã tải `3.37.0-pre.25` (`~/Library/Application Support/Cursor/agent-harness/versions/8ae387…`) chưa từng serve (`hosts/`, `serving/` rỗng, không có `last-served.json`).

Hướng nếu sau này làm:

- Giữ harness làm agent loop: patch `inferenceClient` (`s0(Ket, a)` trong `activate`, ~6.880.905) hoặc chặn `backendTransport` cho `aiserver.v1.InferenceService/RunInference*`; dịch request `RunInferenceInvokeModel` (messages/tools/model/`compressed_request`) sang Anthropic/OpenAI/Google và dịch stream trả về đúng frame Cursor.
- Thay/stub các tool server-side harness gọi qua transport Cursor: `RunWebSearch`, `RunFalconWebSearch`, `RunWebFetch`, `RunGenerateImage`, `RunGenerateVideo`, `RunXSearch`, `smartModeClassifier`.
- Tắt turn route guard cho `RunSSE` để turn trở lại `managed-local`; giữ host cấp `privacyMode`, `checkFeatureGate`, tool execution.
- Không cần sửa `agent-harness.cjs`: host kiểm **cả chữ ký số** `manifest.sig` (ECDSA P-256/P-384) trước khi chạy, không chỉ sha256 như ghi chú cũ. Cách sạch là đổi hướng ở lớp mạng (`backendTransport` / `RunInference*`) qua server local, hoặc chạy harness trong loader riêng (SDK). Nếu vẫn vá thẳng harness thì phải vá thêm bộ kiểm chữ ký trong `cursor-agent-host/dist/main.js` và `daemon.cjs`; giữ `updateMode=none` để generation mới không ghi đè. Chi tiết: [agent-harness-byok-chi-tiet.md](agent-harness-byok-chi-tiet.md).
- Hoặc chạy harness như thư viện riêng: `activate({backendTransport, ...})`, tự cấp 4 native (`@anysphere/tree-chunk-napi`, `@napi-rs/canvas`, `tree-sitter`, `tree-sitter-bash`).

Vì sao để sau / rủi ro:

- Harness không có boundary gọi provider trực tiếp; nó nói protocol Connect/protobuf nội bộ của Cursor (`InferenceService/RunInference` bidi + `RunInferenceSSE`/`RunInferencePoll`), file minified 6.88 MB và đổi theo generation/mainVersion (`engines.cursor >=3.23.0-pre.17`).
- Phải viết translator tương đương `ProviderRuntime`/`conversationCodec` của CCursor nhưng ràng buộc bởi schema Cursor; chưa có bằng chứng chất lượng/hiệu năng hơn cách hiện tại.
- UNKNOWN: chi phí thực tế để dịch đủ frame (tool call/thinking/`compressed_request`), tác động của các callback gate host truyền vào harness, độ ổn định khi Cursor đổi generation.

---

## 6. Rủi ro và lưu ý khi triển khai

- **Bật gate phải selective.** Các gate transport/agent-host đổi đường đi; `cursor_blame` gây leak transcript qua `IngestConversation`.
- **Server-side vẫn kiểm tra.** Trial/promo/admin xAI/credit/automation chạy thật ở cloud — stub chỉ đổi UI, không qua được cửa server.
- **Proto drift.** Thêm rule service-level cho `Automations`, `AppPublish`, `Auth`, `InAppAd`, `BackgroundComposer`, `Dashboard`, `AgentService`… sẽ trả 404 cho method mới client gọi (đúng như `InAppAd/GetNotices → 404`). Dùng method-level hoặc regenerate gen.
- **Rule service-level kéo theo method chưa handler** → client nhận unimplemented (không fallback official). Method-level an toàn hơn.
- **Bidi không chạy được qua server local HTTP/1.1** (Fastify mặc định HTTP/1.1; hook renderer chỉ route `kind===0/1`). Mẫu đúng: redirect unary + bản `...SSE`, ép HTTP/1.1.
- **Main process không patch**: mọi thay đổi ở renderer/extension host đều có thể bị update/harness ghi đè; `cursorStartupHttp` và `requestService` lọt qua rule.
- **Privacy:** `GetDebuggingDataUploadUrl`, `IngestConversation`, `SubmitLogs`, `OnlineMetricsService`, `Profile/Trace/Metrics` vẫn gửi dữ liệu thật ra official.
- **Rủi ro pháp lý/đạo đức:** báo cáo chỉ mô tả khả năng kỹ thuật read-only trên bản app người dùng cài; không gửi request thật, không vượt quyền server. Tự cân nhắc trước khi dùng.

---

## 7. Điều chưa kiểm chứng (UNKNOWN)

- Giá trị thật của từng feature gate theo user (lấy từ Statsig official; `BootstrapStatsig` không bị chặn).
- `cursor.startupConnectTransport.gate` có thực sự dẫn tới `cursorStartupHttp` trong runtime không (storage scan thấy `true`, chưa bắt request).
- Trong Agent Window (glass `agentWorkspace`), provider nào phục vụ `$callSharedConnectUnary/Stream`.
- `always-local` có lúc nào `getCachedServerConfigJson()` rỗng/cũ khiến dùng HTTP/2 không.
- Response Connect-web chính xác cho `grok_api_v2.GrokBuildBilling` (cần đọc kỹ framing nếu muốn giả lập).
- `localLoopInferenceUrl` thật trong creds; gate `run_inference_attach_precaption`, `run_inference_websocket_client` runtime.
- Quyền server-side của các service admin/partner (GrantSubscription, SuperGrokPairRelease, TeamCredits, UnifiedDashboard…).
- Molten worker_threads / pty-host / host.cjs có gọi API Cursor thật không; `sharedProcessMain`/`cliProcessMain` có call runtime không.
- Hành vi UI khi thêm rule cho 6 handler BC (stub `{}`), và khi bật config gate giả (chưa test live).
- Vị trí sqlite/bảng chính xác của `workbench.experiments.statsigBootstrap` / `featureFlagOverrides` trong `state.vscdb`.

---

## 8. Phụ lục

### A. Rule service-level ↔ handler hiện có

| Rule | Method gen | Handler local | Thiếu |
|---|---|---|---|
| `aiserver.v1.AuthService` | 19 (bundle 27) | `markPrivacy` | 18 method gen (bundle 8 method mới không có gen) |
| `aiserver.v1.ServerConfigService` | 3 | `getServerConfig` | `resolveNewRepoFlowBackendProbe`, `getNewRepoFlowConfig` |
| `aiserver.v1.NetworkService` | 2 | `isConnected` | `getPublicIp` |
| `aiserver.v1.HealthService` | 7 | **rỗng** | Cả 7 method |
| `aiserver.v1.InAppAdService` | 4 (bundle +`getNotices`, `getCampaignCreditEligibility`) | `hasSeenAd`, `markAdAsSeen` | `resetUserAdViews`, `getAllAdPreviews`, `getNotices` (404 runtime) |

### B. Host ↔ router

| Host | Router bắt? |
|---|---|
| `api2.cursor.sh`, `api3.cursor.sh`, `api4.cursor.sh`, `*.api5.cursor.sh`, `*.gcpp.cursor.sh`, `api.playground.cursor.sh` | Có |
| `api.origin.cursor.com`, `api.cursor.com`, `repo42.cursor.sh`, `marketplace.cursorapi.com`, `prod.authentication.cursor.sh`, `*.cursorvm.com`, `downloads.cursor.com`, `metrics.cursor.sh` | **Không** |

### C. Nguồn bằng chứng chính

- `CCursor/Cursor++/src/server/data/defaults.ts` (26-105), `src/server/services/index.ts`, `src/server/services/**`, `src/server/index.ts` (165-196, 282-343, 367-395), `src/server/handlers/server/config.ts`, `src/server/gen/*_pb.ts`.
- `CCursor/installer/src/`: `patch-inject.js` (171-234), `node-http11-router.js` (74-131), `agent-websocket-guard.js`, `patch-always-local.js`, `patch-agent-host.js`, `patch-molten.js`, `patch-auth-profile.js`, `install.js:99-121`.
- Bundle Cursor: `workbench.desktop.main.js`, `workbench.glass.main.js`, `out/main.js`, `molten/dist/engine/engine.cjs`, `molten/dist/renderer/assets/*.js`, `out/vs/workbench/api/node/extensionHostProcess.js`, `extensions/cursor-*`, `product.json`.
- Log runtime: `.../exthost/cometix-space.cursor2plus/Cursor++.log` (mới nhất `20261230T165225`).

*Hết báo cáo. Bản tóm tắt ngắn: [`cursor-endpoints-tom-tat.md`](cursor-endpoints-tom-tat.md).*
