import type { CloudCredentialStatus } from '../config/credentialsStore'
/**
 * Claude Agent (Claude Code CLI) discovery: local executable, login status, and models.
 * Uses the Claude Code CLI/SDK installed on the machine; no API key required.
 */
import { execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export const CLAUDE_AGENT_ENTRY_ID = 'cloud-claude-agent'
export const CLAUDE_AGENT_NAME = 'Claude Agent (Claude Code)'
export const CLAUDE_AGENT_MIN_VERSION = '2.1.248'

export interface ClaudeAuthStatus extends CloudCredentialStatus {
  installed: boolean
  version?: string
  authMethod?: string
  subscriptionType?: string
  planTier?: string
  error?: string
}

export interface ClaudeProbeModel {
  value: string
  resolvedModel?: string
  displayName?: string
  description?: string
  supportedEffortLevels?: string[]
  supportsAdaptiveThinking?: boolean
  supportsThinkingOff?: boolean
  supportsFastMode?: boolean
}

export interface ClaudeProbeResult {
  executable: string
  version: string
  account: {
    email?: string
    organization?: string
    subscriptionType?: string
    apiProvider?: string
  }
  models: ClaudeProbeModel[]
}

let statusCache: { at: number, status: ClaudeAuthStatus } | null = null
const STATUS_CACHE_MS = 10_000

function isExecutableFile(path: string): boolean {
  try {
    if (!existsSync(path) || !statSync(path).isFile())
      return false
    accessSync(path, constants.X_OK)
    return true
  }
  catch {
    return false
  }
}

export function findClaudeExecutable(): string | undefined {
  const envPath = process.env.CLAUDE_CODE_PATH
  if (envPath && isExecutableFile(envPath))
    return envPath
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude.bat', 'claude'] : ['claude']
  const dirs = (process.env.PATH || '').split(delimiter).filter(Boolean)
  const home = homedir()
  const extra = [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  for (const dir of [...dirs, ...extra]) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (isExecutableFile(candidate))
        return candidate
    }
  }
  const fallback = join(home, '.local', 'bin', 'claude')
  return isExecutableFile(fallback) ? fallback : undefined
}

export function compareVersions(current: string, minimum: string): boolean {
  const parse = (value: string) => value.split(/[-+]/)[0].split('.').map(n => Number(n) || 0)
  const a = parse(current)
  const b = parse(minimum)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    if (av !== bv)
      return av > bv
  }
  return true
}

function readAuthStatus(executable: string): Record<string, any> | undefined {
  try {
    const raw = execFileSync(executable, ['auth', 'status', '--json'], {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(raw)
  }
  catch {
    try {
      const raw = execFileSync(executable, ['auth', 'status'], {
        encoding: 'utf-8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return JSON.parse(raw)
    }
    catch {
      return undefined
    }
  }
}

function readVersion(executable: string): string | undefined {
  try {
    const raw = execFileSync(executable, ['--version'], {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const match = /(\d+\.\d+\.\d+)/.exec(raw)
    return match?.[1]
  }
  catch {
    return undefined
  }
}

export function getClaudeAgentStatus(force = false): ClaudeAuthStatus {
  if (!force && statusCache && Date.now() - statusCache.at < STATUS_CACHE_MS)
    return statusCache.status
  const executable = findClaudeExecutable()
  if (!executable) {
    const status: ClaudeAuthStatus = {
      connected: false,
      installed: false,
      error: 'Claude Code CLI is not installed. Install it, then run `claude auth login`.',
    }
    statusCache = { at: Date.now(), status }
    return status
  }
  const version = readVersion(executable)
  if (version && !compareVersions(version, CLAUDE_AGENT_MIN_VERSION)) {
    const status: ClaudeAuthStatus = {
      connected: false,
      installed: true,
      version,
      error: `Claude Code ${version} is too old; ${CLAUDE_AGENT_MIN_VERSION} or later is required. Run \`claude update\`.`,
    }
    statusCache = { at: Date.now(), status }
    return status
  }
  const auth = readAuthStatus(executable)
  if (!auth || auth.loggedIn !== true) {
    const status: ClaudeAuthStatus = {
      connected: false,
      installed: true,
      ...(version ? { version } : {}),
      error: auth?.loggedIn === false
        ? 'Claude Code is not logged in. Run `claude auth login` in a terminal.'
        : 'Could not read Claude Code login status. Run `claude auth status`.',
    }
    statusCache = { at: Date.now(), status }
    return status
  }
  const status: ClaudeAuthStatus = {
    connected: true,
    installed: true,
    ...(version ? { version } : {}),
    authMethod: typeof auth.authMethod === 'string' ? auth.authMethod : undefined,
    subscriptionType: typeof auth.subscriptionType === 'string' ? auth.subscriptionType : undefined,
    planTier: typeof auth.planTier === 'string' ? auth.planTier : undefined,
    account: {
      ...(typeof auth.email === 'string' ? { email: auth.email } : {}),
      ...(typeof auth.orgName === 'string' ? { name: auth.orgName } : {}),
      ...(typeof auth.subscriptionType === 'string' ? { login: auth.subscriptionType } : {}),
    },
    updatedAt: Date.now(),
    method: 'cli',
  }
  statusCache = { at: Date.now(), status }
  return status
}

export function clearClaudeAgentStatusCache(): void {
  statusCache = null
}

export function findExistingCwd(): string {
  try {
    if (existsSync(process.cwd()) && statSync(process.cwd()).isDirectory())
      return process.cwd()
  }
  catch {}
  return homedir()
}

export function claudeIsolationEnv(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ...process.env,
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTO_COMPACT: '1',
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: undefined,
    CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '0',
    ENABLE_TOOL_SEARCH: 'false',
    CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1',
    CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: '1',
    MAX_MCP_OUTPUT_TOKENS: '200000',
    CLAUDE_CODE_POLISHED_DEWDROP: 'drop',
    CLAUDE_CODE_ENTRYPOINT: 'cursor2plus',
    CLAUDE_CODE_DISABLE_ARTIFACT: '1',
    CLAUDE_CODE_SIMPLE: undefined,
    CLAUDE_CODE_EFFORT_LEVEL: undefined,
    MCP_TOOL_TIMEOUT: undefined,
    ...extra,
  }
}

export async function probeClaudeAgent(): Promise<ClaudeProbeResult> {
  const executable = findClaudeExecutable()
  if (!executable)
    throw new Error('Claude Code CLI is not installed. Install it, then run `claude auth login`.')
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const queue: any[] = []
  let wake: (() => void) | undefined
  let closed = false
  const input = {
    async* [Symbol.asyncIterator]() {
      while (true) {
        if (closed)
          return
        if (queue.length > 0) {
          yield queue.shift()
          continue
        }

        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    },
  }
  const stop = () => {
    closed = true
    wake?.()
  }
  const q = query({
    prompt: input,
    options: {
      pathToClaudeCodeExecutable: executable,
      cwd: findExistingCwd(),
      settingSources: [],
      settings: { disableAllHooks: true },
      settingsDelivery: 'argv',
      strictMcpConfig: true,
      skills: [],
      tools: [],
      permissionMode: 'dontAsk',
      allowedTools: [],
      persistSession: false,
      env: claudeIsolationEnv(),
    },
  })
  try {
    const init = await Promise.race([
      q.initializationResult(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('claude did not start within 30 seconds')), 30_000)),
    ])
    const version = init.claude_code_version || readVersion(executable) || ''
    if (version && !compareVersions(version, CLAUDE_AGENT_MIN_VERSION))
      throw new Error(`Claude Code ${version} is too old; ${CLAUDE_AGENT_MIN_VERSION} or later is required. Run \`claude update\`.`)
    return {
      executable,
      version,
      account: {
        ...(typeof init.account?.email === 'string' ? { email: init.account.email } : {}),
        ...(typeof init.account?.organization === 'string' ? { organization: init.account.organization } : {}),
        ...(typeof init.account?.subscriptionType === 'string' ? { subscriptionType: init.account.subscriptionType } : {}),
        ...(typeof init.account?.apiProvider === 'string' ? { apiProvider: init.account.apiProvider } : {}),
      },
      models: Array.isArray(init.models) ? init.models as ClaudeProbeModel[] : [],
    }
  }
  finally {
    stop()
    try {
      q.close()
    }
    catch {}
  }
}
