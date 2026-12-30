<div align="center">

<img src="CCursor/ccursor.png" width="120" alt="Cursor++ logo" />

# Cursor++

**Bring Your Own Key for Cursor IDE**

Route Cursor's AI to your own LLM providers and cloud subscriptions — no official subscription required.

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](CCursor/LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg)](#platform-support)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2018-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![Cursor](https://img.shields.io/badge/Cursor-IDE-000000.svg?logo=cursor&logoColor=white)](https://cursor.com)

</div>

---

## Overview

**Cursor++** runs a local *bring-your-own-key* (BYOK) server inside Cursor's extension host. It intercepts Cursor's ConnectRPC/REST traffic and routes every LLM request to the providers **you** configure — Anthropic, OpenAI, Google Gemini, Ollama Cloud, or any OpenAI-compatible endpoint — while keeping Cursor's native Agent, tool calling, and UI intact.

It also surfaces **cloud-subscription quota** (Claude, ChatGPT, Ollama Cloud) as live rings in the status bar, so you always know how much of each plan is left.

## Table of Contents

- [Features](#features)
- [How It Works](#how-it-works)
- [Installation](#installation)
- [Usage](#usage)
- [Configuration](#configuration)
- [Project Structure](#project-structure)
- [Development](#development)
- [Platform Support](#platform-support)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Features

| Feature | Description |
|---|---|
| **Multi-provider BYOK** | Anthropic, OpenAI (Chat + Responses), Google Gemini, Ollama Cloud, or any OpenAI-compatible endpoint |
| **Quota rings** | Status-bar gauges for Claude / ChatGPT / Ollama Cloud with color by remaining quota and hover detail |
| **Full Agent mode** | Tool calling, multi-turn conversations, auto-summarization, checkpoint persistence (24 built-in tools) |
| **Model config UI** | Visual provider/model management: thinking levels, context limits, variant display |
| **BYOK toggle** | Switch between BYOK and official Cursor from the sidebar in one click |
| **Hot reload** | Config changes apply without restarting Cursor |
| **Reversible** | Every patch is backed up and restored by `uninstall` |

## How It Works

```mermaid
flowchart TB
    subgraph IDE["Cursor IDE"]
        direction LR
        R["Renderer patch<br/>intercept ConnectRPC + REST"]
        H["Extension-host patch<br/>rewrite http/https.request"]
    end

    subgraph SRV["Cursor++ BYOK Server · 127.0.0.1:39831"]
        direction LR
        L["LLM router<br/>Anthropic · OpenAI · Gemini · Ollama Cloud"]
        A["Agent runtime<br/>multi-round tool calling"]
        Q["Quota readers<br/>Claude · ChatGPT · Ollama"]
    end

    R --> SRV
    H --> SRV
    SRV --> P[("Your providers<br/>& API keys")]
```

When **BYOK is off**, the redirect whitelist shrinks to a minimum and everything flows to the official Cursor servers as usual.

## Installation

> **Requirements:** [Cursor IDE](https://cursor.com) and **Node.js ≥ 18**.

### Option A — DMG (ready-to-run app)

Build a self-contained, pre-patched app and install it by drag-and-drop:

```bash
./scripts/build-dmg.sh      # → release/GrokBuild-BYOK.dmg
```

Open the DMG and drag the app into **Applications**. The extension is already embedded — just launch and open the Cursor++ sidebar.

### Option B — Patch an existing Cursor

```bash
./scripts/install.sh "/Applications/Cursor.app"
```

Restart Cursor, then open the Cursor++ sidebar to configure providers. To revert:

```bash
node CCursor/installer/dist/cli.cjs uninstall
```

## Usage

1. Open the **Cursor++** sidebar panel.
2. Add a provider (endpoint + API key) and the models you want.
3. Toggle **BYOK ON**.
4. Chat and run the Agent as usual — requests now go to your providers.

For cloud subscriptions (Claude / ChatGPT / Ollama Cloud), connect them in the panel and watch the quota rings appear in the status bar.

## Configuration

Config lives in `~/.ccursor/`:

| File | Purpose |
|---|---|
| `providers.json` | Provider endpoints, API keys, and model definitions |
| `routes.json` | BYOK toggle + redirect whitelist |
| `cursor.db` | Conversation persistence (SQLite) |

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
│   ├── Cursor++/        # BYOK extension (server, agent runtime, provider SDKs, sidebar UI)
│   └── installer/       # `ccursor` patcher CLI (renderer/host patches + embeds extension)
├── scripts/
│   ├── install.sh       # patch an existing Cursor install
│   └── build-dmg.sh     # package a pre-patched app into a DMG
└── docs/                # architecture & usage docs
```

## Development

```bash
# Build the extension vsix + the installer CLI
cd CCursor/installer && npm run build:all

# Extension: type-check, lint, test
cd CCursor/Cursor++ && npx tsc --noEmit && pnpm run lint && npx vitest run
```

## Platform Support

| Platform | Status |
|---|---|
| macOS (Apple Silicon / Intel) | ✅ |
| Linux | ✅ |
| Windows | ✅ |

## Troubleshooting

| Issue | Solution |
|---|---|
| Cannot sign in after install | Toggle **BYOK OFF** in the sidebar, then sign in normally |
| Model not found | Add it in the sidebar panel or edit `~/.ccursor/providers.json` |
| LLM 401 / 403 / 404 | Check the API key and base URL in `providers.json` |
| macOS keychain prompt after re-sign | Enter your password and choose **Always Allow** for *Cursor Safe Storage* |

## License

Licensed under **AGPL-3.0-or-later**. See [`CCursor/LICENSE`](CCursor/LICENSE).
