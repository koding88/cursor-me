# Credits & Acknowledgements

## Upstream: Cursor++ (CCursor) by CometixSpace

This repository is an enhanced derivative of **Cursor++ / CCursor**, originally created by **CometixSpace** and contributors:

- Repository: <https://github.com/CometixSpace/CCursor>
- Author: **CometixSpace**
- License: **AGPL-3.0-or-later**

Cursor++ established the foundation this project builds on:

- the local BYOK server running inside Cursor's extension host;
- the installer/patcher CLI (`ccursor`) that embeds the extension and applies reversible patches;
- the Cursor++ agent runtime, tool catalog, providers, quota readers and sidebar/settings panel;
- the original `cursor2plus` extension identity and architecture.

**Thank you, CometixSpace and Cursor++ contributors.** Your work made this fork possible. The seven-harness Agent Harness roster, local model gateway, harness transports, vision fixes, custom settings UI and other changes in this repository are maintained separately by `koding88` and contributors; they are not the original upstream project.

## External agent harnesses

Cursor++ integrates with the following open-source or vendor-maintained tools at runtime. They are **not bundled or redistributed** in this repository or in the DMG; they are installed on demand by the user into `~/.ccursor/harnesses/<id>` or detected from `PATH`. Thanks to their authors and maintainers:

- **Claude Code / Claude Agent SDK** — Anthropic — <https://github.com/anthropics/claude-code>
- **opencode** — opencode authors and contributors — <https://opencode.ai>
- **Codex** — OpenAI — <https://github.com/openai/codex>
- **DeepSeek Harness (`dsh`)** — DeepSeek AI — <https://github.com/deepseek-ai/deepseek-harness>
- **ZCode** — Z.ai / Zhipu AI — <https://github.com/zai-org/ZCode>

Each harness remains subject to its own license and terms. Cursor++ only launches the user's installed CLI and connects it to the local model gateway.

## Other thanks

- **Cursor** — for the IDE that Cursor++ augments.
- The open-source libraries used by Cursor++ (`fastify`, `@connectrpc/connect`, `@anthropic-ai/sdk`, `openai`, `@google/genai`, `@anthropic-ai/claude-agent-sdk`, `zod`, `esbuild`, `fflate`, and others) and their maintainers.

## License

This repository, including modifications made here, is licensed under **AGPL-3.0-or-later**, inherited from upstream Cursor++ (CometixSpace). See [`LICENSE`](LICENSE) (and [`CCursor/LICENSE`](CCursor/LICENSE)) for the full license text.
