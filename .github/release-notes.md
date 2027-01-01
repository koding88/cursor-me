# Cursor++ — Windows and Linux builds

Pre-patched Cursor **3.37.16** builds with **Cursor++ BYOK 0.0.21** and its seven agent harnesses, plus the extension and installer packages for other setups.

## Assets

| File | What it is |
|---|---|
| `GrokBuild-BYOK-0.0.21-win32-x64-cursor-3.37.16.zip` | Cursor for Windows x64, already patched with Cursor++, ready to extract and run |
| `GrokBuild-BYOK-0.0.21-linux-x64-cursor-3.37.16.tar.gz` | Cursor for Linux x64, already patched with Cursor++; extract and run `./AppRun` |
| `cursor2plus-0.0.21.vsix` | The Cursor++ extension on its own |
| `ccursor-0.0.21.tgz` | The `ccursor` installer CLI (Node.js), for patching your own Cursor install |
| `SHA256SUMS` | SHA-256 checksums for every asset |

## Install from the pre-patched builds

**Windows**

1. Extract the zip to a folder you can write to.
2. Run `Cursor.exe` (or `Grok Build.exe`) from that folder.
3. Open **Cursor++** in the sidebar, add your provider and key, and turn **BYOK** on.
4. Choose an agent in **Settings → Agents → Agent Harness**.

**Linux**

```bash
tar -xzf GrokBuild-BYOK-*-linux-x64-*.tar.gz -C ~/cursor-byok
~/cursor-byok/AppRun
```

You can also patch your own Cursor install on any OS with the installer CLI:

```bash
npm install -g ./ccursor-*.tgz
# or run directly: npx ./ccursor-*.tgz install
ccursor install
```

macOS: there is no macOS binary in this release. Patch your own Cursor with `./scripts/install.sh` or build a local DMG with `./scripts/build-dmg.sh` from the source repository — see the README.

## Verify

```bash
sha256sum -c SHA256SUMS
```

## Notes

- The builds wrap the current Cursor stable release from Cursor's official download endpoint. Cursor++ patches are applied on the build runner; external agent CLIs (Claude Code, opencode, Codex, DeepSeek Harness, ZCode) are not bundled and are installed on demand from **Settings → Agents**.
- On Windows, automatic harness install works with Node.js and npm on `PATH`; ZCode automatic install is macOS-only for now.
- The pre-patched builds are not code-signed by Cursor's publisher. On macOS use the source installer; on Windows/Linux the archive runs as a portable app.

## Credits

Built on **Cursor++ (CCursor)** by **CometixSpace** — <https://github.com/CometixSpace/CCursor> — thank you. Licensed AGPL-3.0-or-later. External harnesses remain projects of their respective authors.
