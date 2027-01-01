# Support

Need help with Cursor++? Start here before opening an issue.

## Read first

- [README](README.md) — features, installation, usage, troubleshooting
- [Agent harness guide](docs/agent-harness-byok-chi-tiet.md) — how the 7 harnesses, gateway and transports work
- [Architecture and internals](docs/ccursor-cach-hoat-dong.md)
- [Troubleshooting](README.md#troubleshooting)

## Getting help

- **Bug report:** [open an issue](https://github.com/koding88/cursor-me/issues/new/choose) with the bug report template. Include Cursor version, OS, selected harness, provider/model, steps to reproduce and sanitized Cursor++ log lines.
- **Feature request:** use the feature request template.
- **Security issue:** follow [SECURITY.md](SECURITY.md) — do not post it publicly.
- **Upstream Cursor++ questions:** see [CometixSpace/CCursor](https://github.com/CometixSpace/CCursor) for the original project.

## Common quick checks

- **Harness shows "Not installed":** click **Install** on the harness card in **Settings → Agents**; make sure `node`/`npm` is on `PATH`.
- **A harness hangs or asks for permission:** check the Cursor++ log and answer the permission/question card; cancel the turn and retry if needed.
- **Image not seen by the model:** select a vision-capable model, refresh providers/models in the Cursor++ panel, and check the provider stream log line shows `images` ≥ 1.
- **401/403/404:** verify the provider API key, base URL and model id in `~/.ccursor/providers.json`.
- **macOS keychain prompt after re-sign:** enter your password and choose **Always Allow** for *Cursor Safe Storage*.

When reporting, never paste API keys, OAuth tokens, gateway tokens or private prompts.
