# Cursor++ (CCursor): kiến trúc và cách hoạt động

Tài liệu này giải thích cách repo `CCursor/` trong dự án này hoạt động. Dữ liệu được đọc từ mã nguồn trong thư mục `CCursor/` cạnh tài liệu này. Mọi con số và luồng dưới đây có dẫn chứng trong file nguồn tương ứng.

## Tóm tắt trong ba câu

Cursor++ cho phép dùng API key riêng (Anthropic, OpenAI, Gemini, hoặc endpoint tương thích OpenAI) để chạy Cursor thay vì gói đăng ký của Cursor. Nó gồm hai phần: **installer** sửa file cài đặt của Cursor để chặn các request trong danh sách trắng và chuyển sang máy local, và **extension** chạy một server local `127.0.0.1:39831` đóng vai trò Cursor API, tự dựng danh sách model, tự chạy vòng lặp Agent và gọi LLM của anh. Khi tắt BYOK, danh sách chặn bị rút về tối thiểu và mọi thứ đi về server Cursor chính thức như bình thường.

## Bản đồ repo

| Thư mục | Vai trò | Công cụ build |
|---|---|---|
| `Cursor++/` | Extension `cometix-space.cursor2plus`: server Fastify + ConnectRPC, tổ chức Agent, UI sidebar, test vitest | pnpm, esbuild, TypeScript |
| `installer/` | CLI `ccursor`: dò Cursor, cài vsix nhúng sẵn, patch file Cursor, backup/restore | npm, esbuild |
| `docs/` | Tài liệu anh đang đọc, kèm `images/` chứa biểu đồ SVG | — |

Vài số liệu đo được từ mã nguồn:

- **27 service** ConnectRPC được đăng ký trong `Cursor++/src/server/services/index.ts`.
- **24 tool Agent** đang kích hoạt trong `Cursor++/src/server/handlers/agent/toolkit/registry.ts` (`SemanticSearch` có file định nghĩa nhưng bị comment, không đăng ký).
- **59 file test** `*.test.ts` trong `Cursor++/src/server/tests/`; chưa chạy vì máy chưa cài `node_modules`.
- Extension khai báo `"extensionKind": ["ui"]`, `"activationEvents": ["*"]`, và hai API proposal `"cursor"`, `"cursorAgentHost"` trong `Cursor++/package.json`.
- Repo không chứa `dist/` hay `vsix/`; muốn cài phải build trước (xem cuối tài liệu).

## Phiên bản Cursor được hỗ trợ

README chỉ ghi điều kiện chung **"Requires Cursor IDE + Node.js >= 18"** (`README.md:127`), không ghim một bản duy nhất. Bản mã nguồn mới nhất nhắm tới **Cursor 3.36.4**: commit `cd33057` (2026-12-29) sửa anchor HTTP/1.1 của engine molten cho 3.36.4 và bổ sung chặn fetch REST tài khoản; comment tương ứng ở `installer/src/patch-molten.js:60`.

Installer dùng các nhánh điều kiện theo version, trải từ 3.1.17 đến 3.36.4:

| Mốc Cursor | Thay đổi được xử lý | Nơi xử lý |
|---|---|---|
| 3.1.17 | pattern `always-local` cũ (`.activate = function`) | `patch-always-local.js:199` |
| 3.2.11+ | webpack exports mới (`n.d(r, {activate: ...})`) | `patch-always-local.js:203` |
| 3.6.0–3.9.0 | thiếu CSS KaTeX, phải chèn link | `patch-katex.js:30` |
| 3.8+ | thêm bundle `workbench.glass.main.js` | `detect.js:103` |
| 3.9+ | transport chuyển vào `alwaysLocalSingletonMain.js` | `patch-proxy-39.js` |
| 3.11.25+ | tự gọi `syncBuiltinESMExports`, bỏ patch sync tay | `patch-proxy-39.js:18` |
| 3.13+ | xuất hiện `cursor-agent-host` | `patch-agent-host.js` |
| 3.16.29+ | turn router (`managed-local` / `connect`) | `agent-turn-route-guard.js:1` |
| 3.17.8+ | anchor ConnectRPC đổi từ đường dẫn đầy đủ sang `callback-client.js` | `patch-inject.js:38` |
| 3.26.16+ | `molten/` (Agents Window) và daemon `daemon.cjs` | `patch-molten.js:2` |
| 3.29+ | `BidiAppend` gửi payload bằng `dataBinary` | `BidiService.ts:5` |
| 3.30+ | topology đổi từ `_agentHostEnabled` sang `_topologyEnabled` | `agent-host-topology.js:6` |
| 3.32+ | app macOS đổi tên thành `Grok Build.app` | `detect.js:2` |
| 3.36.4 | engine molten đổi cách chọn `http2`/`1.1` | `patch-molten.js:60` |

Vì anchor nằm trong bundle đã minify của Cursor, mỗi bản Cursor mới đều có nguy cơ làm lệch anchor. `ccursor check` được viết đúng cho việc này: chạy thử toàn bộ anchor AST mà không ghi file, trả exit code 1 nếu bất kỳ mục nào không khớp (`installer/src/check.js:1`).

## Kiến trúc tổng thể

![Các tiến trình Cursor được patch nối tới BYOK server local và LLM provider](images/01-kien-truc.svg)

Cursor không chạy một tiến trình duy nhất mà tách thành nhiều tiến trình con: renderer (UI), extension host, Agent Host (từ 3.13), singleton (từ 3.9), và với Agents Window là molten renderer + engine (từ 3.26.16). Một patch ở một tiến trình không ảnh hưởng tiến trình khác, nên installer phải cài cùng một cơ chế router vào từng nơi:

- **Renderer hook**: chèn vào đầu `workbench.desktop.main.js`, `workbench.glass.main.js`, và entry module của molten renderer. Hook bọc transport ConnectRPC (`__byokWrapTransport`) và `globalThis.fetch`, đồng thời tạo EventSource nhận lệnh từ server.
- **Router HTTP/1.1 trong từng tiến trình** (Node): chèn qua `buildNodeHttp11RouterPayload()` trong `installer/src/node-http11-router.js`. Router thay `http.request` / `https.request` để request nào có host là Cursor API và path nằm trong danh sách trắng thì đổi đích sang `http://127.0.0.1:39831`. Payload được nhúng vào extension host cũ (`always-local`), Agent Host (`dist/main.js` + `daemon.cjs`), và singleton process.
- **Server local**: extension tự chạy server Fastify + ConnectRPC, sở hữu toàn bộ logic model, Agent, lưu trữ, và phát sự kiện SSE.

Lý do phải có nhiều lớp chặn: ConnectRPC mặc định đi HTTP/2 (`http2.connect`) nên router `http/https.request` không thấy; WebSocket cũng đi đường riêng nên phải tắt gate `nal_websocket_client`; Agent Window có thể phát RPC thẳng từ renderer nên glass có thêm lớp chặn ngay trong transport wrapper; còn molten engine thì dùng `undici` (`globalThis.fetch`) cho REST tài khoản.

## Installer: 7 bước sửa Cursor

![Bảy bước cài đặt của installer, mỗi bước có backup riêng](images/02-cai-dat.svg)

Thứ tự thực tế trong `installer/src/install.js`:

| Bước | Việc làm | File chính |
|---|---|---|
| 0 | Dò đường dẫn Cursor, đọc version, kiểm tra trạng thái cũ | `detect.js` |
| 1 | Release cấu hình mặc định `~/.ccursor/` | `release-defaults.js` |
| 2 | Giải nén vsix nhúng sẵn vào `<app>/extensions/cursor2plus/` | `extension-embed.js` |
| 3 | Chèn hook renderer vào `workbench.desktop.main.js` + `workbench.glass.main.js` | `patch-inject.js` |
| 3b | Chèn hook + CSP + refresh bridge + engine router cho molten | `patch-molten.js` |
| 4 | Router + chờ server + bỏ kiểm tra signature + tắt WebSocket gate cho `always-local` | `patch-always-local.js` |
| 5 | Router + chờ server + tắt WS + turn route guard cho `cursor-agent-host` (kể cả daemon) | `patch-agent-host.js` |
| 6 | Router + `syncBuiltinESMExports` trong `alwaysLocalSingletonMain.js` | `patch-proxy-39.js` |
| 7 | Chèn link CSS KaTeX (chỉ Cursor 3.6.0–3.9.0) + cập nhật checksum | `patch-katex.js`, `checksum.js` |

Vài điểm thiết kế đáng chú ý:

- **Extension được đặt làm built-in extension** (`<app>/extensions/cursor2plus`, không phải thư mục extension người dùng). Mã extension (`extension.ts:405`) giải thích Cursor chỉ cấp proposal `cursor` / `cursorAgentHost` cho extension built-in.
- **Backup theo tag**: mỗi nhóm patch có tag riêng (`inject`, `molten`, `always-local`, `agent-host`, `proxy-39`, `katex`), file backup có dạng `<file>.backup-byok-<tag>-<timestamp>` (`backup.js`). Khi `uninstall`, các nhóm được phục hồi theo thứ tự ngược lại để từng lớp file trở về đúng trạng thái trước khi bị patch (`uninstall.js:1`).
- **Checksum**: `product.json` của Cursor chứa checksum SHA-256 (base64, bỏ dấu `=`) cho các file trong `out/`. Sau khi sửa workbench, installer tính lại checksum của đúng các file đã đổi và ghi lại `product.json` (`checksum.js`).
- **Release cấu hình** (`release-defaults.js`): `routes.json` được cập nhật `redirect` theo danh sách trắng mới nhất nhưng giữ `byokMode`, `server`, `collector` người dùng đã đặt; `providers.json` giữ nguyên nếu đã tồn tại (không ghi đè API key); `models-catalog.json` (snapshot models.dev cho UI gợi ý model) bị ghi đè; `web-tools.json` tạo nếu thiếu. Với cài đặt mới tinh, installer đọc `state.vscdb` của Cursor: chưa đăng nhập hoặc chưa xong onboarding thì đặt `byokMode: 0`, ngược lại `byokMode: 1`.
- **Cài lại / nâng cấp**: nếu hook renderer đã được cài từ bản ccursor cũ (có marker nhưng thiếu revision hiện tại), `install` từ chối sửa tiếp và yêu cầu chạy `ccursor update` (uninstall rồi install lại từ bản gốc).
- **Chia sẻ dữ liệu mặc định**: `installer/src/defaults.js` và `Cursor++/src/server/data/defaults.ts` phải giữ đồng bộ với nhau (comment ở đầu cả hai file).

Các lệnh CLI (`installer/src/cli.js`): `install`, `uninstall`, `update` (alias `upgrade`), `status`, `check`, `local-mode`, `local-mode-off`, `help`. `local-mode` là công cụ phụ, độc lập với luồng cài chính, không bị `uninstall` đụng tới.

### Patch renderer làm gì

Payload hook (`buildHookPayload()` trong `patch-inject.js:148`, revision marker `__byokHookRev4`) gồm:

1. Bọc `transport.unary` và `transport.stream` của ConnectRPC: gắn header `x-client-wid` (window id của Cursor) vào mọi request, log event về collector, và với cửa sổ `glass` thì tự gửi RPC khớp `_rpcRules` thẳng tới server local bằng giao thức Connect nhị phân (unary và server-streaming). Nếu server local không với tới được thì fallback về transport gốc của Cursor; lỗi nghiệp vụ từ local thì ném ra bình thường.
2. Bọc `globalThis.fetch`: request REST có URL chứa path trong `_restPaths` thì đổi đích sang server local (giữ nguyên path và query). Danh sách ban đầu chỉ có `BASE_REDIRECT` (`/auth/full_stripe_profile`, `/auth/stripe_profile`); danh sách đầy đủ được server đẩy xuống qua SSE `event: routes` sau khi EventSource kết nối.
3. `globalThis.__byokRefreshModels()`: gọi `__byokAiSvc.refreshDefaultModels()` nếu đã bắt được tham chiếu aiService từ workbench, nếu không thử `__byokMoltenRefreshModels()`, cuối cùng thử click nút `[title="Refresh model list"]`.
4. EventSource tới `/byok/events`: nhận `event: refresh` (gọi refresh model), `event: routes` (cập nhật `_restPaths`, lưu `byokMode` vào localStorage), `event: rpc-routes` (cập nhật `_rpcRules`), `event: error` (báo server offline qua nút glass).
5. Nút BYOK ở chân sidebar glass: gửi `POST /byok/mode` với giá trị đích (idempotent), fallback `/byok/toggle` nếu server cũ trả 404. Ngoài ra hook chèn nút refresh vào model picker (tìm `[data-component="menu-filter-input"] input` hoặc `input[placeholder="Search models"]`).
6. `globalThis.__byokAgentHostTopology(enabled)`: với cửa sổ remote (Remote-SSH / WSL / Dev Container) và BYOK đang bật, trả `false` để Cursor chọn topology legacy thay vì bật Agent Host ở máy remote (Agent Host ở remote không gọi được server local). Trạng thái BYOK lúc khởi động lấy từ localStorage, chưa có thì lấy từ `routes.json` tại thời điểm cài.

Với molten renderer (`patch-molten.js`), hook được chèn với label `molten` nên `_isGlassWindow=false`, không có ConnectRPC client để route; bù lại installer nới CSP `connect-src` cho `http://127.0.0.1:*` và `http://localhost:*`, chèn `__byokMoltenRefreshModels` vào chunk chứa `models.catalog` (từ 3.32.25), và patch engine molten để ép HTTP/1.1 + cắm router + chặn `fetch` cho REST tài khoản.

### Các guard trong tiến trình Node

- **Router HTTP/1.1** (`node-http11-router.js`, marker `__byokHttp11RouterV4`): wrapper `http.request`/`https.request` (và `fetch` cho molten engine) chỉ can thiệp khi hostname là Cursor API và path khớp danh sách trắng đọc từ `routes.json`; đổi host/port sang server local và gắn `x-client-wid` nếu có. Biến thể `sharedProcess` dùng cho `daemon.cjs` (một daemon phục vụ nhiều cửa sổ) không gắn window id để log không bị gán nhầm cửa sổ.
- **Chờ server**: chèn cơ chế đợi server local sẵn sàng trước khi transport gửi request, tránh lỗi lúc Cursor vừa khởi động (`injectActivateWait` trong `patch-always-local.js`).
- **Chặn WebSocket** (`agent-websocket-guard.js`): dùng AST tìm gate `nal_websocket_client` và thay bằng gate tắt `__byok_disabled_nal_websocket_client`; nhận diện và bỏ qua các định nghĩa metadata Statsig của Cursor 3.32–3.33 để không khớp nhầm. Mục đích: ép Agent đi HTTP/1.1 để router bắt được. Ngoài ra, `GetServerConfig` trả `http2Config: FORCE_ALL_DISABLED` để Cursor tắt HTTP/2 mà không phụ thuộc cài đặt tay của người dùng (`handlers/server/config.ts:34`).
- **Turn route guard** (`agent-turn-route-guard.js`, 3.16.29+): thay object `{runtime:"managed-local",reason:"eligible"}` thành `{runtime:"connect",...}` khi `__byokRpcRouted("/agent.v1.AgentService/RunSSE")` trả true. Nếu tìm thấy fingerprint của router mà không tìm thấy object cần sửa thì báo lỗi (fail closed) chứ không âm thầm bỏ qua.

## Định tuyến request

![Luồng quyết định một request của Cursor đi đâu](images/03-dinh-tuyen.svg)

Danh sách trắng nằm trong `~/.ccursor/routes.json`, gồm hai phần (`defaults.js` / `defaults.ts`):

- **`BASE_REDIRECT`** — luôn bật ở cả hai chế độ: `REST:/auth/full_stripe_profile`, `REST:/auth/stripe_profile`. Hai endpoint này được stub để Cursor nghĩ tài khoản là `ultra` (tránh màn hình mời nâng cấp), đồng thời không chặn luồng đăng nhập thật khi BYOK OFF.
- **`BYOK_REDIRECT`** — chỉ có hiệu lực khi `byokMode === 1`:
  - Lõi: `aiserver.v1.AiService/AvailableModels`, `agent.v1.AgentService/RunSSE`, `agent.v1.AgentService/UploadConversationBlobs`, `agent.v1.AgentService/NotifyConversationClone`, `aiserver.v1.BidiService/BidiAppend`.
  - Lưu trữ local: `ChatService/GetConversationSummary`, `ChatService/StreamSpeculativeSummaries`, bốn RPC KnowledgeBase, `GetDefaultModel`, `GetDefaultModelNudgeData`, `ServerTime`.
  - Stub cả service hoặc từng method: `AuthService`, `AnalyticsService/Batch`, nhiều method `DashboardService`, `ServerConfigService`, `NetworkService`, `HealthService`, `InAppAdService`, bốn method `BackgroundComposerService`.
  - REST: `/auth/has_valid_payment_method`, `/auth/poll`, `/auth/logout`.
  - Những method không nằm trong danh sách (ví dụ `DashboardService/GetEffectiveUserPlugins`, `ListMarketplacePlugins`) đi thẳng về Cursor chính thức; comment trong `defaults.js` ghi rõ đây là chủ ý vì stub local sẽ trả sai.

Request do đó được kiểm tra ở đúng nơi nó đi qua: renderer (fetch wrapper + transport wrapper của glass) và router `http/https.request` trong từng tiến trình Node. Nếu request không khớp rule nào, nó giữ nguyên đích Cursor API.

### Các kênh SSE của server local

Server (`Cursor++/src/server/index.ts`) công bố:

| Endpoint | Vai trò |
|---|---|
| `/byok/events` | Renderer kết nối; khi kết nối nhận ngay `routes` + `rpc-routes`; sau đó nhận `refresh`, `routes`, `rpc-routes`, `shutdown` |
| `/byok/log-stream?windowId=N` | Extension host mỗi cửa sổ subscribe log SSE theo window id |
| `/byok/mode`, `/byok/toggle` | Đổi chế độ BYOK qua REST |
| `/byok/debug` | Xem số kết nối SSE đang mở |
| `/health` | Trả `{ok:true, mode:"byok"}` để cửa sổ khác nhận diện server |
| `/auth/*` | Các stub đăng nhập/Stripe profile |

`pushRoutesUpdate()` phát `event: routes` (danh sách REST, bỏ tiền tố `REST:`) và `event: rpc-routes` (danh sách service hoặc service/method). `bumpRefreshSignalForModeChange()` phát `refresh` ngay (sau debounce 500ms) và phát thêm lần nữa sau 1500ms: lý do được ghi trong `server/index.ts` — Cursor gộp các request refresh model đang bay, nên request phát sau khi đổi chế độ có thể bị gộp vào request cũ gửi trước đó và nhận danh sách cũ.

### Collector log

Hook renderer đẩy log (batch tối đa 50 event, `POST /hook`) về `collector.host:collector.port` trong `routes.json`, mặc định `127.0.0.1:14800`. Endpoint `/hook` này chỉ có trong công cụ độc lập `Cursor++/tools/collector.mjs` (ghi JSONL `~/.ccursor/logs/hook.jsonl`, xem qua WebSocket `/ws` hoặc `tools/index.html`); không thấy server BYOK đăng ký route `/hook`. Nếu collector không chạy, hook tự tắt việc gửi log trong phiên đó và in cảnh báo console.

## BYOK ON và OFF

![So sánh BYOK ON và BYOK OFF, và cách gạt công tắc cập nhật whitelist ngay](images/04-byok-on-off.svg)

`byokMode` có hai giá trị 0 và 1, nằm trong `routes.json` và được đọc bởi cả extension lẫn router. Khi gạt công tắc (sidebar, status bar, command palette, hoặc REST `/byok/mode`):

1. Extension ghi `routes.json` nguyên tử (`requestByokMode` trong `routesStore.ts`), rồi phát SSE `routes` + `rpc-routes` + `refresh` tới mọi cửa sổ.
2. Renderer cập nhật danh sách chặn ngay mà không cần khởi động lại Cursor; router Node trong các tiến trình đọc `routes.json` theo mỗi request nên cũng đổi theo ngay.
3. OFF rút `redirect` về đúng `BASE_REDIRECT`, nên `/auth/poll`, `/auth/logout`… đi về Cursor thật để đăng nhập hoạt động; `AvailableModels` và `RunSSE` cũng đi về Cursor thật.

Một chi tiết hữu ích: extension theo dõi `routes.json`, `providers.json`, `web-tools.json` bằng watcher. Sửa file bằng tay từ terminal cũng được nhận trong vài trăm ms; provider cache (SDK client đã khởi tạo) được xóa khi `providers.json` đổi để request sau dùng key/baseUrl mới.

## Model và provider

![Từ providers.json qua AvailableModels, resolveModel, ProviderRuntime đến frame Cursor](images/05-model-provider.svg)

### `providers.json`

Mỗi provider là một `ProviderEntry` (`Cursor++/src/server/data/defaults.ts:236`):

```json
{
  "id": "my-anthropic",
  "name": "Anthropic",
  "type": "anthropic",
  "baseUrl": "https://api.anthropic.com",
  "auth": { "kind": "apiKey", "value": "sk-ant-..." },
  "proxyUrl": "http://127.0.0.1:8080",
  "headers": { "anthropic-beta": "..." },
  "models": [
    {
      "id": "claude-sonnet-4",
      "apiModel": "claude-sonnet-4-20250514",
      "displayName": "Claude Sonnet 4",
      "thinking": true,
      "thinkingLevel": "medium",
      "contextTokenLimit": 200000,
      "maxOutputTokens": 16384,
      "defaultOn": true,
      "parameters": { "thinking": true, "effort": ["low", "medium", "high"], "context": [200000] }
    }
  ]
}
```

`type` nhận 4 giá trị: `anthropic`, `openai-chat`, `openai-responses`, `gemini`. `proxyUrl` chỉ áp dụng cho Anthropic/OpenAI (Gemini SDK không có điểm inject fetch). `headers` được gắn thêm vào mọi request LLM. Một model có thể khai báo `parameters` để UI sinh các biến thể (variant) xoay quanh thinking/effort/reasoning/context/fast/custom.

`isModelDefaultOn()` quy định rõ: chỉ model có `defaultOn === true` mới được xem là bật; bỏ trống nghĩa là tắt. Cùng một hàm được dùng cho `AvailableModels` và `GetDefaultModel` để tránh lệch nhau.

### Đường đi của một model

1. **`AvailableModels`** (`services/core/AiService.ts`): trả về danh sách model dựng từ `providers.json` (`byokModelBuilder.ts`), `modelNames`, feature config rỗng và `displayConfiguration.hideRoutedModelView = true` để model picker ẩn chế độ Auto/Routed. Kiểu trả lời này cũng chứa `defaultOn`, biến thể, thông tin context.
2. **`GetDefaultModel`**: đẩy model bật đầu tiên làm mặc định, kèm `thinkingModel` nếu có; trả `{}` nếu chưa cấu hình model nào.
3. **Model id phía client**: Cursor đôi khi gửi tên giả `"default"`, `"auto"` hoặc rỗng. `requestedModelId.ts` ánh xạ các tên này về cùng model mặc định mà `GetDefaultModel` chọn; nếu vẫn không có thì báo lỗi.
4. **`resolveModel(modelId)`** (`handlers/models/mapper.ts`): tra trong chỉ mục đảo của `providersStore`. Không tìm thấy thì ném `ModelNotFoundError`, tuyệt đối không fallback sang provider khác. Model không khai báo `contextTokenLimit` thì nhận 0 (UI hiện 0/0 để nhắc cấu hình) và `maxOutputTokens` mặc định 8192.
5. **`ProviderRuntime`** (`handlers/llm/providerRuntime.ts`): gom 4 thứ theo provider — `provider` (SDK thật), `conversationCodec` (chuyển message/tool sang định dạng của từng hãng), `stateStrategy` (xử lý block thinking: signature Anthropic, encrypted_content OpenAI Responses, thoughtSignature Gemini) và `promptProfile` (system prompt, tool catalog). SDK client được cache theo `ProviderEntry.id`.
6. **Thinking level** (`ThinkingLevel` = `minimal | low | medium | high | xhigh | max`): OpenAI truyền thẳng `reasoning_effort`; Anthropic map `minimal → low`, `xhigh → max`; Gemini bão hòa `xhigh/max → HIGH`. Nếu cả `thinkingLevel` và `thinkingBudgetTokens` cùng được truyền thì budget bị bỏ; bật thinking mà không có level/budget thì lỗi cấu hình, báo bằng banner Cursor kèm gợi ý mở panel.
7. **Stream**: provider trả `LLMStreamEvent` chuẩn hóa (`text_delta`, `thinking_delta`, `tool_use_start/delta/done`, `usage`, `done`), `stream.ts` dịch sang `AgentServerMessage` cho Cursor.

Các tính năng prompt được dựng trong codec: Anthropic prompt caching (đánh `cache_control` cho system và user cuối), OpenAI `prompt_cache_key = conversationId`, UA giả lập Claude Code / Codex CLI, custom headers. Các đường chuyển đổi message phức tạp nằm ở `transformMessages.ts`, `conversationCodec.ts`, `anthropicContract.ts`.

## Một lượt Agent từ đầu đến cuối

![Trình tự một lượt Agent giữa Cursor client, BYOK server và LLM provider](images/06-agent-turn.svg)

### Đường vào: `RunSSE` + `BidiAppend`

Agent hiện chạy theo mô hình SSE ưu tiên (`RunSSE` là server-streaming, client gửi dữ liệu lên bằng các lời gọi unary `BidiService/BidiAppend`), ngoài ra `AgentService/Run` bidi streaming cũng được cài.

- `AgentService.ts`: mở session theo `requestId`, đọc message đầu tiên; nếu client gửi `conversationAction` trước `runRequest` thì giữ lại để bơm vào `runRequest` sau. Message tiếp theo trên kênh bidi rơi vào hàng đợi của session.
- `BidiService.ts`: đọc payload `dataBinary` (Cursor ≥ 3.29) hoặc `data` hex (≤ 3.28), đưa vào `appendMessage(requestId, payload, appendSeqno)`. `session.ts` sắp xếp lại theo `appendSeqno` (Cursor gửi song song tới 32 luồng, có thể đến lệch thứ tự và gửi trùng khi retry), và ghi nhận lý do huỷ khi client bấm Stop (`cancelAction`).
- `handleRunRequest()` (`agentOrchestrator.ts`): parse run request, đọc checkpoint cũ trong SQLite (chỉ để lấy `tokenDetails` khi client không gửi; **client luôn là nguồn dữ liệu lịch sử chính**), warmup blob lịch sử vào RAM, nạp thêm rules/skills/subagents/MCPs từ blob tham chiếu (từ Cursor 3.13+), rồi rẽ sang `summarize` hoặc `handleConversationRun()`.
- `conversationRuntime.ts`: dựng lịch sử từ blob, tạo message hệ thống + preamble + message người dùng (`protocol/messageBuilder.ts`), gọi `resolveProviderRuntime(parsed.modelId)`, rồi mở vòng lặp round.

### Vòng lặp giữa LLM và tool

Mỗi round: gửi `messages` + danh sách tool (24 tool dựng trong `toolkit/definitions/*` cộng tool động/MCP nếu có) → LLM stream → `stream.ts` dịch từng event thành frame:

| Event từ LLM | Frame gửi Cursor |
|---|---|
| `thinking_delta` / `thinking_done` | `interactionUpdate.thinkingDelta` / `thinkingCompleted` |
| `text_delta` | `interactionUpdate.textDelta` |
| `tool_use_start` | `partialToolCall` (card tool hiện sớm, kèm tên file nếu nhận ra) |
| `tool_use_delta` | `tokenDelta` (streaming nội dung sửa file) |
| `tool_use_done` | `toolCallStarted` |
| `done` | `stepCompleted` + `turnEnded` |

Khi LLM gọi tool, server không tự chạy phần lớn tool mà gửi `execServerMessage` (hoặc interaction message) xuống Cursor; Cursor thực thi trên máy người dùng (đọc/sửa file, chạy shell, grep, glob, MCP, subagent…) rồi trả kết quả qua `BidiAppend`. Server nhận kết quả, đóng gói thành `tool_result` gửi lại LLM và chạy round kế tiếp. Vài loại tool đặc biệt được server xử lý riêng: đọc/ghi blob, edit preview, `WebSearch`/`WebFetch`, `CreatePlan`, `AskQuestion`, subagent và shell nền (theo dõi qua bảng `backgroundJobs` trong session).

Thứ tự tool khớp với registry: `UpdateCurrentStep`, `Shell`, `Glob`, `Grep`, `Await`, `Read`, `Delete`, `Edit`, `ApplyPatch`, `Write`, `EditNotebook`, `TodoWrite`, `ReadLints`, `WebSearch`, `WebFetch`, `GenerateImage`, `AskQuestion`, `Task`, `ListMcpResources`, `FetchMcpResource`, `SwitchMode`, `CallMcpTool`, `GetDynamicTools`, `CreatePlan`.

### Lịch sử, blob, compaction, checkpoint

- Cursor không gửi lại toàn bộ văn bản hội thoại mỗi lượt; nó gửi **blob id** trỏ tới nội dung đã lưu. Server lưu blob (SQLite `~/.ccursor/cursor.db` + cache RAM `blobStore.ts`), đọc lại khi dựng message. `UploadConversationBlobs` nhận blob từ client; `blobIdWire.ts` đảm bảo định dạng blob id 32 byte giống Cursor thật.
- Blob và checkpoint cho phép hiển thị lại lịch sử, revert/undo, context breakdown. Checkpoint có bản rolling (mỗi round) và bản committed/draft để lỗi provider không phá mốc khôi phục đã ghi.
- **Compaction**: khi số token ước tính vượt ngưỡng (`usage.ts`), server tóm tắt phần cũ (gọi LLM hoặc tóm tắt tất định nếu lỗi — `deterministicSummary.ts`), giữ lại đuôi gần nhất, tạo blob tóm tắt mới, cập nhật tokenDetails, rồi gửi checkpoint đã nén cho client. Có khóa phiên để tránh hai luồng nén chồng nhau, cơ chế đếm lỗi để ngừng sau 3 lần thất bại, và tóm tắt "speculative" từ client cũng được nhận.
- **Lỗi**: mọi lỗi được đóng gói thành `ConnectError` kèm `ErrorDetails` (`handlers/errors.ts`). Client Cursor chỉ hiện retry banner khi SSE kết thúc bằng ConnectError có details `aiserver.v1.ErrorDetails`; `is_retryable` quyết định có nút "Try again". `makeProviderError`, `makeToolError`, `makeModelNotFoundError` là ba nhà máy chính.
- **Ghi chú phiên**: log đi kèm `x-client-wid`; logger dùng `AsyncLocalStorage` để gắn ngữ cảnh cửa sổ và đẩy về đúng SSE stream của cửa sổ đó.

## Web tools, tri thức và cấu hình khác

- **WebSearch** hỗ trợ 9 nguồn: DuckDuckGo, Exa, Tavily, Brave, Jina, Firecrawl, Serper, Bocha (mặc định chỉ bật DuckDuckGo), có thể chạy song song nhiều nguồn, giới hạn số kết quả. Cấu hình trong `~/.ccursor/web-tools.json`, mỗi thay đổi được nạp lại. **WebFetch** có provider `builtin` (tải trang, chuyển markdown bằng supermarkdown), `jina`, `firecrawl`; có cache TTL 5 phút, giới hạn kích thước và cắt nội dung theo đúng kiểu Cursor.
- **Knowledge Base**: phần "User Rules" của Cursor được lưu local trong `~/.ccursor/knowledge-base.json` qua các RPC `KnowledgeBaseAdd/Update/List/Remove`.
- **Managed skills**: `~/.ccursor/managed-skills.json` cho danh sách skill Cursor gửi kèm.
- **MCP**: server không tự kết nối MCP mà nhận trạng thái tool MCP từ client qua blob/request context, rồi dựng routing table để gọi lại bằng `CallMcpTool`; tool listing lấy từ Cursor.

## UI, log và nhiều cửa sổ

- **Sidebar**: `PanelProvider` (`src/ui/panel-provider.ts`) render HTML bằng Hono JSX kèm Alpine.js bundle nội tuyến; giao diện chỉnh provider/model/thinking/web-tools gửi message qua `postMessage` với extension host; mọi lưu ghi vào `~/.ccursor/*.json` qua các store có ghi nguyên tử (`config/atomic.ts`). Khi lưu thành công, server phát `refresh` để model picker Cursor cập nhật.
- **Status bar**: hiển thị trạng thái server (✓/×) và BYOK (◉/○); bấm để gạt chế độ. Ngoài ra có command `cursor2plus.toggleByok`, `cursor2plus.setByokMode`, `cursor2plus.serverToggle`, `cursor2plus.editRoutes`, `cursor2plus.editProviders`, `cursor2plus.openSettings`, `cursor2plus.toggleFileLog`, `cursor2plus.openLogFile`.
- **Một server cho tất cả cửa sổ**: cửa sổ Cursor đầu tiên mở được port sẽ là chủ server; cửa sổ khác gặp `EADDRINUSE`, dò `/health` xác nhận đó là Cursor++ rồi chạy ở chế độ "remote" (chỉ gửi/nhận qua server của cửa sổ kia, có heartbeat). Cơ chế chờ 250ms × 20 lần xử lý trường hợp nhiều cửa sổ bật cùng lúc.
- **Log**: Output channel "Cursor++" (LogOutputChannel) + SSE theo cửa sổ; bật `cursor2plus.toggleFileLog` để ghi thêm file riêng từng cửa sổ `~/.ccursor/logs/<windowId>-<workspace>.log`. Window id lấy từ biến môi trường `VSCODE_PROCESS_TITLE` dạng `[N-M]`.
- **Kiểm tra cập nhật**: đã tắt trong bản này (không gọi registry ngoài); cập nhật bằng cách rebuild và chạy lại installer.

## Các file trong `~/.ccursor/`

| File | Nội dung | Ai ghi |
|---|---|---|
| `routes.json` | `byokMode`, `server`, `collector`, `redirect` | Installer (release lần đầu), extension khi gạt mode, watcher đọc |
| `providers.json` | `providers[]` (key, baseUrl, headers, proxyUrl, models…) | Người dùng / UI / sửa tay; installer chỉ tạo khi thiếu |
| `web-tools.json` | nguồn search, fetch, proxy | UI / sửa tay |
| `cursor.db` | SQLite: blob hội thoại, checkpoint, chat summary | Server |
| `knowledge-base.json` | User Rules | Server (RPC KnowledgeBase*) |
| `managed-skills.json` | Skill Cursor gửi lên | Server |
| `models-catalog.json` | Snapshot models.dev cho UI gợi ý model | Installer (ghi đè mỗi lần cài) |
| `logs/<windowId>-<workspace>.log` | Log riêng từng cửa sổ khi bật file logging | Extension |
| `logs/hook.jsonl` | Log RPC do collector độc lập ghi | `tools/collector.mjs` |

## Những chỗ dễ vỡ khi nâng Cursor hoặc fork

1. **Anchor trong bundle minify của Cursor** là điểm vỡ chính. Mỗi bản Cursor đổi tên biến, đổi chunk, đổi cách viết điều kiện (như 3.36.4 đổi `eZt==="http2"` thành `C8e()==="http2"`) là một patch trượt. `ccursor check` là lưới an toàn; nên chạy trước và sau khi nâng Cursor.
2. **Revision của hook renderer** (`HOOK_PAYLOAD_REV = '__byokHookRev4'`) quyết định `install` coi bản cũ là lỗi thời và yêu cầu `update`. Khi thêm hành vi mới cho hook phải tăng revision.
3. **Hai bản defaults** (`installer/src/defaults.js` và `Cursor++/src/server/data/defaults.ts`) phải khớp nhau; danh sách trắng thay đổi ở một bên mà quên bên kia sẽ gây lệch hành vi giữa lúc cài và lúc chạy.
4. **Các patch fail-closed** (`agent-turn-route-guard.js`, một phần `agent-websocket-guard.js`, `agent-host-topology.js`) sẽ ném lỗi thay vì lặng lẽ bỏ qua khi thấy fingerprint của Cursor nhưng không tìm ra đích sửa — đó là chủ ý để không tạo trạng thái nửa vời.
5. **Cỡ mẫu mã lớn**: phần Agent nằm chủ yếu ở `Cursor++/src/server/handlers/agent/` (hơn 10.000 dòng), phần LLM ở `Cursor++/src/server/handlers/llm/`, sinh protobuf ở `Cursor++/src/server/gen/`. Muốn sửa hành vi Agent nên bắt đầu từ `conversationRuntime.ts` (vòng lặp) và `stream.ts` (ánh xạ frame).

## Issue và PR đang mở (tại 2026-12-29)

- **Issue mở (10)**: #46 (Cursor 3.33.23 lỗi anchor `nal_websocket_client` khớp 2 chỗ), #44 (Cursor 3.32.4 model list không hiện), #42 (3.30.8 `BidiAppend` qua `dataBinary`), #41 (Agents Window + WSL Unknown model ID), #40 (Anthropic `xhigh` bị map thành `max`), #29 (subagent dùng sai model), #27 (takeover smart tab), #24 (token usage log), #21 (Anthropic `metadata.user_id`), #9 (hai trang hiển thị).
- **PR mở (6)**: #67 (nút Test Search cho web tools), #48 (sửa chọn model khi edit tin nhắn cũ + kéo thả file), #39 (thêm search provider Keenable), #30 (/goal qua cửa sổ remote), #26 (thống kê chi phí BYOK theo provider), #25 (chọn model subagent theo Task).

## Build và kiểm tra (chưa chạy trong lần đọc này)

Máy chưa cài dependency và repo không có sẵn `dist/` hay `vsix/`. Khi cần build:

```bash
# Extension
cd Cursor++ && pnpm install
pnpm run compile        # check-types + lint + esbuild
pnpm run test:server    # vitest (59 file test)
pnpm run vsix           # tạo .vsix

# Installer
cd ../installer && npm install
npm run build:all       # build vsix rồi bundle CLI dist/cli.cjs
node dist/cli.cjs check # dry-run kiểm tra anchor trên Cursor đang cài
```

Các đường dẫn và số liệu trong tài liệu này được đọc từ mã nguồn, không phải từ việc chạy thử Cursor.
