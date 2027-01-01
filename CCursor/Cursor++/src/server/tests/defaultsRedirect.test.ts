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
  // Tier B — account / billing
  'aiserver.v1.DashboardService/SetUserPrivacyMode',
  'aiserver.v1.DashboardService/GetUserPrepaidBilling',
  'aiserver.v1.DashboardService/GetXaiCommerceBearerToken',
  // Tier B — privacy (file sync / code index / packfile uploads)
  'aiserver.v1.FileSyncService/FSIsEnabledForUser',
  'aiserver.v1.FileSyncService/FSConfig',
  'aiserver.v1.FileSyncService/FSSyncFile',
  'aiserver.v1.FileSyncService/FSUploadFile',
  'aiserver.v1.FileSyncService/FSInternalSyncFile',
  'aiserver.v1.FileSyncService/FSInternalUploadFile',
  'aiserver.v1.FileSyncService/FSGetFileContents',
  'aiserver.v1.FileSyncService/FSGetMultiFileContents',
  'aiserver.v1.RepositoryService',
  'aiserver.v1.CodebaseSnapshotService',
  // Tier B — inference unary
  'aiserver.v1.InferenceService/StartRunInferenceImagePrecaption',
  'aiserver.v1.InferenceService/RecordAgentFollowupClassification',
  'aiserver.v1.InferenceService/RecordAgentPostTurnLabeling',
  // Route B — managed-local inference stream + server-side tool RPCs (local translator)
  'aiserver.v1.InferenceService/RunInferenceSSE',
  'aiserver.v1.InferenceService/RunInferencePoll',
  'aiserver.v1.AiService/RunWebSearch',
  'aiserver.v1.AiService/RunWebFetch',
  'aiserver.v1.AiService/RunFalconWebSearch',
  'aiserver.v1.AiService/RunXSearch',
  'aiserver.v1.AiService/RunGenerateImage',
  'aiserver.v1.AiService/RunGenerateVideo',
  // Tier B — BugBot / STT streams
  'aiserver.v1.AiService/StreamBugBot',
  'aiserver.v1.AiService/StreamBugBotAgentic',
  'aiserver.v1.AiService/StreamBugBotAgenticSSE',
  'aiserver.v1.AiService/StreamStt',
  'aiserver.v1.AiService/StreamSttSSE',
] as const

const EXCLUDED_NAMES = [
  'BootstrapStatsig',
  'GetEffectiveUserPlugins',
  'LogStatsigExposures',
  // RunInference (bidi) stays un-routed: HTTP/1.1 downgrades it to RunInferenceSSE + BidiAppend,
  // which Route B serves locally; the bidi RPC itself must keep reaching the official backend.
  'RunInference',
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

  it('has no duplicate entries', () => {
    expect(new Set(BYOK_REDIRECT).size).toBe(BYOK_REDIRECT.length)
  })

  it('does not redirect deliberately excluded endpoints', () => {
    const hits = BYOK_REDIRECT.filter(entry =>
      EXCLUDED_NAMES.some(name => entry === name || entry.endsWith(`/${name}`)),
    )
    expect(hits).toEqual([])
  })
})
