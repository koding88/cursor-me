import { createClient, createRouterTransport } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'
import {
  AiService,
  AnalyticsService,
  AuthService,
  BackgroundComposerService,
  ClientLoggerService,
  CppService,
  DashboardService,
  GetEmailResponse_SignUpType,
  MCPRegistryService,
} from '../gen/aiserver_v1_pb'
import routes from '../services'

const transport = createRouterTransport(routes)
const dashboard = createClient(DashboardService, transport)
const auth = createClient(AuthService, transport)
const mcpRegistry = createClient(MCPRegistryService, transport)
const cpp = createClient(CppService, transport)
const ai = createClient(AiService, transport)
const backgroundComposer = createClient(BackgroundComposerService, transport)
const analytics = createClient(AnalyticsService, transport)
const clientLogger = createClient(ClientLoggerService, transport)

describe('local service stubs', () => {
  it('dashboardService.getMe returns byok identity', async () => {
    const res = await dashboard.getMe({})
    expect(res.email).toBe('byok@localhost')
    expect(res.authId).toBeTruthy()
  })

  it('dashboardService Plan & Usage stubs present an Ultra plan with full usage data', async () => {
    const plan = await dashboard.getPlanInfo({})
    expect(plan.planInfo?.planName).toBe('Ultra')
    expect(plan.planInfo?.price).toBe('$200/mo')
    expect(plan.planInfo?.includedUsageResetsAt).toBeDefined()

    const usage = await dashboard.getCurrentPeriodUsage({})
    expect(usage.planUsage?.limit).toBe(40000)
    expect(usage.planUsage?.totalPercentUsed).toBe(26)
    expect(usage.planUsage?.autoPercentUsed).toBe(30)
    expect(usage.planUsage?.apiPercentUsed).toBe(20)
    expect(usage.spendLimitUsage?.individualLimit).toBe(5000)
    expect(usage.spendLimitUsage?.individualUsed).toBe(1850)

    const limit = await dashboard.getHardLimit({})
    expect(limit.hardLimit).toBe(50)
    expect(limit.noUsageBasedAllowed).toBe(false)

    await dashboard.setHardLimit({ hardLimit: 120, noUsageBasedAllowed: false } as any)
    expect((await dashboard.getHardLimit({})).hardLimit).toBe(120)
    expect((await dashboard.getCurrentPeriodUsage({})).spendLimitUsage?.individualLimit).toBe(12000)
    await dashboard.setHardLimit({ hardLimit: 50, noUsageBasedAllowed: false } as any)
  })

  it('authService.getEmail returns byok email and AUTH_0 signUpType', async () => {
    const res = await auth.getEmail({})
    expect(res.email).toBe('byok@localhost')
    expect(res.signUpType).toBe(GetEmailResponse_SignUpType.AUTH_0)
    expect(res.signUpType).toBe(1)
  })

  it('authService.setPrivacyMode resolves', async () => {
    await expect(auth.setPrivacyMode({} as any)).resolves.toBeDefined()
  })

  it('mCPRegistryService.getKnownServers returns empty server list', async () => {
    const res = await mcpRegistry.getKnownServers({})
    expect(res.servers).toEqual([])
  })

  it('cppService.availableModels resolves', async () => {
    await expect(cpp.availableModels({})).resolves.toBeDefined()
  })

  it('cppService.recordCppFate resolves', async () => {
    await expect(cpp.recordCppFate({} as any)).resolves.toBeDefined()
  })

  it('aiService.cppConfig resolves', async () => {
    await expect(ai.cppConfig({} as any)).resolves.toBeDefined()
  })

  it('aiService.cppEditHistoryStatus resolves', async () => {
    await expect(ai.cppEditHistoryStatus({} as any)).resolves.toBeDefined()
  })

  it.each([
    ['listDetailedBackgroundComposers', () => backgroundComposer.listDetailedBackgroundComposers({} as any)],
    ['fetchBackgroundComposer', () => backgroundComposer.fetchBackgroundComposer({} as any)],
    ['getBackgroundComposerInfo', () => backgroundComposer.getBackgroundComposerInfo({} as any)],
    ['getBackgroundComposerStatus', () => backgroundComposer.getBackgroundComposerStatus({} as any)],
    ['getMachine', () => backgroundComposer.getMachine({} as any)],
    ['listPendingFollowups', () => backgroundComposer.listPendingFollowups({} as any)],
  ])('backgroundComposerService.%s resolves', async (_name, call) => {
    await expect(call()).resolves.toBeDefined()
  })

  it('analyticsService.submitLogs resolves', async () => {
    await expect(analytics.submitLogs({} as any)).resolves.toBeDefined()
  })

  it('analyticsService.ingestConversation resolves', async () => {
    await expect(analytics.ingestConversation({} as any)).resolves.toBeDefined()
  })

  it('analyticsService.bootstrapStatsig returns a static Statsig envelope with local-loop on by default', async () => {
    // Default harness mode is 'cursor' (Route B), so agent_host_local_loop is on.
    const res = await analytics.bootstrapStatsig({} as any)
    const cfg = JSON.parse(res.config)
    expect(cfg.has_updates).toBe(true)
    expect(cfg.feature_gates.agent_host_local_loop.value).toBe(true)
  })

  it('clientLoggerService.getDebuggingDataUploadUrl returns empty url', async () => {
    const res = await clientLogger.getDebuggingDataUploadUrl({})
    expect(res.url).toBe('')
  })

  it('aiService stores and returns the selected realtime voice locally', async () => {
    const initial = await ai.getRealtimeVoice({})
    expect(initial.voiceId).toBe('ara')
    await ai.setRealtimeVoice({ voiceId: 'luna' })
    expect((await ai.getRealtimeVoice({})).voiceId).toBe('luna')
  })

  it.skipIf(process.platform !== 'darwin')('aiService.textToSpeech returns playable WAV audio locally', async () => {
    const res = await ai.textToSpeech({ text: 'Hello from local voice', voiceId: 'ara', speed: 1 })
    expect(res.mimeType).toBe('audio/wav')
    expect(res.audio.byteLength).toBeGreaterThan(1000)
    expect(String.fromCharCode(...res.audio.slice(0, 4))).toBe('RIFF')
  })
})
