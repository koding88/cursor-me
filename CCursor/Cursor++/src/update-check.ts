/**
 * Update check — disabled.
 *
 * This build ships from a local repository, not an npm registry, so there is no upstream
 * version to poll. The exported functions are kept as no-ops so the extension activation flow
 * stays unchanged; update by rebuilding and re-running the installer.
 */
import type * as vscode from 'vscode'

export function startUpdateCheck(_state: vscode.Memento, _log?: (msg: string) => void): void {}

export function stopUpdateCheck(): void {}
