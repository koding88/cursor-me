/**
 * Where external harness CLIs live: names, runtime root and binary lookup.
 */
import type { HarnessMode } from '../../data/defaults'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import process from 'node:process'

export type ExternalHarnessMode = Exclude<HarnessMode, 'cursor' | 'ccursor'>

const COMMANDS: Record<ExternalHarnessMode, string> = {
  'claude-code': 'claude',
  'opencode': 'opencode',
  'codex': 'codex',
  'deepseek': 'dsh',
  'zcode': 'zcode',
}

export function isExternalHarnessMode(mode: HarnessMode): mode is ExternalHarnessMode {
  return mode !== 'cursor' && mode !== 'ccursor'
}

/** Managed CLIs plus everything a run persists: per-harness homes, sessions.json, attachments. */
export function harnessRuntimeRoot(): string {
  return process.env.CCURSOR_HARNESS_RUNTIME_DIR || join(homedir(), '.ccursor', 'harnesses')
}

export function commonBinDirs(): string[] {
  const home = homedir()
  return [
    join(home, '.local', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  }
  catch {
    return false
  }
}

/** Lookup order: bundled with the app, managed runtime root, PATH, common install dirs. */
export function resolveHarnessBinary(mode: ExternalHarnessMode): string | null {
  const command = COMMANDS[mode]
  const names = process.platform === 'win32' ? [`${command}.exe`, command] : [command]
  const bundledRoot = process.env.CCURSOR_BUNDLED_HARNESSES_DIR
  const dirs = [
    ...(bundledRoot ? [join(bundledRoot, mode, 'bin')] : []),
    join(harnessRuntimeRoot(), mode, 'bin'),
    // Relative PATH entries would resolve against the server's own cwd.
    ...(process.env.PATH ?? '').split(delimiter).filter(dir => isAbsolute(dir)),
    ...commonBinDirs(),
  ]
  for (const dir of new Set(dirs)) {
    for (const name of names) {
      const bin = join(dir, name)
      if (isExecutableFile(bin))
        return bin
    }
  }
  return null
}
