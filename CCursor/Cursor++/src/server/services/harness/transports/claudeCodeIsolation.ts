/**
 * Keeps the user's own ~/.claude out of a run.
 *
 * CLAUDE_CONFIG_DIR and HOME already move it, but Claude Code also collects `.claude` folders from every
 * parent of the workspace, and with HOME moved it no longer knows that the one in the real home is not a
 * project's. So for workspaces under the home directory everything in there is switched off by name.
 */
import type { Dirent } from 'node:fs'
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, sep } from 'node:path'

export interface ClaudeIsolation {
  settingSources: Array<'project' | 'local'>
  claudeMdExcludes: string[]
  skillOverrides: Record<string, 'off'>
  /** Permission rules that hide agents. */
  deny: string[]
}

function realPath(path: string): string {
  try {
    return realpathSync(path)
  }
  catch {
    return path
  }
}

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(entry => !entry.name.startsWith('.'))
  }
  catch {
    return []
  }
}

function markdownFiles(dir: string): string[] {
  return entries(dir).flatMap(entry => entry.isDirectory()
    ? markdownFiles(join(dir, entry.name))
    : entry.name.endsWith('.md') ? [join(dir, entry.name)] : [])
}

/** Skills are known by their folder, commands by their path (`git/sync.md` is `git:sync`). */
function skillNames(claudeDir: string): string[] {
  const commands = join(claudeDir, 'commands')
  return [
    ...entries(join(claudeDir, 'skills')).map(entry => entry.name),
    ...markdownFiles(commands).map(file => relative(commands, file).slice(0, -'.md'.length).split(sep).join(':')),
  ]
}

function agentNames(claudeDir: string): string[] {
  return markdownFiles(join(claudeDir, 'agents')).map((file) => {
    try {
      const name = /^name:(.+)$/m.exec(readFileSync(file, 'utf8'))?.[1].trim().replace(/^(['"])(.*)\1$/, '$2')
      return name || basename(file, '.md')
    }
    catch {
      return basename(file, '.md')
    }
  })
}

const escapeGlob = (path: string): string => path.split(sep).join('/').replace(/[()[\]{}*?!+@]/g, '\\$&')

export function isolateFromUserConfig(workspace: string, userHome = homedir()): ClaudeIsolation {
  const cwd = realPath(workspace)
  const home = realPath(userHome)
  const result: ClaudeIsolation = { settingSources: ['project', 'local'], claudeMdExcludes: [], skillOverrides: {}, deny: [] }
  // Without a workspace the run happens in the home directory, whose project settings are the user's own.
  if (cwd === home)
    return { ...result, settingSources: [] }
  if (!cwd.startsWith(home.endsWith(sep) ? home : home + sep))
    return result

  const userDir = join(home, '.claude')
  result.claudeMdExcludes = [...new Set([userDir, join(userHome, '.claude')])].map(dir => `${escapeGlob(dir)}/**`)
  // A project may have its own skill or agent of the same name, which then wins.
  const projectSkills = new Set<string>()
  const projectAgents = new Set<string>()
  for (let dir = cwd; dir !== home; dir = dirname(dir)) {
    skillNames(join(dir, '.claude')).forEach(name => projectSkills.add(name))
    agentNames(join(dir, '.claude')).forEach(name => projectAgents.add(name))
  }
  for (const name of skillNames(userDir)) {
    if (!projectSkills.has(name))
      result.skillOverrides[name] = 'off'
  }
  result.deny = agentNames(userDir).filter(name => !projectAgents.has(name)).map(name => `Agent(${name})`)
  return result
}
