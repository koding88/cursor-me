# OpenAI Codex CLI — integration brief for Cursor++ BYOK

Research date: 2027-01-01. Claims from repo source/docs (`openai/codex@main`), npm/GitHub API, or local commands as noted.

## Verdict

- Repo: https://github.com/openai/codex (Apache-2.0, default branch `main`, pushed 2026-12-28, 140,909 stars). CLI name `codex`. Latest release `rust-v0.180.0` (2026-12-23); npm `latest` = `0.180.0`, newest alpha `0.181.0-alpha.34` (2026-12-28).
- **Use `codex app-server` (stdio JSON-RPC) or the official SDK** for a real harness wrapper: persistent process, multiple threads, streaming text/tool deltas, client-answered approvals, interrupt/steer, resume by thread id. `codex exec --json` is the simpler one-shot NDJSON mode but has **no token deltas and no approvals**.
- **Wire trap:** Codex now speaks **OpenAI Responses API only**. `wire_api = "chat"` is a hard config error. Cursor++ BYOK proxy must expose `POST {base_url}/responses` with Responses SSE events, not Chat Completions.
- Caveat: OpenAI's own CLI reference calls app-server "primarily for development and debugging and may change without notice"; experimental methods are gated behind `initialize.capabilities.experimentalApi`. Pin a version and generate schemas from that exact binary.
- `codex mcp-server` was removed. `--full-auto` was removed. `approval_policy = "untrusted"` was removed.

## Local machine state (read-only checks, 2027-01-01)

- `which codex` → not found; `codex --version` → command not found. `ls ~/.codex` → No such file or directory. No local install, no user config to isolate from yet.
- Node `v24.21.0`, npm `11.19.0` (meets npm package `node >=16` and SDK Node 18+).
- `npm view @openai/codex version license` → `0.180.0`, `Apache-2.0`; package is a 13.7 KB launcher with platform optionalDependencies (`@openai/codex-darwin-arm64` etc.) that pull the native binary.
- `npm view @openai/codex-sdk version license` → `0.180.0`, `Apache-2.0`. PyPI `openai-codex` → `0.180.0`, Python `>=3.10`.
- Brew cask API `codex` → `0.180.0` (`brew install --cask codex`). No source tap formula (`/api/formula/codex.json` = 404).
- Install methods (https://developers.openai.com/codex/cli.md): `curl -fsSL https://chatgpt.com/codex/install.sh | sh`, `npm install -g @openai/codex`, `brew install --cask codex`; Windows `irm https://chatgpt.com/codex/install.ps1 | iex`. GitHub releases also ship raw binaries including `codex-app-server-*`.

## Surface 1 — `codex exec --json` (one-shot headless)

- Invocation: `codex exec [OPTIONS] [PROMPT]`; prompt from arg, stdin (`-`), or prompt arg + piped stdin appended as `<stdin>` block. Normal mode: progress on stderr, final message on stdout. `--json` (alias `--experimental-json`, global) switches stdout to JSONL.
- Events (`codex-rs/exec/src/exec_events.rs`, top-level `type`): `thread.started {thread_id}`, `turn.started`, `item.started {item}`, `item.updated {item}`, `item.completed {item}`, `turn.completed {usage{input_tokens,cached_input_tokens,cache_write_input_tokens,output_tokens,reasoning_output_tokens}}`, `turn.failed {error{message}}`, `error {message}`.
- Item types (`item.type`, snake_case): `agent_message {text, phase?}`, `reasoning {text}`, `command_execution {command, aggregated_output, exit_code, status}`, `file_change {changes[], status}`, `mcp_tool_call`, `tool_call {tool}`, `function_call_output {name}`, `web_search`, `todo_list`, `collab_tool_call`, `sub_agent_activity`, `error`, `hook_prompt`.
- **Streaming limits (source `event_processor_with_jsonl_output.rs`):** `agent_message` and `reasoning` never emit `item.started`; text is emitted once at `item.completed`. `item.updated` is used only for MCP tool progress (and tool-start pairs). No token deltas. Use app-server if you need token streaming.
- Options: `--output-schema <json schema file>`, `-o/--output-last-message <file>`, `--ephemeral` (no rollout files on disk), `--skip-git-repo-check`, `-C/--cd <dir>`, `--add-dir <dir>`, `--sandbox read-only|workspace-write|danger-full-access`, `--dangerously-bypass-approvals-and-sandbox` (alias `--yolo`), `--approve-for-me`, `--ignore-user-config`, `--ignore-rules`, `--trust`, `--color never` (useful for parsing stderr warnings).
- **Approvals: not supported in exec.** The in-process client rejects `item/commandExecution/requestApproval`, file-change approval, `tool/requestUserInput`, dynamic tool calls, MCP elicitation (auto-cancel) (`exec/src/lib.rs` `handle_server_request`). So commands that need escalation fail/decline. For unattended write/run set `-c approval_policy=never` plus `--sandbox workspace-write`, or `--dangerously-bypass-approvals-and-sandbox`.
- Exit status: 0 when turn completes; exits 1 on `error_seen` (failed turn / error notification / interrupt in goal runs) or truncated output, and on startup/config errors (`process::exit(1)` paths in `exec/src/lib.rs`). Non-git cwd exits 1 unless `--skip-git-repo-check` or bypass flag.
- Cancel: SIGINT/SIGTERM sends `turn/interrupt` to the turn and marks output interrupted; exit non-zero. No separate cancel RPC via CLI.
- Resume: `codex exec resume [SESSION_ID|--last] [--all] [PROMPT]` (UUID or thread name; `--last` scoped to cwd unless `--all`). Reuses saved cwd, workspace roots, sandbox permissions; pass `-C` or `--sandbox` before `resume` to override, `--add-dir` before `resume` to add roots. `--json` is global and works with resume. `codex exec fork <SESSION_ID> [PROMPT]` copies session.
- `thread_id` from `thread.started` is the session id used for `resume`. Sessions persist under `CODEX_HOME` (default `~/.codex`); `--ephemeral` disables persistence.

## Surface 2 — `codex app-server` (recommended for Cursor++)

- Start: `codex app-server` = `--listen stdio://` (JSONL over stdin/stdout; `--stdio` alias). Also `--listen ws://IP:PORT` (experimental/unsupported; optional `--ws-auth capability-token --ws-token-file ...`), `--listen unix://[PATH]`, `--listen off`. Global `-c key=value` config overrides and startup flags `--model-provider`, `--model-catalog-file`, `--auth-credentials-store`, `--log-dir`, `--strict-config`.
- Protocol: bidirectional JSON-RPC 2.0 with `"jsonrpc":"2.0"` omitted on the wire; requests `{method, id, params}`, responses `{id, result|error}`, notifications `{method, params}`. Docs: https://developers.openai.com/codex/app-server.md
- Handshake: send `initialize {clientInfo:{name,title,version}, capabilities?:{experimentalApi, optOutNotificationMethods[], requestAttestation, ...}}`, then notification `initialized {}`. Requests before initialize fail; duplicate initialize fails.
- Lifecycle: `thread/start` → `turn/start` → notifications → `turn/completed`. Resume: `thread/resume {threadId}`; branch: `thread/fork {threadId, lastTurnId?, ephemeral?}`; list/read: `thread/list`, `thread/read`, `thread/turns/list`, `thread/items/list`. Multi-thread in one process; `thread/unsubscribe` unloads.
- `thread/start` params (protocol `v2/thread.rs`): `model`, `modelProvider`, `cwd`, `approvalPolicy`, `approvalsReviewer`, `sandbox` (`read-only|workspace-write|danger-full-access`), `permissions` (experimental profile id), `config` (map of config overrides), `baseInstructions`, `developerInstructions`, `ephemeral`, `serviceName`, `dynamicTools` (experimental). Returns `thread {id, sessionId, modelProvider, ...}`; note `sessionId` is the live session-tree root and may differ from `thread.id` for forks.
- `turn/start` params: `threadId`, `input [{type:"text", text}|{type:"image",url}|{type:"localImage",path}|{type:"skill",...}]`, optional `cwd`, `approvalPolicy`, `sandboxPolicy` (`readOnly|workspaceWrite{writableRoots,networkAccess,readOnlyAccess}|dangerFullAccess|externalSandbox`), `model`, `effort`, `summary`, `outputSchema`, `serviceTier`, `toolOutput` (for host-run tools via `turn/start.toolOutput`). Per-turn overrides become defaults for later turns on that thread.
- Cancellation/steering: `turn/interrupt {threadId, turnId}` → turn ends `status:"interrupted"`; `turn/steer {threadId, input, expectedTurnId}` appends to in-flight turn; `turn/start` while active queues. `thread/inject_items` appends raw Responses API items to history.
- Server notifications (subscribe after thread start/resume): `thread/started`, `thread/status/changed`, `turn/started`, `turn/completed {turn:{id,status:completed|interrupted|failed,error?,items,usage?}}`, `turn/diff/updated`, `turn/plan/updated`, `item/started`, `item/completed`, `item/agentMessage/delta` (append text), `item/plan/delta`, `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta`, `item/commandExecution/outputDelta`, `item/mcpToolCall/progress`, `thread/tokenUsage/updated`, `error {message, willRetry, codexErrorInfo, additionalDetails}`, `configWarning`, `warning`, `serverRequest/resolved`. Treat `item/completed` as authoritative.
- Item types (`ThreadItem`): `userMessage`, `agentMessage {id,text,phase?}`, `reasoning {summary,content}`, `commandExecution {command,cwd,status,commandActions,aggregatedOutput?,exitCode?,durationMs?}`, `fileChange {changes[{path,kind,diff}],status}`, `mcpToolCall`, `dynamicToolCall`, `collabToolCall`, `webSearch`, `imageView`, `plan`, `contextCompaction`, `functionCallOutput`, `enteredReviewMode`/`exitedReviewMode`.
- Server-initiated requests the client must answer:
  - `item/commandExecution/requestApproval {threadId, turnId, itemId, command?, cwd?, reason?, availableDecisions?, ...}` → `accept | acceptForSession | decline | cancel | {acceptWithExecpolicyAmendment:{execpolicy_amendment:[...]}}`.
  - `item/fileChange/requestApproval {threadId, turnId, itemId, reason?, grantRoot?}` → `accept | acceptForSession | decline | cancel`.
  - `item/permissions/requestApproval` (built-in `request_permissions` tool) → grant subset, optional `scope:"session"`.
  - `tool/requestUserInput`, `mcpServer/elicitation/request`, `item/tool/call` (dynamicTools, experimental), `attestation/generate` (if requested).
- Capabilities beyond turns: `model/list`, `config/read`, `config/value/write`, `command/exec` (sandboxed command without thread), `review/start`, `thread/compact/start`, `skills/list`, `mcpServerStatus/list`, `permissionProfile/list`. Do not call under-development `plugin/*` from production clients.
- Version pinning: `codex app-server generate-ts --out ./schemas` and `generate-json-schema --out ./schemas` emit bindings for the exact installed CLI; add `--experimental` for gated fields.
- Docs caveats: app-server docs say "Launch the Codex app server locally. This is primarily for development and debugging and may change without notice." Experimental fields rejected unless `capabilities.experimentalApi = true`. Resuming a thread under a different configured model provider fails with `-32600` `data.type:"modelProviderMismatch"` (fork instead or keep provider id stable).

## Surface 3 — official SDKs (wrap app-server for you)

- TypeScript `@openai/codex-sdk` 0.180.0 (Node 18+): starts `codex app-server` over stdio, exchanges JSON-RPC; usually closes the process after each turn and resumes the saved thread by id next call. `new Codex({codexPathOverride?, launcher?, baseUrl?, apiKey?, config?, configOverrides?, env?, toolConcurrency?, requiredPreToolUseHook?})`. `env` **replaces** inherited process env. `baseUrl` is passed as `-c openai_base_url=...`. `config` is flattened to `--config key=value` TOML overrides. `startThread({model, sandboxMode, workingDirectory, skipGitRepoCheck, modelReasoningEffort, networkAccessEnabled, webSearchMode, approvalPolicy, additionalDirectories, developerInstructions, baseInstructions})`; `thread.run()/runStreamed()`, `resumeThread(id)`; `AbortSignal` cancels a turn. Can keep server open across turns (`close()`), and register host-executed function tools (`tools`, experimental).
- Python `openai-codex` 0.180.0 (PyPI, Python >=3.10): installs matching Codex runtime; `Codex()`, `thread_start(sandbox=..., approval_mode=...)`, `thread.run()`, resume APIs, Pydantic structured output, Python function tools.
- App-server is the same protocol used by OpenAI's VS Code extension, desktop app, JetBrains/Xcode integrations per OpenAI's App Server post (https://openai.com/index/unlocking-the-codex-harness/).

## Model provider / BYOK endpoint

Minimal isolated config (`$CODEX_HOME/config.toml`):

```toml
model = "my-model-id"                 # arbitrary string
model_provider = "cursorpp"
model_context_window = 200000         # optional override for unknown slugs
# model_catalog_json = "/abs/path/models.json"   # optional per-model metadata

[model_providers.cursorpp]
name = "Cursor++ BYOK"
base_url = "http://127.0.0.1:PORT/v1"  # Codex POSTs {base_url}/responses
env_key = "CURSORPP_CODEX_KEY"        # env var holding bearer token
wire_api = "responses"                # only legal value
# env_key_instructions = "..." ; http_headers = {..} ; env_http_headers = {..}
# query_params = {..} ; request_max_retries = 4 ; stream_max_retries = 5
# stream_idle_timeout_ms = 300000 ; supports_websockets = false (default)
```

- `wire_api`: `"responses"` only (`codex-rs/model-provider-info/src/lib.rs`: enum `WireApi { Responses }`; `"chat"` returns error: "`wire_api = "chat"` is no longer supported. How to fix: set `wire_api = "responses"` ... https://github.com/openai/codex/discussions/7782"). Docs config reference confirms only supported value is `responses`, default when omitted.
- Endpoint: Codex hits `{base_url}/responses` (`api.path = "/responses"` in `core/src/client.rs`); examples in docs use `base_url = "http://proxy.example.com"` or `https://.../v1`. Auth: `env_key` env var → bearer token; `requires_openai_auth` default false; alternate `[model_providers.<id>.auth]` command-backed token; `experimental_bearer_token` (discouraged). Built-in provider IDs reserved: `openai`, `ollama`, `lmstudio`, `amazon-bedrock`, `amazon-bedrock-runtime`, `gcp`.
- `openai_base_url` only rewrites the built-in `openai` provider (which uses OpenAI/ChatGPT auth, `requires_openai_auth=true`). For BYOK use a custom provider + `env_key`; no ChatGPT login needed (docs: "a provider that needs no authentication"; not run locally — see UNKNOWN).
- Request shape observed in source (`core/src/client.rs` build request): Responses API body with `model`, `input`, `tools`, `tool_choice:"auto"`, `parallel_tool_calls`, `reasoning`, `store:false`, `stream:true`, `include`, `prompt_cache_key`, `text`, `service_tier`, `client_metadata`; HTTP SSE (or WebSocket only if provider opts in with `supports_websockets`).
- SSE events Codex parses (`codex-api/src/sse/responses.rs`): `response.created`, `response.output_item.added`, `response.output_item.done`, `response.output_text.delta`, `response.function_call_arguments.delta/done`, `response.custom_tool_call_input.delta/done`, `response.reasoning_summary_text.delta/done`, `response.reasoning_summary_part.added/done`, `response.reasoning_text.delta`, `response.output_text.done`, `response.completed`, `response.incomplete`, `response.failed`; `data: [DONE]`. Stream ending before `response.completed` is treated as error. Proxy must therefore translate Chat Completions ↔ Responses, including function/custom tool calls and reasoning summary events.
- Arbitrary model id: yes. `model` is a free string; unknown slug logs warning "Unknown model {slug} is used. This will use fallback model metadata." and builds synthetic metadata (`models-manager/src/model_info.rs`): `context_window`/`max_context_window` 272,000, 95% effective, `UnifiedExec`, no reasoning levels listed. `model_context_window` overrides it; explicit catalog via `model_catalog_json` or provider `model_catalog_url`; `model/list` is for pickers, not required for a turn.
- Reasoning/verbosity: `model_reasoning_effort`/`--effort`, `model_reasoning_summary`, `model_verbosity` (Responses only), `model_auto_compact_token_limit`.

## Permissions, sandbox, isolation

- Approval/sandbox config keys: `approval_policy = "on-request" | "never" | { granular = { sandbox_approval, rules, mcp_elicitations, request_permissions, skill_approval } }` (default for trusted project is `on-request`; `untrusted` retired; `on-failure` deprecated alias). `approvals_reviewer = "user" | "auto_review"`. `sandbox_mode = "read-only" | "workspace-write" | "danger-full-access"`. `sandbox_workspace_write.writable_roots = []`, `.network_access = false` (default off), `.exclude_tmpdir_env_var`, `.exclude_slash_tmp`. `sandbox_mode = "read-only"` default in `codex exec` docs; workspace-write protects `.git`, `.codex`, `.agents`, `.aws` as read-only. Default workspace-write network is off; enable per call with `-c sandbox_workspace_write.network_access=true`.
- CLI permission flags (shared/exec): `-s/--sandbox`, `--add-dir`, `-C/--cd`, `--approve-for-me` (alias `--not-so-yolo`: sets `approvals_reviewer="auto_review"`, `approval_policy="on-request"`, `sandbox_mode="workspace-write"`, conflicts with `--sandbox`/bypass), `--dangerously-bypass-approvals-and-sandbox` (alias `--yolo`: bypass flag sets `approval_policy=Never` and skips git-repo check; sandbox becomes danger-full-access). `--ask-for-approval` exists only on the interactive TUI CLI in this revision; for exec use `-c approval_policy=never`. `exec` cannot answer approval requests; `app-server` can (client answers JSON-RPC approval requests, so Cursor++ can implement its own gate or auto-accept).
- OS sandbox backends: macOS Seatbelt, Linux bwrap/landlock, Windows via WSL2 (docs install.md); Linux may download a `bwrap` helper on first sandboxed run (UNKNOWN whether first-run needs network; verify in your environment).
- `CODEX_HOME` (default `~/.codex`) holds `config.toml`, `auth.json`, session rollouts, `history.jsonl`, logs, possibly `.env` and shell snapshots. For Cursor++ set a per-run/per-workspace `CODEX_HOME` (mode 0700, absolute path) and write only the provider config there — isolates sessions, credentials, logs.
- `--ignore-user-config`: do not load `$CODEX_HOME/config.toml` (auth still uses `CODEX_HOME`). `--ignore-rules`: skip user/project execpolicy `.rules`. `--ephemeral`: do not persist session files. `--trust`: persist project trust (also enables project `.codex/config.toml` + project MCP servers, which run outside sandbox); cannot combine `--trust` with `--ignore-user-config` or `--worktree`.
- Project `.codex/config.toml` is loaded only for trusted projects and walks root→cwd (closest wins); it cannot set `model_providers`, `model_provider`, `openai_base_url`, `notify`, `profile`, `otel` (startup warning, ignored). Precedence (basic config doc): project layers → profile (`$CODEX_HOME/<name>.config.toml`, `--profile/-p`) → user `$CODEX_HOME/config.toml` → cloud defaults → `/etc/codex/config.toml`.
- App-server isolation: launch with `CODEX_HOME=<isolated dir>` and optional global `-c` overrides; `--model-provider <id>` and `--model-catalog-file <path>` set server defaults; `thread/start` / `thread/resume` accept `config` map (same config-override loader as `-c` per `thread_processor.rs`) and per-thread `cwd`, `approvalPolicy`, `sandbox`. `thread/start.disableImplicitProjectTrust` (experimental) rejects implicit project trust.
- SDK isolation: `env` replaces the child environment (pass `CODEX_HOME`, `PATH`, provider key only); SDK README recommends a dedicated `CODEX_HOME` per job/security boundary and notes shell commands can read keys in CLI env and shell snapshots under `CODEX_HOME`.

## Known integrations / examples

- OpenAI blog: "Unlocking the Codex harness: how we built the App Server" — https://openai.com/index/unlocking-the-codex-harness/ (fetched 200 on 2027-01-01; title verified). Explains app-server JSON-RPC as the harness boundary used by VS Code, desktop app, JetBrains, Xcode.
- ACP: `agentclientprotocol/codex-acp` (npm `@agentclientprotocol/codex-acp` `2.18.0`, Apache-2.0, repo pushed 2026-12-31, 665 stars) — ACP server built on the new Codex App Server. Older `zed-industries/codex-acp` (Apache-2.0, npm `@zed-industries/codex-acp`) README says development moved to the agentclientprotocol repo; Zed ships Codex via this adapter.
- `openai/codex-action` (Apache-2.0, pushed 2026-12-18): official GitHub Action that installs Codex, starts a Responses API proxy for the OpenAI key, and runs Codex with configurable safety strategy (per noninteractive docs). Useful reference for "local proxy in front of Codex".
- SDK READMEs (`sdk/typescript/README.md`, `sdk/python/README.md`) contain runnable examples: launcher/custom spawn, streaming, tool confirmation, resume/list/archive, config overrides.
- Independent benchmark numbers of Codex CLI used as a harness: **UNKNOWN** (not found in repo/docs during this pass).

## UNKNOWN / not verified locally

- No Codex binary installed locally → none of the commands (`codex exec`, `codex app-server`, brew/npm install) were executed; all runtime behavior is from `main` source/docs, not 0.180.0 binary output. Verify flags on the pinned version with `codex exec --help` / `codex app-server --help`.
- Exact `thread/resume` behavior when `CODEX_HOME` contains sessions from another CLI version, and whether `model_providers` can be set inside `thread/start.params.config` vs only via config.toml/`-c` (config loader uses same override path, but I did not test provider keys in the thread `config` map).
- Whether custom provider + `env_key` truly runs with an empty/nonexistent `auth.json` (source says `requires_openai_auth=false` default and docs describe keys via `env_key`; not executed). Test before shipping.
- Exact minimum Responses API feature set a custom provider must answer for Codex's tool loop (we saw request fields and SSE event names; whether `previous_response_id`, `store:false`, `include`, reasoning items are mandatory for 0.180.0 was not exercised).
- Whether Codex sends `Authorization: Bearer <env_key>` plus any extra headers a strict proxy must allow; `http_headers`/`env_http_headers` config exists for adding headers.
- Compatibility of app-server protocol across CLI versions beyond generated schema; project calls it dev/debug surface while blog calls it platform API.

## Sources (retrieved 2027-01-01 UTC)

- Repo/API: https://github.com/openai/codex , https://api.github.com/repos/openai/codex , https://api.github.com/repos/openai/codex/releases/latest
- Docs: https://developers.openai.com/codex/noninteractive.md , /codex/cli.md , /codex/config-advanced.md , /codex/config-reference.md , /codex/config-basic.md , /codex/app-server.md , /codex/sandbox.md , /codex/agent-approvals-security.md
- Source: `codex-rs/exec/src/{cli.rs,exec_events.rs,event_processor_with_jsonl_output.rs,lib.rs}`, `codex-rs/app-server/README.md`, `codex-rs/app-server-protocol/src/protocol/v2/{thread.rs,turn.rs}`, `codex-rs/model-provider-info/src/lib.rs`, `codex-rs/models-manager/src/model_info.rs`, `codex-rs/codex-api/src/sse/responses.rs`, `codex-rs/core/src/client.rs`, `sdk/typescript/README.md`, `sdk/python/README.md`
- Registries: `npm view @openai/codex`, `npm view @openai/codex-sdk`, `npm view @agentclientprotocol/codex-acp`, https://pypi.org/pypi/openai-codex/json , https://formulae.brew.sh/api/cask/codex.json
- Integrations: https://openai.com/index/unlocking-the-codex-harness/ , https://github.com/agentclientprotocol/codex-acp , https://github.com/zed-industries/codex-acp , https://github.com/openai/codex-action
