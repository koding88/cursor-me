/** What an opencode process is started with: the gateway as its only model, and the workspace's own guidance. */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { commonBinDirs } from '../harnessBinary'

export const OPENCODE_MODEL = { providerID: 'cursorpp', id: 'byok' }

/** Windows programs do not start without the last three. */
const INHERITED_ENV = ['TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL', 'SystemRoot', 'ComSpec', 'PATHEXT']

export function opencodeProviders(baseURL: string, apiKey: string): Record<string, unknown> {
  return {
    [OPENCODE_MODEL.providerID]: {
      name: 'Cursor++',
      package: '@opencode/ai/providers/openai-compatible',
      settings: { baseURL, apiKey },
      models: {
        [OPENCODE_MODEL.id]: {
          name: 'Cursor++ BYOK',
          // Without "image", opencode replaces attached images with an error text.
          capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
          limit: { context: 200000, output: 32000 },
        },
      },
    },
  }
}

/** The workspace and its parents up to the repository root, nearest first. Never the user's home. */
function projectDirs(cwd: string): string[] {
  const dirs: string[] = []
  const home = homedir()
  for (let dir = resolve(cwd); dir !== home; dir = dirname(dir)) {
    dirs.push(dir)
    if (existsSync(join(dir, '.git')))
      return dirs
    if (dirname(dir) === dir)
      break
  }
  return dirs.slice(0, 1)
}

/**
 * The project's instruction files and skills, listed explicitly.
 *
 * opencode's own project discovery walks up to the filesystem root, so for a workspace below the
 * user's home it would also load their global ~/.claude, ~/.agents and ~/.opencode. It is switched
 * off (OPENCODE_DISABLE_PROJECT_CONFIG) and replaced by this. Order follows opencode: nearest
 * instructions first, and the last skill source wins.
 */
export function projectGuidance(cwd: string): { instructions: string[], skills: string[] } {
  const dirs = projectDirs(cwd)
  const instructions = dirs.flatMap((dir) => {
    const file = ['AGENTS.md', 'CLAUDE.md'].map(name => join(dir, name)).find(existsSync)
    return file ? [file] : []
  })
  const skills = ['.claude', '.agents', '.opencode']
    .flatMap(name => [...dirs].reverse().map(dir => join(dir, name, 'skills')))
    .filter(existsSync)
  return { instructions, skills }
}

export function opencodeEnv(bin: string, home: string, configPath: string, password: string): Record<string, string> {
  const env: Record<string, string> = {
    // A GUI-launched Cursor has a minimal PATH.
    PATH: [...new Set([...(process.env.PATH ?? '').split(delimiter), dirname(bin), ...commonBinDirs()])].filter(Boolean).join(delimiter),
    HOME: home,
    SHELL: '/bin/sh',
    TERM: 'dumb',
    NO_COLOR: '1',
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    OPENCODE_CONFIG: configPath,
    // The server drops it from its own environment, so the shells it starts do not see it.
    OPENCODE_PASSWORD: password,
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
  }
  for (const name of INHERITED_ENV) {
    const value = process.env[name]
    if (value)
      env[name] = value
  }
  return env
}
