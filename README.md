<div align="center">

<img src="CCursor/ccursor.png" width="120" alt="Cursor++ logo" />

# Cursor++

**Bring Your Own Key for Cursor IDE — with 7 agent harnesses in one roster.**

Drive Cursor's chat and agent loop with your own models and subscriptions: Claude Agent, Ollama Cloud, Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint. Pick **Cursor Agent Harness**, **Claude Code**, **opencode**, **Codex**, **DeepSeek Harness**, **ZCode**, or the built-in **CCursor** loop from Settings → Agents.

[![License: AGPL-3.0-or-later](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg)](#platform-support)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2018-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![Cursor](https://img.shields.io/badge/Cursor-IDE-000000.svg?logo=cursor&logoColor=white)](https://cursor.com)
[![Release](https://img.shields.io/github/v/release/koding88/cursor-me?display_name=tag&sort=semver)](https://github.com/koding88/cursor-me/releases/latest)
[![Website](https://img.shields.io/badge/website-koding88.github.io%2Fcursor--me-3b82f6.svg)](https://koding88.github.io/cursor-me/)
[![GitHub stars](https://img.shields.io/github/stars/koding88/cursor-me?style=social)](https://github.com/koding88/cursor-me/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/koding88/cursor-me)](https://github.com/koding88/cursor-me/issues)
[![Last commit](https://img.shields.io/github/last-commit/koding88/cursor-me)](https://github.com/koding88/cursor-me/commits/main)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#contributing)

🌐 **[Website & feature tour](https://koding88.github.io/cursor-me/)** · 📝 **[Release notes & changelog](https://github.com/koding88/cursor-me/releases/latest)**

[Overview](#overview) · [Demo](#demo) · [What's new](#whats-new-in-this-repository) · [Harnesses](#agent-harnesses) · [Install](#installation) · [Credits](#credits--acknowledgements)

</div>

---

## Overview

**Cursor++** runs a local *bring-your-own-key* (BYOK) server inside Cursor's extension host. It intercepts Cursor's ConnectRPC/REST traffic and routes every LLM request to the providers **you** configure — Anthropic, OpenAI, Gemini, Ollama Cloud, Claude Agent, or any OpenAI-compatible endpoint — while keeping Cursor's native Agent, tool calling, checkpoints and UI intact.

This repository is an enhanced derivative of [**Cursor++ (CCursor) by CometixSpace**](https://github.com/CometixSpace/CCursor). On top of the upstream BYOK core and installer, it adds a seven-harness Agent Harness roster, automatic CLI install/update, a local model gateway for external harnesses, full streaming event and interaction bridging, vision across all routes, quota rings, and a custom settings UI.

## Demo

<p align="center">
  <img src="docs/images/agent-harness/agent-harness-demo.gif" width="920" alt="Cursor++ Agent Harness demo: seven harnesses, install and update from Settings, streaming tool cards, AskQuestion, permissions, vision and credits" />
</p>

<p align="center"><em>Static poster: <a href="docs/images/agent-harness/agent-harness-demo-poster.png">agent-harness-demo-poster.png</a></em></p>

## What's new in this repository

| Area | What you get |
|---|---|
| **7 Agent harnesses** | Cursor Agent Harness (default), Claude Code, opencode, Codex, DeepSeek Harness, ZCode, CCursor (legacy built-in loop) — one fixed roster in **Settings → Agents**. |
| **Install & update from Settings** | Missing or outdated CLIs show **Install / Update** on their card. Cursor++ downloads the latest version into `~/.ccursor/harnesses/<id>`, checks latest versions from npm/GitHub releases, and updates in place. Nothing is bundled into the DMG. |
| **Local BYOK model gateway** | External harnesses speak their native protocol (Anthropic Messages, OpenAI Chat Completions, OpenAI Responses) to a per-run tokenised gateway on `127.0.0.1:39831`, routed to the model you selected in Cursor++ — including Claude Agent subscription models. |
| **Full streaming bridge** | Text and thinking deltas, tool cards with inputs/outputs/diffs, session resume, usage/context meter, cancellation, timeout cleanup, and isolated per-harness HOME/config. |
| **AskQuestion & permissions** | Harnesses can ask structured questions and request permission through Cursor's native interaction UI; answers and allow/deny decisions go back to the harness. |
| **Context, memory & skills** | Cursor++ rules, skills, workspace context, attachments and earlier chat history are delivered to the harness; harness-native project instructions/skills/memory work inside an isolated runtime. |
| **Vision on every route** | Attached images and `Read` tool images are forwarded on Cursor's agent routes and every harness transport; Ollama Cloud vision capability is detected from its model catalog API. |
| **Custom settings UI** | Design-reviewed settings refresh: Providers & Quota hub, per-provider model controls, auto-review classifier, attribution, and the custom agent roster grid with keyboard/focus/ARIA support. |
| **Quota rings** | Status-bar gauges for Claude, ChatGPT and Ollama Cloud with detail on hover. |
| **Reversible patches** | Every installer patch is backed up and restored by `uninstall`. |

> **Harness runtimes are separate open-source tools** installed on demand by the user (or already on `PATH`). See [Agent harnesses](#agent-harnesses) for the exact protocol and feature support.

## Agent harnesses

The **Agent Harness** card lives in **Settings → Agents**. Harnesses are listed in a fixed order; the selected card shows its version/update status.

| Harness | Entry point | Protocol used by Cursor++ | Streaming | Tools | AskQuestion / permissions | Memory / skills / instructions | Images | Resume / cancel |
|---|---|---|---|---|---|---|---|---|
| **Cursor Agent Harness** | Default | Cursor's official managed local harness | ✓ | ✓ | Cursor native | Cursor native | ✓ | ✓ |
| **Claude Code** | `claude-code` | Anthropic Claude Agent SDK (`claude` CLI) | text + thinking | tool cards, diffs, input/output | AskUserQuestion + permission allow/deny/always | CLAUDE.md, auto-memory, skills, Cursor instructions | native | ✓ / ✓ |
| **opencode** | `opencode` | `opencode serve --stdio` | text + thinking deltas | tool cards, diffs, output | questions + permissions (once/always/reject) | AGENTS.md, skills, instructions | native | ✓ / ✓ |
| **Codex** | `codex` | `codex app-server` JSON-RPC | token + reasoning deltas | commands, edits, MCP, web search, plans, sub-agents | approvals + `request_user_input` | AGENTS.md, workspace skills, developer instructions | native | ✓ / ✓ |
| **DeepSeek Harness** | `deepseek` | `dsh --profile sdk` JSON-RPC + bridge plugin | text + thinking deltas | tool cards with input/output/exit/diff | AskQuestion + allow/deny | AGENTS.md, project skills, system instructions | native | ✓ / ✓ |
| **ZCode** | `zcode` | `zcode app-server --stdio` | text + thinking deltas | tool cards, diffs, input/output | questions, plan approval, permission (once/always/deny) | memory, skills, AGENTS.md, Cursor context | native | ✓ / ✓ |
| **CCursor** | `ccursor` | Built-in Cursor++ agent loop | ✓ | 24 built-in tools + MCP | Cursor++ agent loop | Cursor++ rules/skills | ✓ | ✓ / ✓ |

**Notes**

- Install/update targets `~/.ccursor/harnesses/<mode>/bin/<command>`; a CLI already on `PATH` or common bin folders is also detected. The card shows **Not installed** + **Install** when absent and **Update** when a newer version is available (or version is unknown).
- Installing harnesses uses Node.js/npm for the four npm-distributed CLIs; ZCode is extracted from the official GitHub release zip and needs Node.js. Install Node.js 22+ on `PATH` for the smoothest experience.
- External harnesses run in an isolated HOME/config per harness. Model calls use your selected Cursor++ provider via the local gateway; credentials of your other CLI tools are not inherited.
- Permission prompts appear when the harness asks; some harnesses ask before edits/commands and some default to workspace-write. Harness-specific limits (for example Codex memory is off, DeepSeek web search is disabled to protect the gateway token) are documented in the source and tests.

## Features

| Feature | Description |
|---|---|
| **Multi-provider BYOK** | Anthropic, OpenAI (Chat + Responses), Google Gemini, Claude Agent, Ollama Cloud, or any OpenAI-compatible endpoint |
| **7 agent harnesses** | Cursor Agent Harness, Claude Code, opencode, Codex, DeepSeek Harness, ZCode, CCursor |
| **Harness installer** | Install/update CLIs from Settings; latest-version check; per-run tokenised local model gateway |
| **Quota rings** | Status-bar gauges for Claude / ChatGPT / Ollama Cloud with color by remaining quota and hover detail |
| **Full Agent mode** | Tool calling, multi-turn conversations, auto-summarization, checkpoint persistence |
| **Model config UI** | Visual provider/model management: thinking levels, context limits, variants, vision capability |
| **Providers & Quota hub** | Connected providers, quota rings, model sync (including Ollama Cloud `/api/tags` vision detection) and refresh |
| **Web Tools** | 9 search providers + fetch providers, parallel search, result limit and live search test |
| **Auto-review & utility models** | Auto-review classifier, utility model (commit/branch/title hooks), default model and commit/PR attribution |
| **MCP auth & dynamic tools** | MCP OAuth flow, dynamic tool discovery and Tier B endpoint stubs |
| **BYOK toggle** | Switch between BYOK and official Cursor from the sidebar in one click |
| **Vision** | Images on Cursor's agent routes, tool results and every harness transport |
| **Hot reload** | Config changes apply without restarting Cursor |
| **Reversible** | Every patch is backed up and restored by `uninstall` |

## How it works

```mermaid
flowchart TB
    subgraph IDE["Cursor IDE"]
        direction LR
        R["Renderer patch<br/>intercept ConnectRPC + REST"]
        H["Extension-host patch<br/>rewrite http/https.request"]
    end

    subgraph SRV["Cursor++ BYOK Server · 127.0.0.1:39831"]
        direction LR
        L["LLM router<br/>Anthropic · OpenAI · Gemini · Ollama · Claude Agent"]
        A["Agent runtime<br/>Cursor Agent Harness · CCursor · 7 harness roster"]
        G["Harness gateway<br/>per-run token · 3 wire protocols"]
        Q["Quota readers<br/>Claude · ChatGPT · Ollama"]
    end

    subgraph EXT["External harness CLIs (installed on demand)"]
        direction LR
        C["Claude Code · opencode · Codex · DeepSeek Harness · ZCode"]
    end

    R --> SRV
    H --> SRV
    EXT <--> G
    SRV --> P[("Your providers<br/>& API keys")]
```

When **BYOK is off**, the redirect whitelist shrinks to a minimum and requests flow to the official Cursor servers as usual.

## Screenshots

<p align="center">
  <img src="docs/images/agent-harness/agents-custom-dark-1280.png" width="560" alt="Agent Harness roster in dark theme" />
  <img src="docs/images/agent-harness/agents-custom-light-1280.png" width="560" alt="Agent Harness roster in light theme" />
</p>

<p align="center"><em>Agent Harness roster — featured default card + responsive grid, with live install/update actions and version status. Wider layout with three columns: <a href="docs/images/agent-harness/agents-custom-dark-wide.png">dark</a> / <a href="docs/images/agent-harness/agents-custom-light-wide.png">light</a>.</em></p>

## Installation

> **Requirements:** [Cursor IDE](https://cursor.com), **Node.js ≥ 18** (≥ 22 recommended for all external harnesses) and npm on `PATH` if you plan to install external harnesses from Settings.

### Option A — Build a DMG locally (ready-to-run app)

Build the self-contained, pre-patched app on your machine:

```bash
./scripts/build-dmg.sh      # → release/GrokBuild-BYOK.dmg
```

The rebuilt DMG is kept **local only** in `release/` (ignored by git) and is not uploaded to GitHub releases. Open it and drag the app into **Applications** — the Cursor++ extension and installer patches are already embedded. Launch Cursor, open **Cursor++** in the sidebar, add providers, and toggle **BYOK ON**.

### Option B — Patch an existing Cursor

```bash
./scripts/install.sh "/Applications/Cursor.app"
```

Restart Cursor, then open the Cursor++ sidebar to configure providers. To revert:

```bash
node CCursor/installer/dist/cli.cjs uninstall
```

### Install agent harnesses

Open **Settings → Agents → Agent Harness**. Harnesses already on `PATH` show a version immediately; missing ones show **Not installed** with an **Install** button. Click it to download the latest CLI into `~/.ccursor/harnesses/<id>`; **Update** appears when a newer version is available. No harness binaries are bundled in the DMG.

## Usage

1. Open the **Cursor++** sidebar panel.
2. Add a provider (endpoint + API key) and the models you want, or connect a cloud subscription (Claude / ChatGPT / Ollama Cloud).
3. Toggle **BYOK ON**.
4. Open **Settings → Agents → Agent Harness** and choose the agent that should drive your models.
5. Chat and run the Agent as usual — requests now go to your configured provider or harness.

Harness tips:

- **Claude Code / opencode / Codex / DeepSeek / ZCode** run their own tool loops in the workspace; Cursor++ streams their output and tool cards into the chat and persists the turn.
- When a harness asks a question or requests permission, Cursor shows the native question/permission card. Choosing **Allow** continues; **Deny** returns a denial to the harness.
- Attach images in the composer with a vision-capable model selected; Cursor++ forwards images on every route.

## Configuration

Config lives in `~/.ccursor/`:

| Path | Purpose |
|---|---|
| `providers.json` | Provider endpoints, API keys, models, thinking levels, vision capability |
| `routes.json` | BYOK toggle, `harnessMode`, redirect whitelist |
| `cursor.db` | Conversation persistence (SQLite) |
| `harnesses/` | Installed harness CLIs, isolated homes/configs, session ids and attachments |
| `web-tools.json` | Web search/fetch sources and proxy |
| `usage` / quota state | Quota ring cache and backoff state |

<details>
<summary>Example provider</summary>

```json
{
  "providers": [
    {
      "id": "my-anthropic",
      "name": "Anthropic",
      "type": "anthropic",
      "baseUrl": "https://api.anthropic.com",
      "auth": { "kind": "apiKey", "value": "sk-ant-..." },
      "models": [
        {
          "id": "claude-sonnet-4",
          "apiModel": "claude-sonnet-4-20250514",
          "displayName": "Claude Sonnet 4",
          "thinking": true,
          "thinkingLevel": "medium",
          "contextTokenLimit": 200000,
          "defaultOn": true
        }
      ]
    }
  ]
}
```

</details>

## Project Structure

```
cursor-me/
├── CCursor/
│   ├── Cursor++/        # BYOK extension (server, agent runtime, harness gateway/transports, provider SDKs, sidebar UI)
│   └── installer/       # `ccursor` patcher CLI (renderer/host patches, settings UI, extension embedder)
├── scripts/
│   ├── install.sh       # patch an existing Cursor install
│   └── build-dmg.sh     # package a pre-patched app into a DMG
├── docs/                # architecture, research, benchmarks and images
└── research_notes/      # upstream and harness integration research
```

## Development

```bash
# Build the extension vsix + the installer CLI
cd CCursor/installer && npm run build:all

# Extension: type-check, lint, test
cd CCursor/Cursor++ && npx tsc --noEmit && pnpm run lint && npx vitest run

# Installer + settings UI tests
cd CCursor/installer && node --test src/*.test.js
```

Further reading: [how Cursor++ works](docs/ccursor-cach-hoat-dong.md), [agent harness architecture](docs/agent-harness-byok-chi-tiet.md), [harness benchmark report](docs/benchmark-agent-harness-opus-56.md).

## Platform Support

| Platform | Status |
|---|---|
| macOS (Apple Silicon / Intel) | ✅ |
| Linux | ✅ |
| Windows | ✅ (harness transports tested on macOS; Windows paths are implemented) |

## Troubleshooting

| Issue | Solution |
|---|---|
| Cannot sign in after install | Toggle **BYOK OFF** in the sidebar, then sign in normally |
| Model not found | Add it in the sidebar panel or edit `~/.ccursor/providers.json` |
| LLM 401 / 403 / 404 | Check the API key and base URL in `providers.json` |
| Harness shows **Not installed** | Click **Install** on its card; make sure Node.js/npm is on `PATH` |
| Harness stuck after switching | Check the Cursor++ log; cancel the turn and retry. Sessions are isolated per harness |
| macOS keychain prompt after re-sign | Enter your password and choose **Always Allow** for *Cursor Safe Storage* |

## Credits & Acknowledgements

This project stands on the shoulders of **CometixSpace** and the upstream **Cursor++ / CCursor** project:

> **Cursor++ (CCursor)** — Bring Your Own Key for Cursor IDE — originally created by **CometixSpace** and contributors, licensed under **AGPL-3.0-or-later**.
> Upstream: [github.com/CometixSpace/CCursor](https://github.com/CometixSpace/CCursor)

Thank you, CometixSpace, for designing and open-sourcing the Cursor++ architecture: the local BYOK server, the installer patcher, the agent runtime and the settings panel that this fork builds upon. The seven-harness roster, harness gateway and transports, vision fixes, custom settings UI and other improvements in this repository are maintained separately by **koding88** and contributors; they are not the original upstream project.

This project also integrates with (but does not redistribute) these open-source tools — thank you to their authors and maintainers:

- **Claude Code / Claude Agent SDK** — Anthropic
- **opencode** — the opencode authors and contributors
- **Codex** — OpenAI
- **DeepSeek Harness (`dsh`)** — DeepSeek AI
- **ZCode** — Z.ai / Zhipu AI
- **Cursor** — for the IDE this extension augments

See [CREDITS.md](CREDITS.md) for the detailed acknowledgements and license notes.

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md). If this project helps you, a ⭐ on [github.com/koding88/cursor-me](https://github.com/koding88/cursor-me) helps other Cursor users find it. When reporting a bug, include the Cursor version, harness, selected model/provider and the relevant Cursor++ log lines (remove secrets).

## License

Licensed under **AGPL-3.0-or-later**, inherited from upstream Cursor++ (CometixSpace). See [`LICENSE`](LICENSE) and [`CCursor/LICENSE`](CCursor/LICENSE). Modifications in this repository are released under the same license.
