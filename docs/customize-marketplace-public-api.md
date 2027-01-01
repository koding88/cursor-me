# Customize: catalog plugin lấy được không cần auth, phần Installed thì cần local

> Khảo sát 31/12/2026 trên Cursor 3.36.19, host `api2.cursor.sh`. Kết quả test bằng `curl` không gửi header `Authorization`.

**Kết luận:** catalog của trang Customize (Plugins, MCPs, Skills, Subagents, Rules, Commands, Hooks) nằm trong các RPC **công khai** của `aiserver.v1.DashboardService`: `ListMarketplacePlugins`, `ListMarketplaces`, `GetPlugin` trả 200 khi không có auth. Danh sách **Installed**, thao tác cài/xoá, marketplace team và tải nội dung plugin (`DownloadPluginContent`) đều trả **401 unauthenticated**. Muốn BYOK không login vẫn dùng được Customize thì proxy/cache catalog công khai và tự lưu Installed trong local server.

## 1. Bảng kết quả test (không auth)

Tất cả gọi `POST https://api2.cursor.sh/aiserver.v1.DashboardService/<Method>` với `connect-protocol-version: 1`; body rỗng dạng protobuf trừ khi ghi khác.

| Method | HTTP | Kết quả | Kết luận |
|---|---:|---|---|
| `ListMarketplacePlugins` | **200** | `application/proto`, 2.568.002 byte; parse ra **1.098 plugin**, `hasMore: false` | **Công khai** |
| `ListMarketplaces` | **200** | 99 byte; 1 marketplace: `id=34`, `name=cursor-public`, `displayName=Cursor Plugin Marketplace` | **Công khai** |
| `GetPlugin` | **200** | Với `{"pluginId":"649"}` (JSON) trả 22.222 byte; plugin Vercel đủ metadata | **Công khai** |
| `GetEffectiveUserPlugins` | **401** | `{"code":"unauthenticated","message":"Not authenticated"}` | Cần auth |
| `ListUserPluginInstalls` | **401** | `unauthenticated` | Cần auth |
| `ListInstalledPlugins` | **401** | `unauthenticated` | Cần auth |
| `ListStorefrontPlugins` | **401** | `unauthenticated` | Cần auth |
| `ListPublisherPublicPlugins` | **401** | `unauthenticated` | Cần auth (dù tên có “Public”) |
| `ListTeamAvailableMarketplacePlugins` | **401** | `unauthenticated` | Cần auth |
| `AddMarketplace` | **401** | `unauthenticated` | Cần auth |
| `RefreshMarketplace` | **401** | `unauthenticated` | Cần auth |
| `GetInstalledPluginDetail` | **401** | `unauthenticated` | Cần auth |
| `DownloadPluginContent` | **200** (Connect error) | Flags `0x02` + JSON `{"error":{"code":"unauthenticated","message":"Not authenticated"}}` | Cần auth |

![Cổng công khai và cổng cần tài khoản](images/customize-marketplace/01-cong-khai-vs-can-auth.svg)

## 2. Catalog công khai trả những gì

`ListMarketplacePlugins` trả danh sách `Plugin` đầy đủ descriptor cho cả 7 tab Customize:

| Tab | Trường trong `Plugin` | Tổng trong 1.098 plugin |
|---|---|---:|
| Plugins | `id`, `name`, `displayName`, `description`, `publisher`, `logoUrl`, `tags`, `gitUrl`, `repositoryUrl`, `status` | 1.098 |
| MCPs | `mcpServers[]` | 1.071 |
| Skills | `skills[]` | 3.505 |
| Subagents | `subagents[]` | 98 |
| Rules | `rules[]` | 177 |
| Commands | `commands[]` | 282 |
| Hooks | `hooks[]` | 134 |

Plugin Vercel (`id=649`) làm ví dụ: 33 skills, 3 subagents, 3 hooks, 5 commands, 0 rules, 1 MCP server; `gitUrl` và `repositoryUrl` cùng là `https://github.com/vercel/vercel-plugin`.

**Gọi bằng JSON (dễ dùng từ server local):**

```bash
curl -X POST https://api2.cursor.sh/aiserver.v1.DashboardService/ListMarketplacePlugins \
  -H 'content-type: application/json' \
  -H 'connect-protocol-version: 1' \
  -d '{"search":"vercel","pageSize":3}'
```

- Trả `200`, `content-type: application/json`, 19.967 byte cho `search=vercel, pageSize=3` (1 kết quả).
- Hỗ trợ `search`, `tags` (repeated string), `pageSize`, `pageToken`, `marketplaceId`, `publisherId`, `skipTeamAdminFilter`, `supportsBackendContent`… theo `ListMarketplacePluginsRequest`.
- **Không dùng JSON cho `DownloadPluginContent`** (server-streaming): gửi envelope Connect `[flag][length][proto]`; response trả error `unauthenticated` nếu thiếu token.

**Gọi bằng protobuf:** body là message rỗng (`--data-binary ''`), `content-type: application/proto`, vẫn trả đủ 2,5 MB. Dùng schema `ListMarketplacePluginsResponseSchema` / `PluginSchema` trong `CCursor/Cursor++/src/server/gen/aiserver_v1_pb.ts` để decode.

## 3. Plugin trong ảnh Installed có nằm trong catalog công khai không?

| Plugin trong ảnh | Có trong 1.098 plugin công khai? | ID / ghi chú |
|---|---|---|
| Vercel | Có | `649`, repo `github.com/vercel/vercel-plugin` |
| Neon Postgres | Có | `669`, repo `github.com/neondatabase/agent-skills` |
| Browserbase | Có | `675`, repo `github.com/browserbase/browse-plugin` |
| Cursor Team Kit | Có | `677`, repo `github.com/cursor/plugins` |
| shadcn/ui | Có | `6948`, repo `github.com/shadcn-ui/ui` |
| Superpowers | Có | `684`, repo `github.com/obra/superpowers` |
| image-view | Không thấy | Không có trong snapshot catalog công khai hiện tại |
| swift-lsp | Không thấy | Không có trong snapshot catalog công khai hiện tại |

Hai mục không có trong catalog công khai có thể là plugin local (`userLocalPluginIds`), plugin import từ extension (`extensionPluginIds`) hoặc plugin riêng/đã gỡ khỏi catalog. Bản thân **danh sách đã cài là dữ liệu theo tài khoản**, không nằm trong catalog công khai.

## 4. Client Cursor xử lý khi chưa đăng nhập

Trong `workbench.desktop.main.js` (bản trong `downloads/Grok Build.app`), hàm lấy plugin hiệu lực có kiểm tra auth trước khi gọi RPC:

```js
async getEffectiveUserPlugins(e) {
  if (!this.cursorAuthenticationService.isAuthenticated()) {
    const { pluginChecks, pluginNotifyChecks, ...rest } = MSc(new H_i({}));
    return rest;              // KHÔNG gọi server
  }
  ...
  return dashboardClient.getEffectiveUserPlugins(...)
}
```

Hệ quả:
- Chưa đăng nhập → client không gọi `GetEffectiveUserPlugins`, Installed rỗng (trừ plugin local/extension/import).
- Có token giả BYOK → `isAuthenticated()` là `true`, client **sẽ gọi** `GetEffectiveUserPlugins`; nếu để passthrough official thì dính 401 và mất Installed. Phải stub local method này.
- Catalog (`getPluginsCatalog` / `listMarketplacePlugins` / `listMarketplaces`) luôn gọi qua `dashboardClient` bất kể auth.

## 5. Luồng local cho BYOK không login

![Luồng Customize trong local server](images/customize-marketplace/02-luong-byok-local.svg)

**Catalog — proxy/cache công khai**
1. Thêm route local (Fastify trong `CCursor/Cursor++` hoặc service cache riêng) gọi `ListMarketplacePlugins` + `ListMarketplaces` (JSON hoặc protobuf) từ `api2.cursor.sh`, không cần token.
2. Cache snapshot xuống `~/.ccursor/plugin-catalog.json` (2,5 MB) với TTL hoặc refresh tay; thêm filter `search`/`tags`/`marketplaceId` tại local nếu muốn offline.
3. Khi client gọi `ListMarketplacePlugins` / `ListMarketplaces` / `GetPlugin`, local server trả dữ liệu từ cache; không gọi Cursor. Có thể dùng JSON dễ hơn, hoặc protobuf nếu muốn giữ đúng kiểu; client Connect nhận cả hai.

**Installed — store stateful local**
1. Tạo file/DB `~/.ccursor/installed-plugins.json` (hoặc bảng SQLite) chứa từng plugin đã cài: `pluginId`, `isEnabled`, `pinnedGitRef`, `variables`, `scope` (user/team/local), `source` (marketplace/github/local), `installedAt`.
2. Thêm rule method-level trong cả `CCursor/Cursor++/src/server/data/defaults.ts` và `CCursor/installer/src/defaults.js` cho:
   - `aiserver.v1.DashboardService/GetEffectiveUserPlugins`
   - `aiserver.v1.DashboardService/ListUserPluginInstalls`
   - `aiserver.v1.DashboardService/ListInstalledPlugins`
   - `aiserver.v1.DashboardService/InstallUserPlugin`
   - `aiserver.v1.DashboardService/UpdateUserPluginInstall`
   - `aiserver.v1.DashboardService/UninstallUserPlugin`
   - `aiserver.v1.DashboardService/GetInstalledPluginDetail`
   - `aiserver.v1.DashboardService/DownloadPluginContent` (nếu tự tải nội dung qua local)
   - `aiserver.v1.DashboardService/GetInstalledPluginDetail` và các method team/store nếu UI gọi.
   Lưu ý service `PluginMarketplaceService` (12 method) không có trong gen Cursor++ hiện tại; nếu gate `mcp_control_service_client_cutover` bật mới gọi bản này, cần regen proto hoặc để gate tắt.
3. Handler `GetEffectiveUserPlugins` local:
   - Đọc store + ghép metadata từ catalog cache thành `EffectivePlugin{plugin, isEnabled, pinnedGitRef, configuredVariables…}`.
   - Trả thêm `pluginChecks: []`, `pluginNotifyChecks: []`, `marketplaces` rỗng (hoặc marketplace public nếu UI cần).
   - Nếu store rỗng thì trả đúng dạng `new H_i({})` để UI hiển thị “No plugins yet” và nút Add/Browse.
4. Handler cài đặt local cập nhật store thay vì gọi Cursor: `InstallUserPlugin` thêm record và trả `install{...}`; `UpdateUserPluginInstall` sửa `isEnabled/pinnedGitRef`; `UninstallUserPlugin` xoá; `ListUserPluginInstalls` trả danh sách. Tất cả chạy không cần token.

**Tải nội dung plugin**
- `DownloadPluginContent` qua `api2.cursor.sh` cần auth (đã test 401/unauthenticated), nên **không dùng endpoint này không token**.
- Với plugin công khai, `Plugin.gitUrl` / `repositoryUrl` trỏ repo GitHub công khai (ví dụ Vercel trả 200 không auth). Một luồng local hợp lệ: clone/download zip repo công khai theo `gitUrl` + `gitRef`/`fullRef`, đọc manifest và copy `skills/`, `mcp.json`, `rules/`, `commands/`, `hooks/`, `subagents/` vào thư mục plugin local. Kiểm tra `gitRef`/`gitPath` từ metadata.
- Plugin private/team hoặc marketplace tự thêm: không lấy được nếu không auth; muốn dùng phải có repo/GitHub công khai hoặc import từ thư mục local (UI đã có “From Local Repository” / “From GitHub Repository”).

**Kết nối với UI**
- Khi bấm Browse Marketplace, UI gọi `ListMarketplacePlugins`/`ListMarketplaces`; local server trả cache → không có request Cursor nào.
- Khi mở tab Installed, UI gọi `GetEffectiveUserPlugins` (vì token giả làm `isAuthenticated()` true); local server trả store → hiển thị đúng các plugin đã cài local, không có 401.
- Khi cài từ marketplace, UI gọi `InstallUserPlugin`; local server cập nhật store; nếu cần file, tải từ Git công khai; lần sau mở vẫn còn vì đã lưu đĩa.
- Tắt BYOK: trả lại hành vi gốc (các method trên về passthrough official); dữ liệu local vẫn giữ nguyên trong `~/.ccursor/`.

## 6. Kịch bản kiểm tra

| Mã | Kiểm | Cách làm | Đạt khi |
|---|---|---|---|
| C01 | Catalog public | `curl` `ListMarketplacePlugins` không Authorization | HTTP 200, parse được ≥1.000 plugin |
| C02 | Chi tiết public | `curl` `GetPlugin {"pluginId":"649"}` | HTTP 200, đúng tên/metadata Vercel |
| C03 | Marketplace public | `curl` `ListMarketplaces {}` | HTTP 200, có `cursor-public` id 34 |
| C04 | Endpoint cần auth | Gọi 8 method ở bảng mục 1 không token | Tất cả 401/Connect unauthenticated |
| C05 | Client chưa auth | Mở app profile sạch không token | `GetEffectiveUserPlugins` không gọi ra ngoài, Installed rỗng |
| C06 | BYOK token giả | Bật BYOK, mở Customize → Installed | Có request local `GetEffectiveUserPlugins`, không gọi Cursor, không 401 |
| C07 | Cài local | Thêm plugin từ store/local repo, mở lại app | Plugin còn trong Installed, catalog vẫn hiển thị đủ tab |
| C08 | Offline | Chặn `api2.cursor.sh`, xoá cache | Catalog báo lỗi rõ ràng hoặc dùng cache; Installed vẫn từ store |
| C09 | Tải nội dung | Cài plugin public qua gitUrl | File plugin nằm trong thư mục local, không gọi `DownloadPluginContent` |

## 7. Ghi chú kỹ thuật

- **Host & transport:** catalog public nằm trên `api2.cursor.sh` (HTTP/2). Từ Fastify local gọi bằng `fetch`/`undici` bình thường; response JSON dễ parse, response proto 2,5 MB nên cache thay vì gọi lại mỗi lần mở trang.
- **Không cần auth nhưng vẫn cần mạng** cho lần đầu lấy catalog; nếu mục tiêu offline hoàn toàn, đóng gói snapshot catalog vào installer hoặc cache sau lần đầu.
- **Không có CORS trong test** vì gọi từ server; nếu gọi trực tiếp từ browser, dùng proxy local để tránh CORS và che host.
- **Đừng nhầm `marketplace.cursorapi.com`:** đó là gallery extension VS Code, không phải plugin Customize. Catalog Customize nằm ở `DashboardService/ListMarketplacePlugins`.
- **Phiên bản:** tên method/field lấy từ `aiserver_v1_pb.ts` của Cursor++ và bundle 3.36.19; proto Cursor có drift theo bản, nên khi thêm rule method-level cần đối chiếu lại gen trước khi triển khai.
