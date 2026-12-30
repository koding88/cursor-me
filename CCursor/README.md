<p align="center">
  <img src="ccursor.png" width="120" alt="Cursor++" />
</p>

<h1 align="center">Cursor++</h1>

<p align="center">
  <strong>Bring Your Own Key for Cursor IDE</strong>
</p>

---

## What is Cursor++?

Cursor++ lets you use **your own LLM API keys** (Anthropic, OpenAI, Google Gemini, Ollama Cloud, or any OpenAI-compatible provider) with [Cursor IDE](https://cursor.com), bypassing the official subscription. It runs a local BYOK server inside Cursor's extension host, intercepts ConnectRPC/REST traffic, and routes LLM requests to your configured providers.

This repository contains:

- **`Cursor++/`** — the BYOK extension (local server, agent runtime, provider SDKs, sidebar UI).
- **`installer/`** — the `ccursor` patcher CLI that applies the renderer/host patches and embeds the extension.
- **`scripts/`** — `install.sh` (patch an existing Cursor install) and `build-dmg.sh` (package a ready-to-run app).

---

## Quick Start

### Option A — DMG (ready-to-run app)

Build a self-contained, pre-patched app bundle and install it by drag-and-drop:

```bash
./scripts/build-dmg.sh          # produces release/GrokBuild-BYOK.dmg
```

Open the DMG and drag the app into **Applications**. The extension is already embedded; just launch it and open the Cursor++ sidebar to configure providers.

### Option B — Patch an existing Cursor

```bash
./scripts/install.sh "/Applications/Cursor.app"   # patch + embed the extension
```

Restart Cursor, then open the Cursor++ sidebar panel to configure providers.

To remove the patches:

```bash
node installer/dist/cli.cjs uninstall
```

---

## Features

- **BYOK Mode Toggle** — Sidebar one-click switch between BYOK and official Cursor
- **Multi-Provider** — Anthropic, OpenAI (Chat + Responses API), Google Gemini, Ollama Cloud, or any compatible endpoint
- **Cloud Subscription Quota** — Status-bar rings for Claude / ChatGPT / Ollama Cloud with remaining-quota color and hover detail
- **Full Agent Mode** — Tool calling, multi-turn conversations, auto-summarization, checkpoint persistence
- **Model Config UI** — Visual provider/model management with thinking level, context limits, variant display
- **Error Banner** — LLM errors surface as Cursor's native retry banner with retryable/non-retryable classification
- **Per-Window Logging** — Each window gets its own log stream, colored output in LogOutputChannel
- **Hot-Reload** — Config changes take effect without restarting Cursor
- **24 Agent Tools** — Shell, Read, Grep, Glob, Edit, Write, Task, MCP, etc.

---

## How It Works

```
Cursor IDE
  │
  ├─ inject-patch (renderer)
  │   └─ intercept ConnectRPC + REST → route to BYOK server
  │
  ├─ always-local-patch (extension host)
  │   └─ rewrite http/https.request + hot-reload from routes.json
  │
  └─ Cursor++ Extension (BYOK Server @ 127.0.0.1:39831)
      ├─ Fastify + ConnectRPC (27 services)
      ├─ LLM: Anthropic / OpenAI / Gemini / Ollama Cloud SDK
      ├─ Agent: multi-round tool-calling orchestrator
      └─ Config: ~/.ccursor/providers.json + routes.json
```

All patches create backup files and are fully reversible via `uninstall`.

---

## Configuration

Config files are stored in `~/.ccursor/`:

| File | Purpose |
|---|---|
| `providers.json` | LLM provider endpoints, API keys, and model definitions |
| `routes.json` | BYOK mode toggle + redirect whitelist |
| `cursor.db` | Conversation persistence (SQLite) |

### Provider Example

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

---

## Platform Support

| Platform | Status |
|---|---|
| macOS (ARM / Intel) | ✅ |
| Linux | ✅ |
| Windows | ✅ |

Requires **Cursor IDE** + **Node.js >= 18**.

---

## Troubleshooting

| Issue | Solution |
|---|---|
| Cannot sign in after install | Toggle BYOK OFF in sidebar panel, then sign in normally |
| Model not found | Add the model in the sidebar panel or edit `~/.ccursor/providers.json` |
| LLM 401/403/404 | Check API key and base URL in providers.json |
| macOS keychain prompt after re-sign | Enter your password and choose **Always Allow** for *Cursor Safe Storage* |

---

## License

The extension (`Cursor++/`) and the installer (`installer/`) are licensed under **AGPL-3.0-or-later**. See [LICENSE](LICENSE).
