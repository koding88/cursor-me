# DeepSeek Harness (`dsh`) — integration brief for Cursor++ BYOK

Research date: 2027-01-01. All claims below from repo source/README, npm/PyPI registry, or GitHub API unless marked otherwise.

## Verdict

- The concrete product is **DeepSeek Harness**, official open-source agent harness from DeepSeek AI. Repo: https://github.com/deepseek-ai/deepseek-harness (created 2026-08-13, last push 2026-12-29, ~303.5k stars, MIT, default branch `master`). CLI name: `dsh`. Docs: https://deepseek-harness.github.io/deepseek-harness/ and `docs/cli-help.md` in repo.
- Status: **developer preview**, README warns of compatibility-breaking changes. Not a stable API.
- For embedding as an agent harness with its own loop/tools, use one of three shipped automation profiles: `dsh --profile sdk` (persistent stdio JSON-RPC), `dsh --profile headless --json` (one-shot NDJSON), `dsh --profile acp` (ACP v1 stdio). Recommend `sdk` for Cursor++ (persistent sessions, approvals, streaming events, official TS/Python clients).

## Version / license / runtime (checked 2027-01-01)

| Item | Value |
|---|---|
| npm `@deepseek-ai/dsh` | `0.4.0-rc.2` (published 2026-12-29T11:51:58Z; tags: latest/next `0.4.0-rc.2`, alpha `0.4.1-alpha.1`, stage `0.0.0-stage.1`; first published 2026-08-10) |
| License | MIT (npm + GitHub API) |
| Node engine | `^24.22.3 \|\| >=26.13.1` (`package.json` of `@deepseek-ai/dsh`) |
| Bin | `dsh` -> `lib/bin.js` |
| Python SDK | PyPI `deepseek-harness-sdk` `0.3.0rc2` (uploaded 2026-12-15), Python >=3.10; bundles `deepseek-harness-runtime-bin` wheel, needs no system Node.js. **PyPI lags npm.** |
| TS SDK packages | `@deepseek-ai/dsh-sdk-client`, `-sdk-protocol`, `-sdk-jsonrpc-server`, `-headless`, `-llm-pi-ai`, `-llm-deepseek`, `-acp`: all `0.4.0-rc.2`, MIT |
| Other npm names | `deepseek-harness@0.0.1` is a **reserved name by an unrelated dsh-tui project** (2026-08-19); official package is scoped `@deepseek-ai/dsh` |

## Local machine state (read-only checks, 2027-01-01)

- `which deepseek deepseek-cli deepseek-harness dsc`: none found. No `~/.dsh`, `~/.deepseek`, `~/.config/deepseek*`. No brew formula, no deepseek in `~/.local/bin`, no pip package `deepseek_harness`, `uv` not installed.
- npm globals: `better-sqlite3`, `corepack`, `npm`, `openclaw`, `sql.js`, `systray2` — no DeepSeek package.
- Node is `v24.21.0` (nvm). **Below `dsh` engine floor `^24.22.3`** — upgrading Node or using the Python SDK's bundled runtime is required.

## Candidate comparison

1. **deepseek-ai/deepseek-harness (`dsh`)** — official DeepSeek AI, MIT, 303k stars, active. **Recommended / almost certainly the intended one.**
2. **codewhale-hq/Codewhale** (formerly Hmbown/DeepSeek-TUI; npm `codewhale@0.10.6`, MIT, bins `codew`/`codewhale`; old npm `deepseek-tui@0.8.47` says "renamed to codewhale") — community terminal coding agent, 41.3k stars, pushed 2027-01-01, not official DeepSeek. Headless/protocol surface: **UNKNOWN** (not evaluated).
3. **npm `deepseek-cli@1.0.2`** (MIT, last modified 2025-01-28, "A CLI tool for DeepSeek AI") — stale, no evidence of an agent loop. Also `OkinoYu/DeepSeek-Coding-Agent-Harness` is a small Python learning project, not production.
- Unofficial dsh ecosystem exists (plugins/TUI/launchers; e.g. `dsh-plugin-cli-session` adds resume + `stream-json` to CLI — seen only via web search, not verified in source).

## Surface 1 — SDK profile (recommended for Cursor++)

- Start: `dsh --profile sdk` (full tools/presets), `--profile sdk-minimal` (tiny standalone: persistent shell + `read_image`, JSONL sessions, danger-full-access), `--profile sdk-preset` (Web presets). Stdout = newline-delimited **JSON-RPC 2.0** frames only; diagnostics on stderr; do not compose stdout loggers/plugins that print.
- Wire: `@deepseek-ai/dsh-sdk-protocol`. One JSON-RPC message per `\n`. `serverInfo.name` = `deepseek-harness-sdk-runtime`, `serverInfo.version` = `0.0.1` (unvalidated, no version negotiation).
- Client→server methods: `initialize`, `session/prompt`, `session/query`, `session/resume`, `session/wait`, `session/working-directory/get`, `session/working-directory/set`, `shutdown`.
- `initialize` carries workspace `cwd`, `provider`, `model`, optional `reasoningEffort`, optional positive `maxTokens`, `approvalRequests: true` (opt into approvals), `capabilities.userQuestions: true` (opt into questions). Missing adapter/model/effort rejects before any prompt.
- Server→client: `approval/request` (reply `{outcome: "allowed-once" | "rejected" | "cancelled"}`, one-shot, fail-closed), `user-question/ask` + `user-question.cancelled`, notifications `session.event` (every durable fact), `session.status` (`running`/`idle`), `session.query.completed`, `subagent.started`, `subagent.finished`.
- Commands via `session/query` (full `sdk` only): `/compact`, `/permission <preset>`, `/plan [off|message]`, `/goal [...]`; `session/prompt` bypasses slash routing.
- Resume: `session/resume {sessionId, permissionMode?}` after `initialize`; restores persisted history, repairs interrupted turn, sends no new input; rejects missing/incompatible/occupied/subagent sessions.
- Known limits (source): no `cancel` or `session-close` RPC (abandon a turn by closing process or send `shutdown`); `initializeTimeoutMs` in TS client default 10s, Python 30s; `sdk`/`acp` disable HMR (config changes need restart).
- Official clients: TS `@deepseek-ai/dsh-sdk-client` (`DeepSeekHarness`/`HarnessClient`: `dshHome`, `provider`, `model`, `reasoningEffort`, `maxTokens`, `approvalRequests`, `onUserQuestion`, `patches`; `run()` → `RunResult {sessionId, finalResponse, finishReason, events, notifications}`); Python `deepseek_harness.DeepSeekHarness(dsh_home=..., cwd=..., provider=..., model=..., profile=..., patches=...)` with `run()`, `resume_session()`, `base_url`/`api_key` overrides.

## Surface 2 — Headless (one-shot, simplest subprocess integration)

- `dsh --profile headless [options] [task...]`; task from args, stdin when omitted or `-`; blank arg is usage error.
- Flags (`docs/cli-help.md`): `--json` (NDJSON run events on stdout instead of final text), `--session-id <id>`, `--permission-mode <preset>`, `--approval-policy ask|never`, `--add-dir <abs path>` (repeatable, workspace-write only), `-h`.
- stdout = final assistant text; stderr = `dsh:` diagnostics and provider reasoning under `dsh: reasoning:`. Exit 0 = completed `turn/end`; exit 1 = aborted/error/no turn. Success requires exit 0 AND `final.reason.kind === "completed"`.
- `--json` events: opens `session` (has `sessionId`), then `status`, `text`, `thinking`, `tool_call`, `tool_result`; closes `final` (exact `sessionId`, `reason`, uncapped answer). `error` event on runner/usage failure (may end stream without `final`). Strings/keys capped 8 KiB with `truncated`; line capped 32 KiB; `text`/`thinking` emitted at step commit (not per token). Not a lossless log.
- Headless profile specifics (from `packages/bundle/headless/cordis.patch.yml`): default model route `deepseek-official` / `deepseek-flash` (from base `agent-default-model`); default tool registry is PTC (`run_code`); native tools via `apps/cli/config/examples/native.patch.yml`; sandbox default `DSH_PERMISSION_MODE ?? 'workspace-write'`, root `process.cwd()`; managed credential store and account disabled → API keys resolved from launch env, then `<cwd>/.env`, then `$DSH_HOME/.env` (GUI-saved keys ignored).
- Resume: `--session-id` adopts persisted session; must be same cwd, same profile, non-subagent session, not live elsewhere; unknown id fails before running. No multi-turn in one process.

## Surface 3 — ACP (`dsh --profile acp`)

- Standard ACP v1 over stdio JSON-RPC; shipped config `deepseek-official` / `deepseek-v4-flash`.
- Client calls: `initialize`, `authenticate` (always ok), `session/new`, `session/list`, `session/resume`, `session/close`, `session/set_config_option` (`model`, `reasoning_effort`), `session/prompt`, `session/cancel`, `session/request_permission`; updates via `session/update`. Supports MCP stdio/HTTP servers.
- Omitted: `session/load`, delete, fork, extra dirs, modes, commands, plans, terminals, client fs, elicitation. Use if Cursor++ already speaks ACP; otherwise `sdk` is richer.

## Model / endpoint configuration (BYOK)

- Config root: `$DSH_HOME` (default `~/.dsh`, verified in `docs/config-catalog.md`). Profiles live at `$DSH_HOME/profiles/<name>/cordis.patch.yml` (e.g. `<profile>` = `headless`, `sdk`, `acp`, `web`); home patch `$DSH_HOME/cordis.patch.yml`; extra `--patch <file>` overlays.
- Default DeepSeek adapter `@deepseek-ai/dsh-llm-deepseek` (route `deepseek-official`): speaks **Anthropic Messages** wire at root `https://api.deepseek.com/anthropic` (appends `/v1/messages`). `baseURL` precedence: explicit config → `$DEEPSEEK_BASE_URL` → official root. Key ref `apiKeyEnv: DEEPSEEK_API_KEY` (resolved per request). Defaults advertise `deepseek-flash` + `deepseek-v4-pro`; unlisted model ids pass through.
- Custom OpenAI-compatible / Anthropic / Responses / Gemini routes: plugin `@deepseek-ai/dsh-llm-pi-ai` in a profile patch:
  ```yaml
  - id: llm-pi-ai
    config:
      providers:
        my-gateway:
          apiKeyEnv: GATEWAY_API_KEY   # env-var name, not the secret
          api: openai-completions      # or openai-responses | anthropic-messages | google-generative-ai
          baseURL: https://gateway.example/v1
          models:
            - id: legacy-chat
            - id: vision-preview
              input: [text, image]
  ```
  For a non-catalog route id, `api`, `baseURL`, non-empty `models` are required. Built-in catalog ids include `anthropic`, `openai`, `moonshotai`, `zai`. Optional `headers`, `defaultInput`, `reasoningEfforts`, `compat`, retry fields. `apiKeyEnv` resolves via credential seam then provider ambient env (e.g. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`); missing → `MISSING_CREDENTIAL`. **Cordis config overrides replace the whole entry config** — preserve other providers when editing.
- Selection per profile: SDK passes `provider`/`model` in `initialize`; ACP uses `session/set_config_option`; headless reads default route from composed config (override via profile patch / `agent-default-model` row, or `llm-deepseek` `baseURL`/`apiKeyEnv` for a DeepSeek-Messages-compatible gateway).
- Secrets: `$DSH_HOME/.credentials.yaml` (GUI store; write-only) and `$DSH_HOME/.env`; headless and `sdk-minimal` do not use the stored credential file. Launcher reads `DEEPSEEK_BASE_URL` from launch env or `$DSH_HOME/.env`, never a project `.env`.

## Isolation, approvals, sessions

- Isolation: set `DSH_HOME` to a dedicated dir per host/workspace (profiles, sessions, attachments, credentials all live there). Python SDK **requires** explicit `dsh_home` or non-empty `DSH_HOME` and never discovers `~/.dsh`; TS client takes `dshHome`. Use fresh `dshHome` per independent composition.
- Permission presets (`dsh-permission-presets`): default table `workspace-write` (sandbox `workspace-write` + approval `ask`) and `danger-full-access` (sandbox `danger-full-access` + approval `never`); `custom` derived; `auto` reserved for experimental auto-review. `sdk` profile exposes `read-only`, `workspace-write`, `danger-full-access` (per Python README).
- Headless enforcement: `--permission-mode <preset>` selects a configured preset before the task runs, overriding runner config and the session's saved selection (applies on resume too); omitting it preserves defaults/saved policy. `--approval-policy ask|never` applies after preset selection; `never` rejects calls needing approval. Repeat explicit policy flags when resuming an unattended task. `--add-dir` grants extra abs dirs only under workspace-write.
- SDK approvals: client sets `approvalRequests: true` and answers `approval/request` (`allowed-once`/`rejected`/`cancelled`); without a responder plugin/approval flows fail closed. User questions: `user-question/ask` needs `capabilities.userQuestions: true`, else `NO_PROVIDER`.
- ACP approvals: standard `session/request_permission` (one-shot allow/reject) answered by host.
- Session persistence: durable JSONL + SQLite-backed query in the selected `DSH_HOME` (full `sdk`/`headless`/`acp` profiles); `sdk-minimal` stores uncompressed JSONL under `$DSH_HOME/sessions`. Persisted logs are the lossless source; `--json` and notifications are bounded projections.

## Integration notes / risks for Cursor++

- Prefer `dsh --profile sdk` + TS client (`@deepseek-ai/dsh-sdk-client`) if the host is Node/Electron; raw JSON-RPC spec is small if you want zero dsh deps. Use `--profile headless --json` for fire-and-forget turns; ACP only if you already have an ACP client.
- Pin an exact version (preview, breaking changes); npm `0.4.0-rc.2` and PyPI `0.3.0rc2` are not the same release.
- Node engine `^24.22.3 || >=26.13.1` — local Node v24.21.0 fails; Python SDK wheel bundles its own runtime.
- No cancel/shutdown-per-session in SDK protocol (close process = abandon); use ACP if you need per-session cancel.
- Headless ignores stored GUI keys and defaults to PTC `run_code` tools; both are easy traps.

## UNKNOWN / not verified

- Exact stability/versioning policy of SDK wire types beyond "no compatibility promise, `serverInfo.version` 0.0.1".
- Whether `--session-id` resume re-applies headless-only flags identically across versions (docs say repeat `--add-dir`, permission flags when resuming; behavior of omitted preset on resume: preserves saved selection per package README).
- ACP client compatibility with Cursor++-side tooling; performance/token cost; behavior of DeepSeek-hosted account auth (not usable in headless).
- Community `codewhale`/CodeWhale headless protocol details (not investigated; repo renamed from `Hmbown/DeepSeek-TUI`, old `Hmbown/CodeWhale` API returned no data).
- Whether the official docs site mirrors `master` at time of reading (fetched raw `master` on 2027-01-01).

## Sources (all retrieved 2027-01-01 UTC)

- Repo/README/API: https://github.com/deepseek-ai/deepseek-harness , https://api.github.com/repos/deepseek-ai/deepseek-harness
- CLI help: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/docs/cli-help.md
- Headless: `packages/bundle/headless/README.md`, `packages/bundle/headless/cordis.patch.yml`
- SDK: `packages/sdk/protocol/README.md`, `packages/bundle/sdk-app/README.md`, `packages/bundle/sdk-minimal/README.md`, `packages/sdk/server/README.md`, `packages/sdk/client/README.md`, `python/sdk/README.md`, `docs/user/guide/python-sdk.md`
- ACP: `packages/acp/acp/README.md`, `packages/bundle/acp-app/README.md`
- Models/config: `docs/user/guide/providers.md`, `packages/llm/llm-deepseek/README.md`, `packages/llm/llm-pi-ai/README.md`, `docs/config-catalog.md`, `docs/subsystems/permission-presets.md`, `docs/subsystems/credentials.md`, `packages/bundle/base/cordis.patch.yml`
- Registries: `npm view @deepseek-ai/dsh` / npm scope search; https://pypi.org/pypi/deepseek-harness-sdk/json; https://registry.npmjs.org/@deepseek-ai%2fdsh
- Alternatives: `npm view codewhale`, `npm view deepseek-tui`, `npm view deepseek-cli`, `npm view deepseek-harness`, GitHub repo search 2027-01-01
