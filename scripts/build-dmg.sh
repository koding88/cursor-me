#!/usr/bin/env bash
#
# build-dmg.sh — package a ready-to-run, pre-patched app into a drag-to-install DMG (macOS).
#
# Usage:
#   ./scripts/build-dmg.sh [path/to/App.app] [output.dmg]
#
# Defaults:
#   app    : downloads/Grok Build.app   (the pre-patched bundle in this repo)
#   output : release/GrokBuild-BYOK.dmg
#
# The DMG contains the app plus an /Applications symlink, so the user just drags it across.
# The extension is already embedded in the app; no installer step is needed on the target machine.
#
set -euo pipefail

if [[ "$(uname)" != "Darwin" ]]; then
  echo "error: DMG packaging requires macOS (hdiutil)." >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_PATH="${1:-$REPO_ROOT/downloads/Grok Build.app}"
OUT_DMG="${2:-$REPO_ROOT/release/GrokBuild-BYOK.dmg}"
VOL_NAME="GrokBuild BYOK"

if [[ ! -d "$APP_PATH" ]]; then
  echo "error: app bundle not found: $APP_PATH" >&2
  exit 1
fi

command -v hdiutil >/dev/null 2>&1 || { echo "error: hdiutil not found" >&2; exit 1; }

mkdir -p "$(dirname "$OUT_DMG")"
rm -f "$OUT_DMG"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

echo "[dmg] staging app…"
cp -R "$APP_PATH" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

echo "[dmg] creating compressed image…"
hdiutil create \
  -volname "$VOL_NAME" \
  -srcfolder "$STAGE" \
  -fs HFS+ \
  -format UDZO \
  -imagekey zlib-level=9 \
  -ov \
  "$OUT_DMG" >/dev/null

SIZE="$(du -h "$OUT_DMG" | cut -f1)"
echo ""
echo "Done: $OUT_DMG ($SIZE)"
echo "Open it and drag the app into Applications."
