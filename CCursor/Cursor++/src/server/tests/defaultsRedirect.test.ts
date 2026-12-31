import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BYOK_REDIRECT, DEFAULT_REDIRECT } from '../data/defaults'

const REQUIRED_ENTRIES = [
  'aiserver.v1.DashboardService/GetMe',
  'aiserver.v1.MCPRegistryService/GetKnownServers',
  'aiserver.v1.AiService/CppConfig',
  'aiserver.v1.AiService/CppEditHistoryStatus',
  'aiserver.v1.CppService/AvailableModels',
  'aiserver.v1.CppService/RecordCppFate',
  'aiserver.v1.BackgroundComposerService/ListDetailedBackgroundComposers',
  'aiserver.v1.BackgroundComposerService/FetchBackgroundComposer',
  'aiserver.v1.BackgroundComposerService/GetBackgroundComposerInfo',
  'aiserver.v1.BackgroundComposerService/GetBackgroundComposerStatus',
  'aiserver.v1.BackgroundComposerService/GetMachine',
  'aiserver.v1.BackgroundComposerService/ListPendingFollowups',
  'aiserver.v1.ClientLoggerService/GetDebuggingDataUploadUrl',
  'aiserver.v1.AnalyticsService/SubmitLogs',
  'aiserver.v1.AnalyticsService/IngestConversation',
  'REST:/auth/login_intent',
  // Plan & Usage on-demand controls
  'aiserver.v1.DashboardService/GetHardLimit',
  'aiserver.v1.DashboardService/SetHardLimit',
  // Tier A — Voice preview
  'aiserver.v1.AiService/TextToSpeech',
  // Tier A — LLM unary
  'aiserver.v1.AiService/WriteGitCommitMessage',
  'aiserver.v1.AiService/WriteGitBranchName',
  'aiserver.v1.AiService/NameTab',
  'aiserver.v1.AiService/EvaluatePromptHook',
  'agent.v1.AgentService/CreateTranscriptOverview',
  // Tier A — MCP/plugin stubs
  'aiserver.v1.DashboardService/GetMcpConfig',
  'aiserver.v1.DashboardService/GetAvailableMcpServers',
  'aiserver.v1.DashboardService/ProbeMcpUrl',
  'aiserver.v1.DashboardService/CompleteMcpOAuth',
  'aiserver.v1.DashboardService/DeleteMcpOAuthToken',
  'aiserver.v1.DashboardService/GetPluginMcpConfig',
  'aiserver.v1.DashboardService/AddMcpServersFromPlugin',
  // Tier A — Privacy (Statsig exposure)
  'REST:/tev1/v1/rgstr',
] as const

const EXCLUDED_NAMES = [
  'BootstrapStatsig',
  'GetEffectiveUserPlugins',
  'LogStatsigExposures',
] as const

function extractByokRedirectFromInstaller(): string[] {
  const installerPath = fileURLToPath(new URL('../../../../installer/src/defaults.js', import.meta.url))
  const source = readFileSync(installerPath, 'utf8')
  const match = source.match(/export const BYOK_REDIRECT\s*=\s*\[([\s\S]*?)\];/)
  if (!match)
    throw new Error(`BYOK_REDIRECT not found in ${installerPath}`)
  const body = match[1]!.replace(/\/\/.*$/gm, '')
  const entries = [...body.matchAll(/'([^']+)'/g)].map(m => m[1]!)
  if (entries.length === 0)
    throw new Error('no entries extracted from installer BYOK_REDIRECT')
  return entries
}

describe('routing whitelist defaults', () => {
  it('includes every required entry in BYOK_REDIRECT', () => {
    const missing = REQUIRED_ENTRIES.filter(entry => !BYOK_REDIRECT.includes(entry))
    expect(missing).toEqual([])
  })

  it('includes every required entry in DEFAULT_REDIRECT', () => {
    const missing = REQUIRED_ENTRIES.filter(entry => !DEFAULT_REDIRECT.includes(entry))
    expect(missing).toEqual([])
  })

  it('keeps installer BYOK_REDIRECT identical to server BYOK_REDIRECT (order and entries)', () => {
    expect(extractByokRedirectFromInstaller()).toEqual([...BYOK_REDIRECT])
  })

  it('does not redirect deliberately excluded endpoints', () => {
    const hits = BYOK_REDIRECT.filter(entry =>
      EXCLUDED_NAMES.some(name => entry === name || entry.endsWith(`/${name}`)),
    )
    expect(hits).toEqual([])
  })
})
