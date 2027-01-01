# ZCode (Z.ai / Zhipu) — integration brief for Cursor++ BYOK

Research date: 2027-01-01. Evidence comes from the public repo `zai-org/ZCode` at commit `82a618d` (2026-12-07, "sync ZCode source v4.2.0"), GitHub/npm APIs, official pages at zcode.z.ai, and read-only local checks. Anything not verified is marked UNKNOWN.

## Verdict

- The product meant by "ZCode / ZCode harness" is **ZCode by Z.ai (the international brand of Zhipu AI)**. Its GitHub description is literally "Z.ai's coding agent harness. Powerful, intelligent, extensible."
  - Repo: https://github.com/zai-org/ZCode (created 2026-09-20, Apache-2.0, ~9,344 stars on 2027-01-01, last push 2026-12-07)
  - Site: https://zcode.z.ai/ (markets "Z.ai official GLM-5.4 Agent Harness"); docs https://zcode.z.ai/en/docs/welcome
- It is not Zencoder and not Zed. Zed only appears as an ACP editor client via a third-party bridge. npm `zcode` is an unrelated 2020 placeholder package; other `zcode*` npm names are community/unofficial (see below).
- **Recommended surface for Cursor++ BYOK:** one-shot `zcode --prompt "<task>" --cwd <dir> --mode yolo --output-format stream-json --resume <sessionId>` using the CLI's own agent runtime and tools. `zcode app-server --stdio` gives a persistent JSON protocol, but it is a private, fast-moving protocol (no first-party ACP/SDK).
- ZCode already supports BYOK-style custom providers with OpenAI Chat Completions / OpenAI Responses / Anthropic Messages / Google endpoints, so Cursor++ can point it at its own proxy endpoint instead of Z.ai login.

## Repo, version, license, install

- Open-sourced 2026-09-20/21 under Apache-2.0 (`LICENSE`), confirmed in repo metadata and coverage (andrew.ooo review 2026-09-23).
- Source state as of 2027-01-01: `main` HEAD `82a618d` dated 2026-12-07, root `package.json` version **4.2.0**; README "Updates" lists 2026-12-07 v4.2.0.
- GitHub Releases API latest: **v4.0.0** (published 2026-11-23), assets are desktop installers only: `ZCode-4.0.0-mac-{arm64,x64}.{dmg,zip}`, `ZCode-4.0.0-win-{arm64,x64}.exe`, `SHA256SUMS`. No CLI binary, no Linux asset in that release.
- Official changelog (https://zcode.z.ai/en/changelog) shows desktop **4.2.4 released 2026-12-30** (and 4.2.3 on 2026-12-29); install page labels v4.2.4 as latest (macOS dmg, Windows x64/ARM64, Linux x64/ARM64 AppImage/deb/rpm).
- License: Apache-2.0. `NOTICE.md` (Chinese) is disclosure/behavior text, not an extra license grant; two operationally relevant notes: (a) the shared runtime ships **no OS sandbox**, and `--prompt` defaults to `yolo`; (b) two officially listed Anthropic-compatible model endpoints are auto-forwarded to the ZCode gateway (method/body/query/headers including auth preserved) when protocol/host/port/path match, with gateway origin overridable by `ZCODE_BASE_URL` / `ZCODE_ENDPOINT_ORIGIN`.
- No official npm CLI package: `registry.npmjs.org/@zcode/cli`, `@zai/zcode`, `@z-ai/zcode`, `@zhipu/zcode` all 404 (2027-01-01). `zcode-community-cli` 0.18.0 (Apache-2.0, 2026-11-23) and `zcode-app-cli` 4.2.1-57 (MIT, unofficial, 2026-12-28) repackage/build the official CLI; `@clid/zcode` 3.16.6 (2026-10-23) is another third-party build.
- Install/build without global install (from `apps/zcode-cli/docs/usage/01-quickstart.md`, `README.en.md`):
  - Needs Node 24.14.0 and pnpm 10.33.2 (`mise.toml`); `pnpm install --frozen-lockfile` then `pnpm --filter @zcode/cli... build`, run `node apps/zcode-cli/packages/cli/dist/zcode.cjs`.
  - Single binary optional: `pnpm --filter @zcode/cli sea --target darwin-arm64` (targets darwin/linux/win arm64/x64).
  - Do not copy `zcode.cjs` alone; it depends on adjacent runtime resources. `pnpm build:zcode` builds the full TUI+Web+Agent distribution and requires `ZCODE_DIST_BASE_URL`.
  - CLI version printed by a source build comes from root `package.json` (`apps/zcode-cli/packages/cli/scripts/build.mjs` defines `__CLI_VERSION__`), so current source build reports `4.2.0`. Version numbering is murky across artifacts: the usage README warns not to judge builds by "0.16.x" version numbers, and the third-party ACP README cites "CLI 0.18.4" — UNKNOWN how official desktop bundles version the CLI; always probe `--version` and feature flags on the exact binary.

## Local machine state (read-only checks, 2027-01-01)

- `which zcode`, `which z-code`, `which zcode-cli`, `which zed`: all not found.
- `/Applications/ZCode.app` and `~/Applications/ZCode.app`: absent. `~/.zcode`: absent. `npm ls -g` filtered for zcode/zcode-acp/clid: none.
- No local ZCode config/credentials exist yet, so integration can choose an isolated data dir from day one.

## Headless / non-interactive CLI

Source: `apps/zcode-cli/docs/usage/02-cli-reference.md`, `13-automation.md`, `packages/cli/src/prompt-command.ts`, `arguments.ts`, `run.ts`.

- Entry: `zcode --prompt "<text>" --cwd /abs/project --mode yolo --output-format stream-json --no-color`. `-p/--prompt` requires non-empty text; bare positional args are not a prompt. No args = full-screen TUI.
- Important flags (parser `parseGlobalArgs`, strict):
  - `--cwd <path>`, `--mode plan|build|edit|yolo|guarded` (`--prompt` default is **yolo**; `auto` is not a CLI value), `--attach <path>` (repeatable), `--resume <sessionId>`, `--continue`/`-c`, `--target <objective>` (+ `--target-replace`; mutually exclusive with `--prompt`).
  - `--disallowed-tools <names>` / `--disallowedTools`, `--json`, `--output-format text|json|stream-json` (overrides `--json`), `--workflow-mode disabled|onDemand|alwaysOn` (default disabled), `--total-tokens-reminder on|off`, `--agent-always-background on|off`, `--memory-bench` (prompt only), `--browser-use=headless`, `--browser-executable`, `--browser-state`, `--no-browser-state`, `--locale`, `--no-color`, `--verbose`, `--version`/`-v`, `--force-mcs` (Anthropic diagnostic).
  - Not supported (and rejected by strict parser): `--print`, `--model`, `--settings`, `--max-turns`, `--allowed-tools`, `--permission-mode`. No token or turn budget flag; the launcher must enforce timeouts.
- `--json` output (final object, fields may vary by build): `sessionId`, `traceId`, `turnId?`, `response`, `turnResponses?` (when >1 turn), `usage?`, `eventCount`, `projection {status, turnCount, totalTokenCount, contextUsed, contextWindow}`, optionally `workspaceHookTrust`.
- `--output-format stream-json`: **NDJSON**, one JSON object per line on stdout; diagnostics on stderr. Each event line is mapped by `zcode-protocol/session-mapper.ts` (`mapSessionEventType`) with `eventId`, `type` and payload fields; observed event types include `session.created`, `session.resumed`, `session.titleUpdated`, `session.closed`, `turn.started`, `turn.steerQueued`, `turn.steerDrained`, `turn.completed`, `turn.failed`, `message.upserted`, `model.streaming`, `tool.updated`, `permission.requested`, `permission.resolved`, `checkpoint.created`, `rewind.triggered`, `streamRecovery.updated`, `session.updated` (catch-all). Workflow progress emits `workflow.run.progress`. The stream ends with a terminal line `{type:"result", sessionId, traceId, turnId?, response, turnResponses?, usage?, eventCount, projection{...}}`; no event lines are written after it.
  - Docs say unknown event types must be preserved and success must not be inferred from event count. `--prompt "/help"`-style local commands can return plain text even with json output.
- Exit/termination: common argument/runtime errors exit 1; success 0. Interrupted runs (signal) write **no result line** (stdout empty on interrupt in normal prompt; stderr has error) and exit with signal status. Permission denials are returned to the model as tool errors and may still end with exit 0 — verify tool results/artifacts, not exit code.
- `--prompt`/`--target` always wait for background work (Agent subagents, background Bash, workflows) and notification turns to finish, with **no timeout**; a model-launched dev server in background keeps the process alive until the launcher kills the process tree.
- Permission behavior in headless: no approval client. `yolo` skips normal prompts; `build`/`guarded`/plan interactions fail with errors like `ZCode requested permissions to use <Tool>, but you haven't granted it yet.` or `No permission client configured`. `plan` is not an OS read-only sandbox. `yolo` does not override `alwaysAsk`, workspace hook trust, or hook denials.

## Agent loop and tools

- The CLI is a full agent runtime, not a thin client: TypeScript packages under `apps/zcode-cli/packages/core/src/` include `agent`, `compact`, `context`, `hooks`, `mcp`, `memory`, `permission`, `subagent`, `workflow`, `tool`, `repl`, `skills`, `telemetry`, `runtime`, `session-context`.
- Built-in tool families (from `docs/design/v2/tool/` and core source): `Read`, `Write`, `Edit`, `ApplyPatch`, `Bash` (foreground/background + timeout policy), `Glob`, `Grep`, `WebFetch`, `WebSearch`, `Todo`, `AskUserQuestion`, `Agent`/`Task` subagents, `Skill`, `Workflow`, plan-mode tools (`EnterPlanMode`/`ExitPlanMode`). Embedded search can hide Glob/Grep when Bash is available.
- Extensions: MCP client (`mcp.servers`, stdio/http/sse, OAuth), Skills, slash commands, Hooks (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Stop`; project hooks require workspace trust), Plugins, project memory, `AGENTS.md` from `~/.zcode/AGENTS.md` and workspace.
- Tool visibility filtering for automation: `--disallowed-tools "AskUserQuestion EnterPlanMode ExitPlanMode"` (removes whole tools, not regex rules) or config `features.*` disable switches (`mcp`, `subagent`, `memory`, `skill`, `plugins`, `hooks`). Docs recommend recording the exact tool surface from actual provider requests rather than assuming a count.

## Sessions and resume

- Each prompt creates a session unless `--resume <sessionId>` (explicit) or `-c/--continue` (most recent in effective cwd; mutually exclusive with `--resume`). The `sessionId` is returned in JSON and in the `type:"result"` line.
- Resume requires the same data directory and effective working directory; it restores conversation history, not workspace files, external services, or plugin state. `traceId`/`turnId` are per-run.
- Session store: SQLite at `~/.zcode/cli/db/db.sqlite` by default; overridable via config or env (`ZCODE_SESSION_DB_PATH` / `ZCODE_STORAGE_DIR`). Schema is an implementation detail; don't edit it.
- `--target "<objective>"` is the headless goal mode (equivalent to `/goal`), not a normal prompt; replace needs `--target-replace`.

## Model provider / custom endpoint config

Source: `docs/usage/03-config.md`, `docs/design/v2/model/README.md`, `packages/shared/src/zcode-protocol/index.ts`.

- Two config classes (current source):
  - Personal provider + default model selection: `~/.zcode/v2/provider_config.json` (or `ZCODE_PERSONAL_PROVIDER_CONFIG_FILE`).
  - Runtime/permissions/MCP/hooks/plugins: `~/.zcode/cli/config.json`; project overrides in `<project>/zcode.json` or `<project>/.zcode/config.json`.
- `provider_config.json` shape (schemaVersion 1): `config.providerConfigRules.providerRules[]` with `providerId`, `providerName`, `config.group: "standard-personal"`, `config.access {type:"api-key", apiKey:"..."}`, `config.api {type, baseUrl}`, `config.personalModelIds[]`; `config.defaultModelSelection {providerId, modelId, options?}`.
  - Supported `api.type` values: `openai-chat-completions`, `openai-responses`, `anthropic-messages`, `google-interactions`, `google-generative-ai`. Endpoint must support the chosen protocol and tool calling. No `${ENV}` expansion in `apiKey`; key is plaintext in the file (restrict permissions / inject into isolated dir).
  - Model rules live in `modelConfigRules.providerModelRules` / `manualProviderModelRules` (don't put the same provider/model in both). Reasoning/option compatibility is enforced.
- **Headless gotcha (repo doc `docs/cli-plugins-command-parity.md`, smoke 2026-09-14):** headless default model reads only `config.defaultModelSelection` in `~/.zcode/v2/provider_config.json`, and it must include `options.reasoningLevel`; otherwise it silently falls back to the first provider's first model.
- Env-based model target (design doc `docs/design/v2/model/README.md`): `ZCODE_MODEL` (bare id or `provider/model`) + `ZCODE_BASE_URL` + `ZCODE_API_KEY` fallback key. `ZCODE_MODEL` always creates an **Anthropic-adapter** env target (intended for Anthropic-compatible gateways); `ZCODE_BASE_URL` only applies when `ZCODE_MODEL` is set and is also a product service endpoint variable. The usage guide (verified 2026-10-14) warns that legacy `ZCODE_MODEL`/`ZCODE_API_KEY` env vars are not a general override for the new provider-file format and `ZCODE_BASE_URL` must not be used as a generic model API URL. Treat env model config as legacy/limited; prefer provider_config.json.
- Auth for official plans: `zcode login [zai|bigmodel] [--no-browser]`, browser OAuth callback; credentials stored via credential store (default `~/.zcode/v2/credentials.json`), personal config at `~/.zcode/v2/provider_config.json`. Headless login without same-machine browser is only partially supported (`--no-browser` prints URL; callback may still require local machine).
- CLI loads `.env` from the effective cwd upward; existing process env wins. Don't leave stray `.env` files in workspace parents.

## Config isolation

- Full isolation per docs (`01-quickstart.md`, `13-automation.md`): spawn with `HOME`, `USERPROFILE`, `ZCODE_DATA_BASE_DIR` all set to a per-run temp dir (and a fresh cwd). Also available: `ZCODE_STORAGE_DIR` (default `~/.zcode` storage root), `ZCODE_SESSION_DB_PATH`, `ZCODE_PERSONAL_PROVIDER_CONFIG_FILE`, `ZCODE_LOG_DIR`, `ZCODE_LOG_CONSOLE=1`, `ZCODE_MAX_TOOL_CONCURRENCY`, `ZCODE_HTTP_PROXY`, `ZCODE_NO_PROXY`, `ZCODE_AGENT_CA_CERT`, `ZCODE_PERSONAL_PROVIDER_CONFIG_FILE`. `ZCODE_HOME` is referenced by telemetry and by the third-party ACP bridge; docs' canonical isolation trio is HOME/USERPROFILE/ZCODE_DATA_BASE_DIR.
- `ZCODE_STORAGE_DIR` alone is insufficient (does not isolate personal config, credentials, plugins, memory, user AGENTS.md). Do not inherit caller env blindly (allowlist PATH/TEMP etc.); do not rely on `--resume` alone for isolation across concurrent runs.
- The runtime is not an OS sandbox; for BYOK host integration wrap the process in your own sandbox/container if needed.

## ACP / SDK / JSON-RPC paths

- First-party protocol server: `zcode app-server --stdio` (alias `agent-server --stdio`). stdout is strictly ZCode Protocol NDJSON frames (requests `{id, method, params?, trace?}`, notifications `{method, params?}`, responses `{id, result}`, errors `{id, error{code,message,data?}}`); logs go to stderr. v1 is stdio only (WebSocket noted as future).
  - Methods are session-first: `session/create`, `session/resume`, `session/list`, `session/read`, `session/messages`, `session/events`, `session/subscribe`, `session/send` (deprecated), `session/setModel`, `session/setMode`, `session/setThoughtLevel`, `session/close`, workspace/provider/plugin methods, and v4 methods under `v4/...` (e.g. `v4/command`, `v4/conversation/subscribe`, `v4/controller/subscribe`). Server-to-client requests handle permissions/user input (`interaction/requestPermission`, `interaction/requestUserInput`) and `zcode.dev/*` extensions.
  - Schema lives in `packages/shared/src/zcode-protocol/index.ts` (+ `zcode-protocol-v4/transport.ts`); design doc `apps/zcode-cli/docs/design/v2/zcode-protocol-agent-server.md`. It is actively changing (v4 migration underway, many methods marked deprecated); pin the exact commit and do not treat it as stable without versioning.
- First-party ACP/SDK: none found. The repo has no `agent-client-protocol` usage/docs and no SDK package as of `82a618d`; old "ACP-era ZCode sessions" are only referenced by a legacy-restore plugin. Whether ACP is officially planned is UNKNOWN.
- Third-party ACP bridge: `zcode-acp-server` (npm 0.120.6, 2026-12-30, Apache-2.0, repo https://github.com/william0wang/zcode-acp, 129 stars, Node >=24). It launches `zcode app-server --stdio`, translates events into ACP `session/update`, bridges permission (`elicitation/create` preferred, else `session/request_permission`), supports resume/fork, and exposes `zcode-acp` CLI. It auto-discovers the CLI from the desktop app bundle, PATH, or `ZCODE_BIN`, and expects credentials under `~/.zcode`. Not first-party; protocol drift risk; not installed here.

## Integration notes for Cursor++ BYOK

1. Acquire the harness without global install: pin `zai-org/ZCode` commit `82a618d` (or newer synced release) and build `@zcode/cli` in an isolated workspace/temp dir; alternatively use the CLI bundled inside an installed ZCode desktop app, but verify its `--version` and `--help`/accepted flags first because source and desktop versions differ.
2. Run one-shot turns: `--prompt`, `--cwd`, `--mode yolo` (explicit), `--output-format stream-json`, `--no-color`, `--disallowed-tools "AskUserQuestion EnterPlanMode ExitPlanMode"`; keep `sessionId` and pass `--resume` on follow-ups. Parse each NDJSON line, ignore/preserve unknown types, stop at `type:"result"`, and treat process exit + result line + artifacts as separate evidence.
3. Provider: write an isolated `provider_config.json` pointing `api.baseUrl` at Cursor++'s BYOK proxy with the matching `api.type` (OpenAI Chat Completions / OpenAI Responses / Anthropic Messages / Google) and a supported model id; set `defaultModelSelection.options.reasoningLevel` to a level the model rules support to avoid silent fallback.
4. Isolate with fresh HOME/USERPROFILE/ZCODE_DATA_BASE_DIR (+ ZCODE_STORAGE_DIR / ZCODE_SESSION_DB_PATH / ZCODE_PERSONAL_PROVIDER_CONFIG_FILE per run); strip inherited env, never put `.env` in workspace parents, and enforce launcher timeout/process-tree kill because headless waits forever on background jobs.
5. If a persistent bidirectional agent is needed, prefer wrapping `zcode app-server --stdio` or reusing the third-party ACP bridge behind an adapter, with a pinned CLI version. Expect schema churn in `v4/*` methods; budget for version probes.

## UNKNOWN / unverified

- CLI source newer than v4.2.0: not published on GitHub as of 2027-01-01 (main HEAD 2026-12-07 v4.2.0; desktop docs show 4.2.4 on 2026-12-30). Whether 4.2.4 CLI differs materially from source is UNKNOWN.
- Official GitHub Releases lag at v4.0.0 with desktop-only assets; Linux desktop packages and 4.2.3/4.2.4 exist only per zcode.z.ai docs/changelog (not verified by download).
- Windows/Linux CLI behavior, SEA targets, and real-provider (non-mocked) tool flows are unverified in the repo's own validation notes (checked on macOS arm64 with mocked Chat Completions service, 2026-10-14); `model-io` trajectory converter failed validation there.
- Stability of `stream-json` event field names and `app-server` v4 protocol across builds is explicitly not guaranteed by docs ("fields may vary by build"); verify against the exact pinned binary.
- Whether Z.ai plans an official ACP server or SDK is UNKNOWN.
- Headless `zcode login` end-to-end without a same-machine browser is UNKNOWN; docs only state the callback may require the same machine. API-key provider config avoids this path.
