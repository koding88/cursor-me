<div align="center">

<img src="CCursor/ccursor.png" width="88" alt="Cursor++ logo" />

# Cursor++

**Use your own models in Cursor, and choose which of seven agents runs them.**

[![License](https://img.shields.io/badge/license-AGPL--3.0--or--later-2ea043)](LICENSE)
[![Release](https://img.shields.io/github/v/release/koding88/cursor-me?display_name=tag&sort=semver&color=2ea043)](https://github.com/koding88/cursor-me/releases/latest)
[![Last commit](https://img.shields.io/github/last-commit/koding88/cursor-me?color=555)](https://github.com/koding88/cursor-me/commits/main)
[![Issues](https://img.shields.io/github/issues/koding88/cursor-me?color=555)](https://github.com/koding88/cursor-me/issues)
[![Built on CCursor](https://img.shields.io/badge/built%20on-CometixSpace%2FCCursor-555)](https://github.com/CometixSpace/CCursor)

[Website](https://koding88.github.io/cursor-me/) · [Install](#install) · [Agent harnesses](#agent-harnesses) · [Configuration](#configuration) · [Release notes](https://github.com/koding88/cursor-me/releases/latest) · [Credits](#credits)

<img src="docs/images/agent-harness/agent-harness-demo.gif" width="960" alt="A 24-second tour: choosing a harness, installing opencode from its card, the local gateway, an agent turn with a diff and a permission prompt, Web Tools, Auto-Review, providers and quota, and credits to CometixSpace." />

<sub>The settings screens are the real interface. The chat turn is an illustration, and the account data is an example. <a href="docs/images/agent-harness/agent-harness-demo-poster.png">Still image</a></sub>

</div>

## What it does

Cursor++ runs a bring-your-own-key (BYOK) server inside Cursor, on your machine. Chat and agent requests go to the providers you set up: Anthropic, OpenAI, Google Gemini, Ollama Cloud, a Claude or ChatGPT subscription, or any OpenAI-compatible endpoint. Cursor's chat, tool cards and checkpoints keep working.

You also choose the agent *harness*, the program that plans, calls tools and edits files. Use Cursor's own, or run Claude Code, opencode, Codex, DeepSeek Harness, ZCode or CCursor in the same chat.

This project is a fork of [**CCursor by CometixSpace**](https://github.com/CometixSpace/CCursor), which created the server, the patcher and the settings panel. See [Credits](#credits).

## Agent harnesses

Open **Settings → Agents → Agent Harness** and pick one. If a CLI is missing, its card shows **Install**. If a newer version exists, it shows **Update**.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/settings/roster-light.png" />
  <img src="docs/images/settings/roster-dark.png" width="760" alt="Agent Harness settings. Cursor Agent Harness is selected; Claude Code, opencode, Codex, DeepSeek Harness, ZCode and CCursor are listed below it with their versions." />
</picture>

| Harness | How Cursor++ runs it | What it can ask you | Instructions it reads |
|---|---|---|---|
| **Cursor Agent Harness** (default) | Cursor's official local harness | Cursor's own questions and permissions | Cursor rules, skills and memory |
| **Claude Code** | Claude Agent SDK with the `claude` CLI | Questions; allow, deny or always allow | CLAUDE.md, auto-memory, skills |
| **opencode** | `opencode serve --stdio` | Questions; allow once, always or reject | AGENTS.md, skills |
| **Codex** | `codex app-server`, JSON-RPC | Approvals and `request_user_input` | AGENTS.md, workspace skills |
| **DeepSeek Harness** | `dsh --profile sdk`, JSON-RPC and a bridge plugin | Questions; allow or deny | AGENTS.md, project skills |
| **ZCode** | `zcode app-server --stdio` | Questions, plan approval; allow once, always or deny | AGENTS.md, memory, skills |
| **CCursor** (legacy) | Loop built into the local server | Cursor's question cards | Cursor++ rules and skills |

All seven stream text and thinking, show tool cards, accept images with a vision model, resume their session and can be cancelled. The external five also receive Cursor's instructions and workspace context.

Good to know:

- The five external CLIs are separate projects and are not bundled. Cursor++ installs them into `~/.ccursor/harnesses/<id>`, or uses the copy on your `PATH`.
- Each external harness runs with its own home folder and config. It does not use the login of your other CLI tools.
- Not every action asks first. Codex, for example, runs commands inside its workspace sandbox without asking, and asks when it needs more.
- One-click install needs Node.js and npm on your `PATH`. ZCode's automatic install is macOS-only for now.

## Features

| | |
|---|---|
| **Chat** | Streaming text and thinking, tool cards with output and diffs, questions and permission prompts in Cursor's own cards, session resume, automatic summaries and checkpoints |
| **Vision** | Attached images and images the agent reads are sent on every route. Vision support on Ollama Cloud is detected for each model |
| **Providers & Quota** | Your endpoints and keys, Claude, ChatGPT and Ollama Cloud subscriptions, model sync, thinking level and context limit for each model |
| **Quota rings** | What is left on Claude, ChatGPT and Ollama Cloud, in the status bar |
| **Web Tools** | DuckDuckGo, Exa, Tavily, Brave Search, Jina, Firecrawl, Serper, Bocha and SearXNG, with parallel search and a live test. Pages are fetched with the built-in fetcher, Jina or Firecrawl |
| **Utility model** | A separate model for commit messages, branch names, tab titles and prompt hooks |
| **Auto-Review** | Choose the model that decides whether a tool action can run without asking |
| **MCP** | Tools are discovered as the agent works. Servers that need it can sign in with OAuth |
| **BYOK switch** | Return to Cursor's own service from the sidebar. Config changes apply without a restart |

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="docs/images/settings/web-tools-light.png" />
        <img src="docs/images/settings/web-tools-dark.png" alt="Web Tools settings with nine search providers, parallel search and a test field." />
      </picture>
      <br /><sub><b>Web Tools.</b> Turn providers on and test them before you save.</sub>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="docs/images/settings/status-quota-light.png" />
        <img src="docs/images/settings/status-quota-dark.png" alt="Quota rings in the status bar, with the Claude session and weekly usage open above them." />
      </picture>
      <br /><sub><b>Quota rings.</b> Hover for details, click to refresh. Example data.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="docs/images/settings/auto-review-light.png" />
        <img src="docs/images/settings/auto-review-dark.png" alt="Auto-Review settings with a classifier model menu and an endpoint field." />
      </picture>
      <br /><sub><b>Auto-Review.</b> The model that clears routine tool actions.</sub>
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="docs/images/settings/utility-model-light.png" />
        <img src="docs/images/settings/utility-model-dark.png" alt="Utility Model settings with Haiku 5.5 configured." />
      </picture>
      <br /><sub><b>Utility model.</b> A small model for small jobs. The <a href="docs/images/settings/providers-quota-dark.png">Providers &amp; Quota page</a> is here too.</sub>
    </td>
  </tr>
</table>

## How it works

![Three routes: built-in harnesses go through the local server to your provider; external harnesses also pass through the agent CLI and the model gateway; with BYOK off, requests go to Cursor's servers.](docs/images/readme/01-request-path.svg)

1. The installer patches Cursor so that its requests reach a server on `127.0.0.1:39831`, which runs inside Cursor's extension host.
2. The server answers with the model you selected, through Cursor Agent Harness, CCursor or an external CLI.
3. An external CLI calls its model through a local gateway that speaks Anthropic Messages, OpenAI Chat Completions and OpenAI Responses. Each run gets its own token, which stops working when the turn ends.

With BYOK off, requests go to Cursor's servers as usual.

## Install

You can download a pre-patched Windows or Linux app, or build from source and patch your own copy of Cursor. macOS builds stay local: build the DMG yourself.

### Pre-built Windows and Linux builds

The [latest release](https://github.com/koding88/cursor-me/releases/latest) attaches builds of the current Cursor stable release, already patched with Cursor++:

| Asset | Use |
|---|---|
| `GrokBuild-BYOK-*-win32-x64-cursor-*.zip` | Windows x64: extract the zip and run `Cursor.exe` (or `Grok Build.exe`). |
| `GrokBuild-BYOK-*-linux-x64-cursor-*.tar.gz` | Linux x64: `tar -xzf GrokBuild-BYOK-*-linux-x64-*.tar.gz -C ~/cursor-byok && ~/cursor-byok/AppRun` |
| `cursor2plus-*.vsix` | The extension on its own. |
| `ccursor-*.tgz` | The `ccursor` installer CLI: `npx ./ccursor-*.tgz install` |
| `SHA256SUMS` | Checksums for the assets: `sha256sum -c SHA256SUMS` |

Windows and Linux builds are produced by the release workflow from Cursor's official download endpoint. No macOS binary is attached; use the source install below.

### Build from source

**You need** [Cursor](https://cursor.com), [Node.js](https://nodejs.org) 22 or newer, and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/koding88/cursor-me.git
cd cursor-me
pnpm --dir CCursor/Cursor++ install
```

#### macOS: patch Cursor

```bash
./scripts/install.sh "/Applications/Cursor.app"
```

The first run builds the extension and the installer. The script then backs up and patches the app, and signs it again for your machine. Restart Cursor when it finishes. macOS may ask for the *Cursor Safe Storage* keychain: enter your password and choose **Always Allow**.

#### macOS: package a DMG

Optional. `build-dmg.sh` wraps an app that is **already patched**, so run the step above first:

```bash
./scripts/build-dmg.sh "/Applications/Cursor.app" release/Cursor-BYOK.dmg
```

The DMG stays in `release/`, which git ignores. Without arguments, the script looks for `downloads/Grok Build.app` and writes `release/GrokBuild-BYOK.dmg`. That app is not part of this repository.

#### Linux and Windows: patch your own Cursor

Prefer the pre-built app? Skip this section. To patch your own Cursor install, build the patcher and run it directly:

```bash
cd CCursor/installer
npm install
npm run build:all
node dist/cli.cjs install
```

It looks in the usual install folders. For any other location, set `CCURSOR_CURSOR_ROOT` to Cursor's `resources/app` folder.

### First run

1. Open **Cursor++** in the sidebar.
2. Add a provider and its models, or connect a Claude, ChatGPT or Ollama Cloud subscription.
3. Turn **BYOK** on.
4. Choose an agent in **Settings → Agents → Agent Harness**, then chat as usual.

### Uninstall

```bash
./scripts/install.sh --uninstall                      # macOS
node CCursor/installer/dist/cli.cjs uninstall         # Linux and Windows
```

This restores the files that were backed up during install.

## Configuration

The settings pages write to `~/.ccursor/`. You can also edit the files yourself.

| Path | What it holds |
|---|---|
| `providers.json` | Endpoints, API keys and models |
| `routes.json` | BYOK switch, selected harness and redirect list |
| `web-tools.json` | Search and fetch providers |
| `utility-model.json`, `auto-review-model.json`, `default-model.json` | Model choices for each job |
| `cursor.db` | Conversations (SQLite) |
| `harnesses/` | Installed CLIs, their home folders and sessions |

`providers.json` contains your API keys, so do not commit or share it.

<details>
<summary>Example <code>providers.json</code></summary>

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
          "id": "claude-opus-5-6",
          "apiModel": "claude-opus-5-6",
          "displayName": "Claude Opus 5.6",
          "thinking": true,
          "thinkingLevel": "medium",
          "supportsImages": true,
          "contextTokenLimit": 200000,
          "defaultOn": true
        }
      ]
    }
  ]
}
```

</details>

## Platform support

| Platform | Patcher | Pre-built app | External harnesses |
|---|---|---|---|
| macOS, Apple silicon and Intel | Supported and tested here | Build the DMG locally | Tested here |
| Linux x64 | Supported | Release tar.gz | Install / Update from Settings |
| Windows x64 | Supported | Release zip | Install / Update from Settings (Node.js and npm on `PATH`; ZCode auto-install is macOS-only) |

## Troubleshooting

| Problem | What to do |
|---|---|
| You cannot sign in to Cursor after installing | Turn BYOK off in the sidebar, then sign in |
| Model not found | Add it in the Cursor++ sidebar or in `providers.json` |
| 401, 403 or 404 from a provider | Check the API key and base URL |
| A harness shows **Not installed** | Select **Install** on its card. Node.js and npm must be on your `PATH` |
| A harness stops responding | Cancel the turn and send it again. **Cursor++: Open Log File** in the command palette shows what happened |
| `build-dmg.sh` reports `app bundle not found` | Pass the path of an app you have already patched |
| macOS asks for your keychain after patching | Enter your password and choose **Always Allow** for *Cursor Safe Storage* |

## Development

```
cursor-me/
├── CCursor/
│   ├── Cursor++/        extension: local server, agent runtime, harnesses, gateway, sidebar
│   └── installer/       patcher CLI and the settings pages it adds to Cursor
├── scripts/             install.sh and build-dmg.sh
├── docs/                website, architecture notes and images
└── research_notes/      upstream and harness research
```

```bash
# Extension
cd CCursor/Cursor++
pnpm run check-types
pnpm run lint
npx vitest run

# Installer and settings pages (from the repository root)
cd CCursor/installer
node --test src/*.test.js
npm run build:all
```

Some extension tests need a local Cursor; [CONTRIBUTING.md](CONTRIBUTING.md) explains how to point to it. For background, read [how Cursor++ works](docs/ccursor-cach-hoat-dong.md), the [harness architecture](docs/agent-harness-byok-chi-tiet.md) and the [harness benchmark](docs/benchmark-agent-harness-opus-56.md). These three are in Vietnamese.

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md) first, and report security problems privately as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credits

> ### Built on CCursor by CometixSpace
>
> Cursor++ was created by **CometixSpace** and contributors and released under AGPL-3.0-or-later. The local server, the patcher, the agent runtime and the settings panel all began in their project. Thank you for building it and sharing it.
>
> **<https://github.com/CometixSpace/CCursor>**

This repository is maintained separately by koding88 and contributors. It adds the harness roster, the model gateway and transports, vision fixes and the new settings pages. It is not the original project.

Cursor++ works with these tools but does not redistribute them. Thank you to their authors: [Claude Code](https://github.com/anthropics/claude-code) (Anthropic), [opencode](https://opencode.ai), [Codex](https://github.com/openai/codex) (OpenAI), [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DeepSeek AI), [ZCode](https://github.com/zai-org/ZCode) (Z.ai) and [Cursor](https://cursor.com). The full list is in [CREDITS.md](CREDITS.md).

## License

[AGPL-3.0-or-later](LICENSE), inherited from CCursor. Changes made here use the same license.
