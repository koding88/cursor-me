#!/usr/bin/env bash
#
# install.sh — patch an existing Cursor install with the Cursor++ BYOK extension.
#
# Usage:
#   ./scripts/install.sh [path/to/Cursor.app]     # install (default: /Applications/Cursor.app)
#   ./scripts/install.sh --uninstall [path]        # restore the original Cursor
#
# What it does:
#   1. builds the installer + extension vsix if they are missing
#   2. runs the ccursor patcher (renderer/host patches + embeds the extension)
#   3. re-signs the app ad-hoc on macOS so Gatekeeper still launches it
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CCURSOR_DIR="$REPO_ROOT/CCursor"
INSTALLER_DIR="$CCURSOR_DIR/installer"
CLI="$INSTALLER_DIR/dist/cli.cjs"

ACTION="install"
APP_PATH=""
for arg in "$@"; do
  case "$arg" in
    --uninstall|uninstall) ACTION="uninstall" ;;
    --install|install)     ACTION="install" ;;
    -*)                    echo "Unknown option: $arg" >&2; exit 2 ;;
    *)                     APP_PATH="$arg" ;;
  esac
done

if [[ -z "$APP_PATH" ]]; then
  APP_PATH="/Applications/Cursor.app"
fi

# Resolve the app bundle and its Resources/app root.
if [[ ! -d "$APP_PATH" ]]; then
  echo "error: Cursor app not found at: $APP_PATH" >&2
  echo "       pass the path explicitly, e.g. ./scripts/install.sh \"/Applications/Cursor.app\"" >&2
  exit 1
fi
RES_APP="$APP_PATH/Contents/Resources/app"
if [[ ! -d "$RES_APP" ]]; then
  echo "error: not a Cursor app bundle (missing Contents/Resources/app): $APP_PATH" >&2
  exit 1
fi

command -v node >/dev/null 2>&1 || { echo "error: node is required (Node.js >= 18)" >&2; exit 1; }

# Build the CLI + extension vsix on first run.
if [[ ! -f "$CLI" || ! -d "$INSTALLER_DIR/vsix" || -z "$(ls -A "$INSTALLER_DIR/vsix"/*.vsix 2>/dev/null)" ]]; then
  echo "[install] building installer + extension (first run)…"
  ( cd "$INSTALLER_DIR" && npm install --silent && npm run build:all )
fi

echo "[install] target: $APP_PATH"
CCURSOR_CURSOR_ROOT="$RES_APP" node "$CLI" "$ACTION"

# macOS: ad-hoc re-sign so the modified bundle still launches.
if [[ "$(uname)" == "Darwin" ]]; then
  echo "[install] re-signing app bundle (ad-hoc)…"
  codesign --force --sign - --preserve-metadata=entitlements "$APP_PATH" >/dev/null 2>&1 || true
  codesign --verify --deep --strict "$APP_PATH" >/dev/null 2>&1 \
    && echo "[install] signature verified" \
    || echo "[install] warning: signature verification failed (app may still run)"
fi

echo ""
if [[ "$ACTION" == "install" ]]; then
  echo "Done. Restart Cursor, then open the Cursor++ sidebar to configure providers."
  if [[ "$(uname)" == "Darwin" ]]; then
    echo "On first launch macOS may ask for the 'Cursor Safe Storage' keychain —"
    echo "enter your password and choose Always Allow."
  fi
else
  echo "Done. The original Cursor has been restored."
fi
