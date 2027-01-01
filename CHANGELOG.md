# Changelog

All notable changes to this repository are documented here. This project is a community fork built on [CometixSpace/CCursor](https://github.com/CometixSpace/CCursor); see [CREDITS.md](CREDITS.md).

## v0.0.21 — 2027-01-01

### Highlights

- **Windows and Linux builds**: new GitHub Actions release workflow (`.github/workflows/release.yml`) builds pre-patched Cursor apps for Windows x64 (zip) and Linux x64 (tar.gz) from the current Cursor stable release, plus the Cursor++ VSIX, the `ccursor` installer CLI package and `SHA256SUMS`.
- **Cursor 3.37.9 support**: main-process protection now patches the re-minified agent-harness updater config function by shape (`XQt`/`E4`), so install succeeds on Cursor 3.37.9 (verified with `ccursor check` and a full install on a copy of the app).
- **Windows harness install**: the harness catalog finds `.cmd` wrappers and the installer/probe run through the shell on Windows, so **Install / Update** from **Settings → Agents** works there (ZCode automatic install remains macOS-only).

## v0.0.20 — 2027-01-01

### Highlights

- **7 agent harnesses** in a custom **Settings → Agents → Agent Harness** roster:
  - Cursor Agent Harness (default), Claude Code, opencode, Codex, DeepSeek Harness, ZCode, CCursor (legacy).
- **Install & update harnesses from Settings**: latest-version checks from npm registry/GitHub releases, one-click install into `~/.ccursor/harnesses/<id>`, in-place updates, isolated runtime homes/configs/sessions.
- **Local BYOK model gateway**: per-run tokenised gateway exposing Anthropic Messages, OpenAI Chat Completions and OpenAI Responses protocols to harness CLIs, routed to the selected Cursor++ provider; session cleanup at turn end.
- **Rich harness transports**:
  - Claude Code via Claude Agent SDK — streaming text/thinking, tool cards/diffs, AskUserQuestion, permission prompts, CLAUDE.md/auto-memory/skills, images, resume/cancel.
  - opencode via `opencode serve --stdio` — streaming, tool cards, questions, permissions, skills/AGENTS.md, images, resume/cancel, no extra title request.
  - Codex via `codex app-server` JSON-RPC — token/reasoning deltas, commands/edits/MCP/web search/plans/sub-agents, approvals + request_user_input, AGENTS.md/skills, instructions, images, resume/cancel.
  - DeepSeek Harness via `dsh --profile sdk` JSON-RPC + bridge plugin — token streaming, tool/diffs, AskQuestion, permissions, AGENTS.md/skills, instructions, images, resume.
  - ZCode via `zcode app-server --stdio` — streaming, tools/diffs, questions/plan approval, permissions, memory/skills/AGENTS.md, instructions, images, resume/cancel.
- **Core runtime bridge**: Cursor rules, skills, workspace context, attachments and earlier chat history delivered to harnesses; AskQuestion and permission requests rendered in Cursor's native interaction UI; tool cards persisted in turn blobs; timeout/cancel/cleanup safeguards.
- **Provider & gateway fixes**: correct harness identity (no more "Claude Code harness" leak), OAuth system-prompt workaround for opencode (same pattern as `opencode-claude-auth-v2`), per-run provider session keys, Codex grouped/custom tool fidelity, gateway token redaction.
- **Vision on every route**: attached images and `Read` tool images forwarded on Cursor's agent routes and every harness transport; Route B missing `modelId` fallback fixed; Ollama Cloud vision capability detected from `/api/tags`.
- **Custom settings UI**: agent roster grid (featured default card + responsive columns), real installed count, compact Install/Update buttons, keyboard/focus/ARIA preserved; Providers & Quota hub, per-provider model controls, auto-review classifier, default/utility models, attribution, Web Tools (9 search providers + fetch, parallel search, max results, live test), MCP OAuth/dynamic tools; endpoint coverage and Tier B stubs.
- **Docs & community**: animated feature showcase GIF, refreshed README with harness matrix and real-data screenshots, CREDITS.md thanking CometixSpace and upstream/external projects, contributing/security/code of conduct templates, GitHub Pages site.

### Fixes

- Fixed opencode gateway 400 when using Claude Agent subscription (third-party system prompt placement).
- Fixed images dropped in Route B inference translation and tool results.
- Fixed missing `modelId` on Route B follow-up requests.
- Fixed session/process leaks from inner Claude Agent sessions.
- Fixed Agent Harness keyboard focus loss, stale refreshes, error separation and screen-reader descriptions.
- Fixed `node-http11-router` harness mode fallback and `release-defaults` preservation for all 7 modes.

### Upstream

- Based on Cursor++ (CCursor) by **CometixSpace**, licensed AGPL-3.0-or-later: <https://github.com/CometixSpace/CCursor>.

## Earlier history

See the commit history for the BYOK server, quota hub, providers, settings UI, endpoint stubs and installer work before the v0.0.20 release.
