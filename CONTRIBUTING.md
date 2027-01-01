# Contributing to Cursor++

Thanks for helping improve Cursor++. This project is a community fork built on top of [CometixSpace/CCursor](https://github.com/CometixSpace/CCursor); contributions of all sizes are welcome — bug reports, harness fixes, UI polish, documentation, and translations.

## Quick start for development

```bash
# Clone
git clone https://github.com/koding88/cursor-me.git
cd cursor-me

# Extension: build, type-check, lint, tests
cd CCursor/Cursor++
pnpm install
pnpm run check-types
pnpm run lint
npx vitest run

# Installer / settings UI tests
cd ../installer
npm install
node --test src/*.test.js

# Build the extension vsix + installer CLI
npm run build:all
```

Some Cursor++ tests load `@vscode/sqlite3` from a local Cursor installation. Point `CURSOR_APP_ROOT` at Cursor's `Resources/app` folder when running the full suite:

```bash
CURSOR_APP_ROOT="/Applications/Cursor.app/Contents/Resources/app" pnpm exec vitest run
```

## Project layout

- `CCursor/Cursor++/` — extension (Fastify/ConnectRPC local server, agent runtime, harness gateway/transports, providers, settings UI tests).
- `CCursor/installer/` — `ccursor` patcher CLI and injected settings UI (`src/agents-settings.js`).
- `docs/` — architecture notes, research, benchmark notes, screenshots, and the GitHub Pages landing page (`docs/index.html`).
- `research_notes/` — integration notes for each agent harness.

## Pull requests

1. Keep changes focused on one problem; avoid unrelated formatting churn.
2. Run the relevant checks above and describe what you ran in the PR.
3. For UI changes, include before/after screenshots (dark and light) and make sure keyboard/focus/ARIA behavior is preserved.
4. For harness changes, include the CLI/protocol version you tested and note anything not verified live.
5. By contributing, you agree your changes are licensed under **AGPL-3.0-or-later**, the same license as this repository.

## Commit messages

Use a conventional-style summary line, for example:

- `feat(harness): add ...`
- `fix(settings): ...`
- `docs: ...`
- `test: ...`

## Reporting bugs

Open an issue using the bug report template and include:

- Cursor version and OS
- Cursor++ mode (BYOK on/off) and selected provider/model
- selected agent harness (Cursor Agent Harness, Claude Code, opencode, Codex, DeepSeek Harness, ZCode, CCursor)
- exact steps to reproduce and relevant Cursor++ log lines (remove API keys/tokens)

For security issues, do **not** open a public issue; follow [SECURITY.md](SECURITY.md).

## Code style

- TypeScript in the extension; keep to the existing ESLint rules (`pnpm run lint`).
- Settings UI script (`CCursor/installer/src/agents-settings.js`) is plain DOM/adopted stylesheet, no framework; use existing `--ccas-*` / Cursor native tokens.
- Never log API keys, gateway tokens, or prompt contents.

## Credits

This fork exists because of [CometixSpace/CCursor](https://github.com/CometixSpace/CCursor). Please keep upstream attribution intact when modifying the README or credits.
