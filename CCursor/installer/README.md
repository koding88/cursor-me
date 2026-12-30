# ccursor

Cursor++ BYOK Installer — Bring Your Own Key for Cursor IDE.

Applies the renderer/host patches to a Cursor install and embeds the Cursor++ extension.

## Build

```bash
npm run build:all   # builds the extension vsix + the CLI (dist/cli.cjs)
```

## Install

```bash
node dist/cli.cjs install     # patch + embed extension (set CCURSOR_CURSOR_ROOT to target a specific app)
```

## Uninstall

```bash
node dist/cli.cjs uninstall
```

## Status

```bash
node dist/cli.cjs status
```
