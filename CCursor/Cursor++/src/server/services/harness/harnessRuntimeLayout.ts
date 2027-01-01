/**
 * On-disk layout of the managed external harnesses, shared by the catalog and the installer.
 *
 *   <root>/<mode>/bin/<command>       executable wrapper, the path other code runs
 *   <root>/<mode>/npm | cli           the installed files (npm packages | zcode.cjs)
 *   <root>/<mode>/.harness-meta.json  what was installed, and when
 *
 * Anything else under <root>/<mode> (sessions, config) belongs to the harness and is never touched.
 */
import type { ExternalHarnessMode } from './harnessVersions'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

export const HARNESS_COMMANDS: Record<ExternalHarnessMode, string> = {
  'claude-code': 'claude',
  'opencode': 'opencode',
  'codex': 'codex',
  'deepseek': 'dsh',
  'zcode': 'zcode',
}

export interface ManagedHarnessMeta {
  version: string | null
  /** zcode only: the CLI's own version, which is numbered separately from the ZCode release. */
  cliVersion?: string | null
  installedAt: string
}

export function managedRuntimeRoot(): string {
  return process.env.CCURSOR_HARNESS_RUNTIME_DIR || join(homedir(), '.ccursor', 'harnesses')
}

export function managedMetaPath(mode: ExternalHarnessMode, runtimeRoot: string): string {
  return join(runtimeRoot, mode, '.harness-meta.json')
}

/** null when the harness was not installed by Cursor++, or the file is unreadable. */
export function getManagedMeta(mode: ExternalHarnessMode, runtimeRoot: string = managedRuntimeRoot()): ManagedHarnessMeta | null {
  try {
    const meta = JSON.parse(readFileSync(managedMetaPath(mode, runtimeRoot), 'utf8')) as ManagedHarnessMeta | null
    return meta && typeof meta === 'object' ? meta : null
  }
  catch {
    return null
  }
}

export function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  }
  catch {
    return false
  }
}
