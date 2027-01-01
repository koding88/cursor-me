import type { CloudLoginStart } from './cloud/auth'
import type { LogEntry, LogLevel } from './logger'
import type { RuntimeConfigInit } from './runtime-config'
import { spawn } from 'node:child_process'
import { fastifyConnectPlugin } from '@connectrpc/connect-fastify'
import cors from '@fastify/cors'
/**
 * Embedded BYOK Server — Fastify + ConnectRPC
 *
 * 在 extension host 进程内运行，通过 startServer/stopServer 管理生命周期。
 */
import Fastify from 'fastify'
import { connectOllamaCloud, revokeCloudCredential, startCloudLogin } from './cloud/auth'
import { clearClaudeAgentStatusCache, getClaudeAgentStatus } from './cloud/claudeAgent'
import { CLOUD_PROVIDERS, isCloudProviderType } from './cloud/constants'
import { removeCloudProviderEntry, syncCloudProvider } from './cloud/models'
import { getQuotaSnapshot, invalidateQuotaCache, isQuotaProviderKey } from './cloud/quota'
import { getCloudStatuses, maskDisconnectedQuota } from './cloud/status'
import { getAttributionConfig, setAttributionConfig } from './config/attributionStore'
import { resolveAutoReviewModel, setAutoReviewModel } from './config/autoReviewModelStore'
import { resolveDefaultModel, setDefaultModel } from './config/defaultModelStore'
import { ensureProvidersFile, loadProviders, updateProviders } from './config/providersStore'
import { ensureRoutesFile, getHarnessMode, loadRoutes, requestByokMode, setHarnessMode } from './config/routesStore'
import { getWebTools, updateWebTools } from './config/searchConfigStore'
import { resolveUtilityModel, setUtilityModel } from './config/utilityModelStore'
import { isUtilityTestCaseId, UTILITY_TEST_CASES } from './config/utilityTestCases'
import { HARNESS_MODES, isHarnessMode, isModelDefaultOn } from './data/defaults'
import { closeAgentDatabase, initDatabase } from './database/sqlite'
import { testWebSearchProviders } from './handlers/agent/web'
import { AnthropicProvider } from './handlers/llm/anthropic'
import { isAutoReviewPairVerified, runAutoReviewProbe } from './handlers/llm/autoReview'
import { normalizeEndpoint } from './handlers/llm/decisionModel'
import { GeminiProvider } from './handlers/llm/gemini'
import { OpenAIChatProvider } from './handlers/llm/openai-chat'
import { OpenAIResponsesProvider } from './handlers/llm/openai-responses'
import { resetProviderInstanceCache } from './handlers/llm/providerRuntime'
import { createProxiedFetch } from './handlers/llm/proxyFetch'
import { testAllUtilityCases, testUtilityCase } from './handlers/llm/unary'
import { detectModelCapabilities, fetchRemoteModels } from './handlers/models/remoteModels'
import { enterWindowContext, logger, setLogBroadcast, setLogPush, setLogSubscriberCheck } from './logger'
import { initRuntimeConfig } from './runtime-config'
import routes from './services'
import { BYOK_AUTH_ID } from './services/account/DashboardService'
import { redactGatewayToken, registerHarnessGatewayRoutes } from './services/harness/gateway'
import { getHarnessOption, listHarnessOptions } from './services/harness/harnessCatalog'
import { installableHarnessModes, installHarness, isHarnessInstalling, isInstallableHarnessMode } from './services/harness/harnessInstaller'
import { readHarnessState, updateHarness } from './services/harness/harnessStore'
import { refreshLatestVersions } from './services/harness/harnessVersions'
import { setLocalServerBaseUrl } from './services/harness/localServerUrl'

const RE_CONNECT_RPC_PATH = /\/([^/]+)\/(\w+)$/

/**
 * 高频轮询端点 — 固定走 trace 级别 (默认不可见)。
 *
 * - /auth/full_stripe_profile, /auth/stripe_profile: Cursor 订阅状态轮询
 *
 * 节流机制已移除: trace 级别默认被 LogOutputChannel 过滤掉,
 * 开启 trace 时用户自己需要面对所有细节, 不再聚合汇总。
 */
const TRACE_PATHS = new Set([
  '/auth/full_stripe_profile',
  '/auth/stripe_profile',
])

/**
 * BYOK account identity is shared with `BYOK_GET_ME_RESPONSE.authId` in
 * ./services/account/DashboardService.ts: DashboardService GetMe and /auth/poll
 * must report the same authId (and the JWT payload `sub` must equal it), or the
 * client treats the polled session as a different account from GetMe.
 */
export { BYOK_AUTH_ID }

/** Must NOT start with `session_rt_` — the client treats that prefix as a device-bound token. */
const BYOK_REFRESH_TOKEN = 'byok-refresh-token'

export interface ByokAuthPollResponse {
  accessToken: string
  refreshToken: string
  authId: string
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

/** Builds the /auth/poll payload: 3-part unsigned JWT (alg "none") whose payload.sub === authId. */
export function buildByokAuthPollResponse(now: number = Date.now()): ByokAuthPollResponse {
  const issuedAt = Math.floor(now / 1000)
  const header = { alg: 'none', typ: 'JWT' }
  const payload = { sub: BYOK_AUTH_ID, iat: issuedAt, exp: issuedAt + 365 * 24 * 60 * 60 }
  const accessToken = `${base64UrlJson(header)}.${base64UrlJson(payload)}.byok`
  return { accessToken, refreshToken: BYOK_REFRESH_TOKEN, authId: BYOK_AUTH_ID }
}

let app: any = null

// ── SSE 日志分发 (per-windowId) ──
//
// windowId 从请求头 x-client-wid 直接读取 — 由 renderer inject-patch 注入,
// 值来自 window.vscodeWindowId。Extension host 侧通过解析 VSCODE_PROCESS_TITLE
// 中的 [N-M] 得到相同的 N, 两边自然对齐, 无需任何映射表。

/** windowId → SSE response set (extension host 订阅) */
const logStreams = new Map<number, Set<any>>()

/** 查询 windowId 是否有 SSE 订阅者 (Editor 窗口有, Agent Window 没有) */
export function hasLogSubscriber(windowId: number): boolean {
  const s = logStreams.get(windowId)
  return !!s && s.size > 0
}

/** 向指定 windowId 的所有 SSE 连接推送结构化日志 */
export function pushLog(windowId: number, entry: LogEntry): void {
  const streams = logStreams.get(windowId)
  if (!streams || streams.size === 0)
    return
  const data = `data: ${JSON.stringify(entry)}\n\n`
  for (const reply of streams) {
    try {
      reply.raw.write(data)
    }
    catch {
      streams.delete(reply)
    }
  }
}

/** 向所有 SSE 连接广播结构化日志 (系统级日志, 无特定 windowId) */
export function broadcastLog(entry: LogEntry): void {
  const data = `data: ${JSON.stringify(entry)}\n\n`
  for (const [, streams] of logStreams) {
    for (const reply of streams) {
      try {
        reply.raw.write(data)
      }
      catch {
        streams.delete(reply)
      }
    }
  }
}

/** 从请求头 x-client-wid 读取 windowId (由 inject-patch 注入) */
function resolveWindowId(req: any): number | null {
  const v = req.headers['x-client-wid']
  if (typeof v !== 'string')
    return null
  const n = Number.parseInt(v, 10)
  return Number.isNaN(n) ? null : n
}

/**
 * Refresh signal — 通过 /byok/events SSE 端点推送给所有 renderer。
 *
 * 触发链路:
 *   extension toggleByok 命令 / providers.json / routes.json 变更
 *     → bumpRefreshSignal()
 *     → 向所有已连接的 renderer SSE 推送 "event: refresh"
 *     → renderer EventSource 监听 refresh 事件
 *     → globalThis.__byokRefreshModels()
 *     → globalThis.__byokAiSvc.refreshDefaultModels()  (引用由 patch-inject 字符串重写时泄漏)
 *     → 客户端模型选择器自动刷新
 *
 * 替换了早期的轮询方案 (renderer 每 3s GET /byok/refresh-signal + counter 对比)。
 * Push 模式零心跳,消除了 trace 级别的轮询噪声,同时响应更及时。
 */
const refreshEventStreams = new Set<any>()

let refreshDebounceTimer: ReturnType<typeof setTimeout> | null = null

export function bumpRefreshSignal(): void {
  if (refreshDebounceTimer)
    clearTimeout(refreshDebounceTimer)
  refreshDebounceTimer = setTimeout(() => {
    refreshDebounceTimer = null
    let sent = 0
    for (const reply of refreshEventStreams) {
      try {
        reply.raw.write(`event: refresh\ndata: {}\n\n`)
        sent++
      }
      catch {
        refreshEventStreams.delete(reply)
      }
    }
    logger.info({ connections: sent }, '[SRV] refresh signal pushed')
  }, 500)
}

/**
 * BYOK 开关 / 路由变化后的模型列表刷新: 立即 (经 500ms 防抖) 一次 + 稳定后补发一次。
 *
 * 为什么补发: Cursor 的 aiService._availableModelsFetch 按 coalesceKey 合并「进行中」的请求,
 * 而 key (authId / teamId / 订阅 / 请求体) 不含 BYOK 状态。切换前已发往官方、尚未返回的请求
 * (官方响应实测 0.7–1s) 会被切换后的刷新合并复用, 拿到旧列表 —— 实测 Agent Window 约 1s 错位,
 * 两条完成日志共用同一 catalogRequestId。补发的刷新在旧请求返回后才发起, 保证最终一致。
 *
 * 连续调用会顺延补发时刻 (REST / 命令 / onRoutesChange 可能先后触发), 每轮变化至多推送两次。
 */
const SETTLE_REFRESH_MS = 1500
let settleRefreshTimer: ReturnType<typeof setTimeout> | null = null

export function bumpRefreshSignalForModeChange(): void {
  bumpRefreshSignal()
  if (settleRefreshTimer)
    clearTimeout(settleRefreshTimer)
  settleRefreshTimer = setTimeout(() => {
    settleRefreshTimer = null
    bumpRefreshSignal()
  }, SETTLE_REFRESH_MS)
}

/**
 * 向所有 renderer SSE 推送 redirect 列表变更。
 *
 * inject-patch 的 globalThis.fetch wrapper 里 _restPaths / _restSet 是安装时写死的,
 * 不随 routes.json 运行时变化。toggle BYOK 后需要通过 SSE 推送新列表让 renderer
 * 热更新,否则 OFF 模式下 /auth/poll 仍被拦截到本地,阻断真实登录流程。
 *
 * 两个事件:
 *   - `event: routes`     REST 路径 (不含 "REST:" 前缀) —— inject-patch 替换 _restPaths + _restSet
 *   - `event: rpc-routes` ConnectRPC 规则 (service 或 service/method) —— hook rev2 起 glass 窗口
 *     据此在 renderer 层直接把命中的 RPC 发往本地 (Agent Window 整窗绕过扩展宿主路由, Issue #34)。
 *     旧版 hook 忽略未知事件, 新旧互相兼容。BYOK OFF 时规则为空 → renderer 不做任何路由。
 */
export function splitRedirect(redirect: string[]): { restPaths: string[], rpcRules: string[] } {
  const restPaths: string[] = []
  const rpcRules: string[] = []
  for (const r of redirect) {
    if (r.startsWith('REST:'))
      restPaths.push(r.slice(5))
    else
      rpcRules.push(r)
  }
  return { restPaths, rpcRules }
}

function writeRoutesEvents(reply: any, redirect: string[]): void {
  const { restPaths, rpcRules } = splitRedirect(redirect)
  reply.raw.write(`event: routes\ndata: ${JSON.stringify(restPaths)}\n\n`)
  reply.raw.write(`event: rpc-routes\ndata: ${JSON.stringify(rpcRules)}\n\n`)
}

export function pushRoutesUpdate(redirect: string[]): void {
  let sent = 0
  for (const reply of refreshEventStreams) {
    try {
      writeRoutesEvents(reply, redirect)
      sent++
    }
    catch {
      refreshEventStreams.delete(reply)
    }
  }
  const { restPaths, rpcRules } = splitRedirect(redirect)
  logger.info({ connections: sent, restPaths: restPaths.length, rpcRules: rpcRules.length }, '[SRV] routes update pushed')
}

export interface StartServerOptions extends RuntimeConfigInit {}

export async function startServer(opts: StartServerOptions): Promise<{ host: string, port: number }> {
  if (app) {
    throw new Error('Server already running')
  }

  await initRuntimeConfig(opts)
  await ensureRoutesFile()
  await ensureProvidersFile()
  await initDatabase()

  const host = opts.host || '127.0.0.1'
  const port = opts.port || 39831
  setLocalServerBaseUrl(`http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`)

  const server = Fastify({
    loggerInstance: logger,
    disableRequestLogging: true,
    bodyLimit: 10 * 1024 * 1024,
  })

  // onRequest: 绑定 windowId 到 AsyncLocalStorage, 后续整个处理链
  // 的 logger 调用都会自动路由到正确的窗口 (per-window SSE 推送)
  server.addHook('onRequest', (req, _reply, done) => {
    const wid = resolveWindowId(req)
    if (wid !== null)
      enterWindowContext(wid)
    done()
  })

  // Request logging — 通过 logger.xxx() 输出, 由 AsyncLocalStorage 上下文
  // (在 onRequest hook 中设置) 自动路由到正确的 windowId SSE 连接。
  //
  // 格式统一为 "[CATEGORY] 主体 → 状态 (耗时)":
  //   - [GRPC]  aiserver.v1.AiService/AvailableModels → 200 (5ms)
  //   - [GET]   /byok/refresh-signal → 200 (0ms)
  //   - [POST]  /auth/logout → 200 (1ms)
  //
  // 判定顺序 (顺序很重要):
  //   0. OPTIONS (CORS 预检) → trace, 不按 RPC 统计 (否则日志里出现大量误导性的 "→ 204")
  //   1. TRACE_PATHS 优先 — 高频轮询端点会被 RE_CONNECT_RPC_PATH 错误匹配
  //      (e.g. /auth/full_stripe_profile → 捕获 auth/full_stripe_profile), 必须先拦截。
  //   2. ConnectRPC 服务名匹配 — service 段必须含点 (aiserver.v1.AiService),
  //      与扁平 REST 路径区分。
  //   3. 其他 REST 端点 → debug
  server.addHook('onResponse', (req, reply, done) => {
    const url = redactGatewayToken(req.url)
    const status = reply.statusCode
    const rt = reply.elapsedTime?.toFixed(0) ?? '?'

    // CORS 预检 (renderer 层直发本地的 Connect 请求会触发) —— 不是 RPC, 不计入 [GRPC]
    if (req.method === 'OPTIONS') {
      logger.trace(`[OPTIONS] ${url} → ${status} (${rt}ms)`)
      done()
      return
    }

    if (TRACE_PATHS.has(url)) {
      logger.trace(`[${req.method}] ${url} → ${status} (${rt}ms)`)
      done()
      return
    }

    const match = url.match(RE_CONNECT_RPC_PATH)
    if (match && match[1].includes('.')) {
      const [, svc, method] = match
      const shortSvc = svc.split('.').pop()
      const level: LogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info'
      logger[level](`[GRPC] ${shortSvc}/${method} → ${status} (${rt}ms)`)
      done()
      return
    }

    logger.debug(`[${req.method}] ${url} → ${status} (${rt}ms)`)
    done()
  })

  // maxAge: 预检结果缓存 10 分钟 (缺省时 Chromium 只缓存 5s, glass 窗口的本地 Connect 请求会频繁多一次 OPTIONS 往返)
  await server.register(cors, { origin: true, maxAge: 600 })
  await server.register(fastifyConnectPlugin, { routes })

  // ── Settings → Quota & Usage hub API (renderer enhancer) ──
  const cloudPending = new Map<string, CloudLoginStart>()
  const cloudErrors = new Map<string, string>()
  const openExternalUrl = (url: string): void => {
    if (!/^https?:\/\//i.test(url))
      return
    try {
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
      const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
      const child = spawn(command, args, { detached: true, stdio: 'ignore' })
      child.on('error', () => {})
      child.unref()
    }
    catch {}
  }
  const afterCloudChange = async (provider?: string): Promise<void> => {
    if (provider && isQuotaProviderKey(provider))
      invalidateQuotaCache(provider)
    resetProviderInstanceCache()
    bumpRefreshSignal()
  }
  const buildPanelState = () => {
    const cloud = getCloudStatuses()
    return {
      byokMode: loadRoutes().byokMode,
      providers: loadProviders().providers,
      cloud,
      webTools: getWebTools(),
      utilityModel: resolveUtilityModel(),
      defaultModel: resolveDefaultModel(),
      autoReviewModel: resolveAutoReviewModel(),
      attribution: getAttributionConfig(),
      utilityTestCases: UTILITY_TEST_CASES,
      cloudPending: Object.fromEntries([...cloudPending.entries()].map(([provider, login]) => [provider, {
        mode: login.mode,
        url: login.url,
        instructions: login.instructions,
        ...(login.userCode ? { userCode: login.userCode } : {}),
      }])),
      cloudErrors: Object.fromEntries(cloudErrors.entries()),
    }
  }

  server.get('/ccursor/state', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return buildPanelState()
  })

  server.post('/ccursor/cloud/connect', async (req, reply) => {
    const body = (req.body ?? {}) as { provider?: unknown, apiKey?: unknown }
    const provider = typeof body.provider === 'string' && isCloudProviderType(body.provider) ? body.provider : null
    if (!provider) {
      reply.code(400)
      return { ok: false, error: 'Unknown cloud provider' }
    }
    const previous = cloudPending.get(provider)
    if (previous) {
      previous.cancel()
      cloudPending.delete(provider)
    }
    cloudErrors.delete(provider)
    try {
      if (provider === 'claude-agent') {
        clearClaudeAgentStatusCache()
        const status = getClaudeAgentStatus(true)
        if (!status.connected)
          throw new Error(status.error || 'Claude Code is not logged in. Run `claude auth login` in a terminal.')
        const entry = await syncCloudProvider(provider)
        await afterCloudChange(provider)
        return { ok: true, action: 'connect', provider, models: entry.models.length }
      }
      if (provider === 'ollama-cloud') {
        await connectOllamaCloud(typeof body.apiKey === 'string' ? body.apiKey : '')
        const entry = await syncCloudProvider(provider)
        await afterCloudChange(provider)
        return { ok: true, action: 'connect', provider, models: entry.models.length }
      }
      const login = await startCloudLogin(provider)
      cloudPending.set(provider, login)
      openExternalUrl(login.url)
      void login.completion.then(async () => {
        try {
          await syncCloudProvider(provider)
          await afterCloudChange(provider)
          cloudErrors.delete(provider)
        }
        catch (error) {
          cloudErrors.set(provider, error instanceof Error ? error.message : String(error))
        }
      }, (error) => {
        const message = error instanceof Error ? error.message : String(error)
        if (!/cancel/i.test(message))
          cloudErrors.set(provider, message)
      }).finally(() => {
        if (cloudPending.get(provider) === login)
          cloudPending.delete(provider)
      })
      return {
        ok: true,
        pending: {
          provider,
          mode: login.mode,
          url: login.url,
          instructions: login.instructions,
          ...(login.userCode ? { userCode: login.userCode } : {}),
        },
      }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      cloudErrors.set(provider, message)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/cloud/cancel', async (req) => {
    const body = (req.body ?? {}) as { provider?: unknown }
    const provider = typeof body.provider === 'string' && isCloudProviderType(body.provider) ? body.provider : null
    if (provider) {
      const login = cloudPending.get(provider)
      if (login) {
        login.cancel()
        cloudPending.delete(provider)
      }
    }
    return { ok: true }
  })

  server.post('/ccursor/cloud/disconnect', async (req, reply) => {
    const body = (req.body ?? {}) as { provider?: unknown }
    const provider = typeof body.provider === 'string' && isCloudProviderType(body.provider) ? body.provider : null
    if (!provider) {
      reply.code(400)
      return { ok: false, error: 'Unknown cloud provider' }
    }
    const pending = cloudPending.get(provider)
    if (pending) {
      pending.cancel()
      cloudPending.delete(provider)
    }
    try {
      if (provider !== 'claude-agent')
        await revokeCloudCredential(provider)
      await removeCloudProviderEntry(provider)
      await afterCloudChange(provider)
      cloudErrors.delete(provider)
      return { ok: true, action: 'disconnect', provider }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/cloud/refresh-models', async (req) => {
    const body = (req.body ?? {}) as { provider?: unknown }
    const requested = typeof body.provider === 'string' && isCloudProviderType(body.provider) ? body.provider : undefined
    const statuses = getCloudStatuses()
    const targets = requested
      ? [requested]
      : CLOUD_PROVIDERS.filter(provider => statuses[provider]?.connected === true)
    const results: Record<string, { ok: boolean, models?: number, error?: string }> = {}
    for (const provider of targets) {
      try {
        const entry = await syncCloudProvider(provider)
        results[provider] = { ok: true, models: entry.models.length }
      }
      catch (error) {
        results[provider] = { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    if (Object.values(results).some(result => result.ok))
      await afterCloudChange()
    return { ok: true, results, state: buildPanelState() }
  })

  server.post('/ccursor/providers/save', async (req, reply) => {
    const body = (req.body ?? {}) as { providers?: unknown }
    if (!Array.isArray(body.providers)) {
      reply.code(400)
      return { ok: false, error: 'providers array required' }
    }
    const customTypes = new Set(['anthropic', 'openai-chat', 'openai-responses', 'gemini'])
    const seenNames = new Set<string>()
    for (const raw of body.providers as unknown[]) {
      if (!raw || typeof raw !== 'object')
        return reply.code(400).send({ ok: false, error: 'Invalid provider entry' })
      const provider = raw as Record<string, any>
      if (typeof provider.type !== 'string' || typeof provider.id !== 'string' || !provider.id.trim())
        return reply.code(400).send({ ok: false, error: 'Provider id and type are required' })
      if (!customTypes.has(provider.type))
        continue
      const name = typeof provider.name === 'string' ? provider.name.trim() : ''
      if (!name)
        return reply.code(400).send({ ok: false, error: 'Provider name is required' })
      const nameKey = name.toLowerCase()
      if (seenNames.has(nameKey))
        return reply.code(400).send({ ok: false, error: `Duplicate provider name: ${name}` })
      seenNames.add(nameKey)
      const authValue = provider.auth && typeof provider.auth.value === 'string' ? provider.auth.value.trim() : ''
      if (!authValue)
        return reply.code(400).send({ ok: false, error: `${name}: auth value is required` })
      if (provider.type === 'anthropic') {
        if (provider.auth?.kind !== 'apiKey' && provider.auth?.kind !== 'token')
          return reply.code(400).send({ ok: false, error: `${name}: invalid auth kind` })
      }
      else if (provider.auth?.kind !== 'apiKey') {
        return reply.code(400).send({ ok: false, error: `${name}: only API key auth is supported` })
      }
      if (typeof provider.baseUrl === 'string' && provider.baseUrl.trim()) {
        try {
          void new URL(provider.baseUrl.trim())
        }
        catch {
          return reply.code(400).send({ ok: false, error: `${name}: invalid base URL` })
        }
      }
      if (provider.headers !== undefined && (typeof provider.headers !== 'object' || provider.headers === null || Array.isArray(provider.headers)))
        return reply.code(400).send({ ok: false, error: `${name}: custom headers must be a JSON object` })
      const models = Array.isArray(provider.models) ? provider.models : []
      if (models.length === 0)
        return reply.code(400).send({ ok: false, error: `${name}: at least one model is required` })
      for (const rawModel of models) {
        const model = rawModel as Record<string, any>
        const label = typeof model?.displayName === 'string' && model.displayName.trim() ? model.displayName.trim() : 'Model'
        if (typeof model?.displayName !== 'string' || !model.displayName.trim())
          return reply.code(400).send({ ok: false, error: `${name}: every model needs a display name` })
        if (typeof model?.apiModel !== 'string' || !model.apiModel.trim())
          return reply.code(400).send({ ok: false, error: `${name}: ${label} needs an API model` })
        for (const field of ['contextTokenLimit', 'maxOutputTokens'] as const) {
          const value = model[field]
          if (value === undefined || value === null || value === '')
            continue
          if (!Number.isFinite(Number(value)) || Number(value) <= 0 || Math.floor(Number(value)) !== Number(value))
            return reply.code(400).send({ ok: false, error: `${name}: ${label} ${field} must be a positive integer` })
        }
      }
    }
    try {
      await updateProviders((draft) => {
        draft.providers = body.providers as typeof draft.providers
      })
      resetProviderInstanceCache()
      bumpRefreshSignal()
      return { ok: true, state: buildPanelState() }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/providers/fetch-models', async (req, reply) => {
    const body = (req.body ?? {}) as { draft?: any }
    const draft = body.draft
    if (!draft || typeof draft !== 'object' || typeof draft.type !== 'string')
      return reply.code(400).send({ ok: false, error: 'Provider draft required' })
    try {
      const models = await fetchRemoteModels(draft)
      return { ok: true, models }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/providers/refresh-models', async (req, reply) => {
    const body = (req.body ?? {}) as { providerId?: unknown }
    if (typeof body.providerId !== 'string' || !body.providerId.trim())
      return reply.code(400).send({ ok: false, error: 'providerId required' })
    const provider = loadProviders().providers.find(entry => entry.id === body.providerId)
    if (!provider || !['anthropic', 'openai-chat', 'openai-responses', 'gemini'].includes(provider.type))
      return reply.code(404).send({ ok: false, error: 'Custom provider not found' })
    try {
      const remote = await fetchRemoteModels(provider)
      const existing = new Map(provider.models.map(model => [model.apiModel, model]))
      const models = remote.map((entry) => {
        const prev = existing.get(entry.id)
        if (prev) {
          return {
            ...prev,
            displayName: prev.displayName || entry.displayName || entry.id,
            ...(entry.contextLimit ? { contextTokenLimit: entry.contextLimit } : {}),
            ...(entry.maxOutputTokens ? { maxOutputTokens: entry.maxOutputTokens } : {}),
            ...(typeof entry.supportsAgent === 'boolean' ? { supportsAgent: entry.supportsAgent } : {}),
            ...(typeof entry.supportsImages === 'boolean' ? { supportsImages: entry.supportsImages } : {}),
          }
        }
        return {
          id: `${provider.id}-${entry.id}`,
          apiModel: entry.id,
          displayName: entry.displayName || entry.id,
          thinking: entry.thinking === true,
          ...(Array.isArray(entry.reasoningLevels) && entry.reasoningLevels.length ? { reasoningLevels: entry.reasoningLevels as any } : {}),
          supportsAgent: typeof entry.supportsAgent === 'boolean' ? entry.supportsAgent : true,
          supportsImages: entry.supportsImages === true,
          contextTokenLimit: entry.contextLimit || 128000,
          maxOutputTokens: entry.maxOutputTokens || 8192,
          defaultOn: true,
          capabilitySource: entry.source || 'provider',
        }
      })
      await updateProviders((draft) => {
        draft.providers = draft.providers.map(entry => entry.id === provider.id
          ? { ...entry, models: models.length > 0 ? models : entry.models }
          : entry)
      })
      resetProviderInstanceCache()
      bumpRefreshSignal()
      return { ok: true, models: models.length, state: buildPanelState() }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/providers/test-proxy', async (req, reply) => {
    const body = (req.body ?? {}) as { proxyUrl?: unknown, baseUrl?: unknown }
    const proxyUrl = typeof body.proxyUrl === 'string' ? body.proxyUrl.trim() : ''
    if (!proxyUrl)
      return reply.code(400).send({ ok: false, error: 'Proxy URL is required' })
    try {
      const parsed = new URL(proxyUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        return reply.code(400).send({ ok: false, error: 'Proxy URL must start with http:// or https://' })
    }
    catch {
      return reply.code(400).send({ ok: false, error: 'Proxy URL is not a valid URL' })
    }
    let target = 'https://api.openai.com/v1/models'
    if (typeof body.baseUrl === 'string' && body.baseUrl.trim()) {
      try {
        const parsedBase = new URL(body.baseUrl.trim())
        target = `${parsedBase.origin}/`
      }
      catch {
        // Invalid provider base URL is validated separately; probe a neutral endpoint.
      }
    }
    const startedAt = Date.now()
    try {
      const proxiedFetch = createProxiedFetch(proxyUrl)
      const response = await proxiedFetch(target, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      })
      const status = response.status
      // Drain a small amount so the undici connection can close cleanly.
      try {
        await response.body?.cancel()
      }
      catch {}
      if (status === 407)
        throw new Error('Proxy authentication required (HTTP 407)')
      return { ok: true, status, latencyMs: Date.now() - startedAt }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message, durationMs: Date.now() - startedAt }
    }
  })

  server.post('/ccursor/providers/test-model', async (req, reply) => {
    const body = (req.body ?? {}) as { draft?: any, model?: any, modelId?: unknown }
    const draft = body.draft
    const apiModel = typeof body.model?.apiModel === 'string'
      ? body.model.apiModel.trim()
      : (typeof body.modelId === 'string' ? body.modelId.trim() : '')
    if (!draft || typeof draft !== 'object' || typeof draft.type !== 'string')
      return reply.code(400).send({ ok: false, error: 'Provider draft required' })
    if (!['anthropic', 'openai-chat', 'openai-responses', 'gemini'].includes(draft.type))
      return reply.code(400).send({ ok: false, error: 'Unsupported provider type' })
    if (!apiModel)
      return reply.code(400).send({ ok: false, error: 'API model is required' })
    const authValue = draft.auth && typeof draft.auth.value === 'string' ? draft.auth.value.trim() : ''
    if (!authValue)
      return reply.code(400).send({ ok: false, error: 'Auth value is required before testing a model' })
    if (typeof draft.baseUrl === 'string' && draft.baseUrl.trim()) {
      try {
        void new URL(draft.baseUrl.trim())
      }
      catch {
        return reply.code(400).send({ ok: false, error: 'Base URL is not a valid URL' })
      }
    }
    const entry = {
      id: typeof draft.id === 'string' && draft.id ? draft.id : '__ccursor_test_provider__',
      name: typeof draft.name === 'string' && draft.name.trim() ? draft.name.trim() : 'Test provider',
      type: draft.type,
      baseUrl: typeof draft.baseUrl === 'string' ? draft.baseUrl.trim() : '',
      auth: {
        kind: draft.type === 'anthropic' && draft.auth?.kind === 'token' ? 'token' : 'apiKey',
        value: authValue,
      },
      models: [{
        id: '__ccursor_test_model__',
        apiModel,
        displayName: typeof body.model?.displayName === 'string' && body.model.displayName.trim() ? body.model.displayName.trim() : apiModel,
        thinking: false,
        contextTokenLimit: 128000,
        maxOutputTokens: 8192,
        defaultOn: true,
      }],
      ...(typeof draft.proxyUrl === 'string' && draft.proxyUrl.trim() ? { proxyUrl: draft.proxyUrl.trim() } : {}),
      ...(draft.headers && typeof draft.headers === 'object' && !Array.isArray(draft.headers) ? { headers: draft.headers } : {}),
    }
    const startedAt = Date.now()
    try {
      const provider = draft.type === 'anthropic'
        ? new AnthropicProvider(entry as any)
        : draft.type === 'openai-chat'
          ? new OpenAIChatProvider(entry as any)
          : draft.type === 'openai-responses'
            ? new OpenAIResponsesProvider(entry as any)
            : new GeminiProvider(entry as any)
      const request = {
        model: apiModel,
        messages: [{ role: 'user' as const, content: 'Reply with OK.' }],
        maxTokens: 64,
        thinking: false,
      }
      let text = ''
      let sawDone = false
      for await (const event of provider.stream(request)) {
        if (event.type === 'text_delta')
          text += event.text
        else if (event.type === 'done')
          sawDone = true
      }
      if (!text.trim() && !sawDone)
        throw new Error('Model returned no response')
      return {
        ok: true,
        text: text.trim().slice(0, 200),
        durationMs: Date.now() - startedAt,
      }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message, durationMs: Date.now() - startedAt }
    }
  })

  server.post('/ccursor/providers/detect', async (req, reply) => {
    const body = (req.body ?? {}) as { draft?: any, modelId?: unknown }
    if (!body.draft || typeof body.draft !== 'object' || typeof body.modelId !== 'string' || !body.modelId.trim())
      return reply.code(400).send({ ok: false, error: 'Provider draft and modelId required' })
    try {
      const result = await detectModelCapabilities({ provider: body.draft, modelId: body.modelId.trim() })
      return { ok: true, result }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/web-tools', async (req, reply) => {
    const body = (req.body ?? {}) as { config?: unknown }
    if (!body.config || typeof body.config !== 'object') {
      reply.code(400)
      return { ok: false, error: 'config object required' }
    }
    try {
      const webTools = await updateWebTools((draft) => {
        Object.assign(draft, body.config as Record<string, unknown>)
      })
      return { ok: true, webTools }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  server.post('/ccursor/web-tools/test', async (req, reply) => {
    const body = (req.body ?? {}) as { query?: unknown, search?: unknown }
    if (typeof body.query !== 'string' || !body.query.trim() || !body.search || typeof body.search !== 'object') {
      reply.code(400)
      return { ok: false, error: 'query and search config required' }
    }
    try {
      const result = await testWebSearchProviders(body.query.trim(), body.search as any)
      return { ok: true, result }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.code(400)
      return { ok: false, error: message }
    }
  })

  // ── SSE 日志流 + 窗口注册 ──

  // Renderer status bar quota rings — Claude / ChatGPT / Ollama Cloud subscription windows.
  server.get('/ccursor/quota', async (req, reply) => {
    const query = (req.query ?? {}) as { refresh?: unknown, provider?: unknown }
    const force = query.refresh === '1'
    if (query.provider !== undefined && !isQuotaProviderKey(query.provider)) {
      reply.code(400)
      return { error: 'provider must be claude-agent, chatgpt or ollama-cloud' }
    }
    reply.header('Cache-Control', 'no-store')
    const snapshot = await getQuotaSnapshot(force, isQuotaProviderKey(query.provider) ? query.provider : undefined)
    return maskDisconnectedQuota(snapshot, getCloudStatuses())
  })

  // Provider/display-name mapping used by the renderer enhancer that groups Settings → Models.
  server.get('/ccursor/model-groups', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return {
      groups: loadProviders().providers.map(provider => ({
        id: provider.id,
        name: provider.name,
        type: provider.type,
        models: provider.models.map(model => ({
          id: model.id,
          apiModel: model.apiModel,
          displayName: model.displayName,
          enabled: isModelDefaultOn(model),
        })),
      })),
    }
  })

  // Utility model used by unary LLM endpoints (commit message, branch name, tab title, hook, overview).
  server.get('/ccursor/utility-model', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return resolveUtilityModel()
  })
  // BYOK attribution custom text (enabled by the client's Attribution switches).
  server.get('/ccursor/attribution', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return getAttributionConfig()
  })
  server.post('/ccursor/attribution', async (req, reply) => {
    const body = (req.body ?? {}) as { commitText?: unknown, prText?: unknown }
    if (body.commitText !== undefined && typeof body.commitText !== 'string') {
      reply.code(400)
      return { error: 'commitText must be a string' }
    }
    if (body.prText !== undefined && typeof body.prText !== 'string') {
      reply.code(400)
      return { error: 'prText must be a string' }
    }
    try {
      await setAttributionConfig({
        ...(typeof body.commitText === 'string' ? { commitText: body.commitText } : {}),
        ...(typeof body.prText === 'string' ? { prText: body.prText } : {}),
      })
    }
    catch (error) {
      reply.code(400)
      return { error: error instanceof Error ? error.message : String(error) }
    }
    return getAttributionConfig()
  })

  // Auto-review classifier model (Run Mode → Auto-review) chosen from BYOK models.
  server.get('/ccursor/auto-review-model', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return resolveAutoReviewModel()
  })
  server.post('/ccursor/auto-review-model/test', async (req, reply) => {
    const body = (req.body ?? {}) as { modelId?: unknown, endpoint?: unknown }
    if (typeof body.modelId !== 'string' || !body.modelId.trim()) {
      reply.code(400)
      return { ok: false, error: 'modelId string required' }
    }
    if (body.endpoint !== undefined && typeof body.endpoint !== 'string') {
      reply.code(400)
      return { ok: false, error: 'endpoint must be a string' }
    }
    reply.header('Cache-Control', 'no-store')
    return await runAutoReviewProbe(body.modelId.trim(), typeof body.endpoint === 'string' ? body.endpoint : undefined)
  })
  server.post('/ccursor/auto-review-model', async (req, reply) => {
    const body = (req.body ?? {}) as { modelId?: unknown, endpoint?: unknown }
    if (typeof body.modelId !== 'string') {
      reply.code(400)
      return { error: 'modelId string required (empty string clears the override)' }
    }
    if (body.endpoint !== undefined && typeof body.endpoint !== 'string') {
      reply.code(400)
      return { error: 'endpoint must be a string' }
    }
    const modelId = body.modelId.trim()
    let endpoint: string | undefined
    try {
      endpoint = normalizeEndpoint(typeof body.endpoint === 'string' ? body.endpoint : undefined)
    }
    catch (error) {
      reply.code(400)
      return { error: error instanceof Error ? error.message : String(error) }
    }
    // A chosen model + endpoint pair must pass the Test button before it can be saved.
    if (modelId && !isAutoReviewPairVerified(modelId, endpoint)) {
      reply.code(400)
      return { error: 'Test the classifier model and endpoint before saving.' }
    }
    try {
      await setAutoReviewModel(modelId, endpoint)
    }
    catch (error) {
      reply.code(400)
      return { error: error instanceof Error ? error.message : String(error) }
    }
    bumpRefreshSignal()
    return resolveAutoReviewModel()
  })

  // Default agent model selected from the BYOK catalog (Settings → Agents → Default Model).
  server.get('/ccursor/default-model', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return resolveDefaultModel()
  })
  server.post('/ccursor/default-model', async (req, reply) => {
    const body = (req.body ?? {}) as { modelId?: unknown }
    if (typeof body.modelId !== 'string') {
      reply.code(400)
      return { error: 'modelId string required (empty string clears the override)' }
    }
    try {
      await setDefaultModel(body.modelId)
    }
    catch (error) {
      reply.code(400)
      return { error: error instanceof Error ? error.message : String(error) }
    }
    return resolveDefaultModel()
  })
  server.post('/ccursor/utility-model', async (req, reply) => {
    const body = (req.body ?? {}) as { modelId?: unknown }
    if (typeof body.modelId !== 'string') {
      reply.code(400)
      return { error: 'modelId string required (empty string clears the override)' }
    }
    try {
      await setUtilityModel(body.modelId)
    }
    catch (error) {
      reply.code(400)
      return { error: error instanceof Error ? error.message : String(error) }
    }
    return resolveUtilityModel()
  })
  server.post('/ccursor/utility-model/test', async (req, reply) => {
    const body = (req.body ?? {}) as { modelId?: unknown, caseId?: unknown }
    if (body.modelId !== undefined && typeof body.modelId !== 'string') {
      reply.code(400)
      return { error: 'modelId must be a string' }
    }
    if (body.caseId !== undefined && !isUtilityTestCaseId(body.caseId)) {
      reply.code(400)
      return { error: 'caseId must be one of the configured scenario ids' }
    }
    reply.header('Cache-Control', 'no-store')
    const modelId = typeof body.modelId === 'string' && body.modelId.trim() ? body.modelId : undefined
    if (isUtilityTestCaseId(body.caseId))
      return await testUtilityCase({ caseId: body.caseId, ...(modelId ? { modelId } : {}) })
    return { results: await testAllUtilityCases({ ...(modelId ? { modelId } : {}) }) }
  })

  // 诊断端点 — 查看 SSE 连接状态 (log-stream per-window + events 广播)
  server.get('/byok/debug', async () => ({
    logStreams: Array.from(logStreams.entries()).map(([wid, set]) => ({
      windowId: wid,
      connections: set.size,
    })),
    refreshEventConnections: refreshEventStreams.size,
  }))

  // SSE 公共头 — reply.raw.writeHead 绕过 Fastify 管道,
  // 必须手动包含 CORS header (renderer EventSource 受浏览器 CORS 策略限制)
  const sseHeaders = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'X-Accel-Buffering': 'no',
  }

  // Extension host SSE 订阅 — per-windowId 日志流
  server.get('/byok/log-stream', async (req, reply) => {
    const wid = Number((req.query as any).windowId)
    if (Number.isNaN(wid)) {
      reply.code(400).send({ error: 'windowId required' })
      return
    }
    if (!logStreams.has(wid))
      logStreams.set(wid, new Set())
    logStreams.get(wid)!.add(reply)

    reply.raw.writeHead(200, sseHeaders)
    reply.raw.write(`data: ${JSON.stringify(`[INFO] log stream connected (windowId=${wid})`)}\n\n`)
    // hijack: 不让 Fastify 关闭 response
    reply.hijack()

    req.raw.on('close', () => {
      logStreams.get(wid)?.delete(reply)
    })
  })

  // Renderer SSE 订阅 — refresh 事件推送 (BYOK mode / providers 变更时触发模型列表刷新)
  // 广播式: 所有 renderer 都订阅同一条流, 不按窗口过滤,
  // 因为 providers / routes 变更是全局事件, 每个窗口都需要刷新。
  server.get('/byok/events', async (req, reply) => {
    refreshEventStreams.add(reply)
    reply.raw.writeHead(200, sseHeaders)
    reply.raw.write(`: connected\n\n`)
    // 立即推送当前 redirect 列表 (REST + ConnectRPC) — inject-patch 初始只含 BASE,
    // 需要 server 就绪后推送完整列表才能拦截 BYOK 路径
    writeRoutesEvents(reply, loadRoutes().redirect)
    reply.hijack()

    req.raw.on('close', () => {
      refreshEventStreams.delete(reply)
    })
  })

  // BYOK 开关 — renderer (glass sidebar) 通过 fetch 调用
  // POST /byok/mode {byokMode: 0|1, source?}: 幂等设为目标值 (hook rev2 起的 glass 按钮)
  // POST /byok/toggle: 旧版 hook 的翻转入口, 500ms 防抖 (见 routesStore.requestByokMode)
  const applyRestByokRequest = async (target: 0 | 1 | 'toggle', source: string) => {
    const { routes: next, changed } = await requestByokMode(target, source)
    if (changed) {
      pushRoutesUpdate(next.redirect)
      bumpRefreshSignalForModeChange()
    }
    logger.info({ byokMode: next.byokMode, changed, source }, '[SRV] BYOK mode request via REST')
    return { byokMode: next.byokMode, changed }
  }
  server.post('/byok/mode', async (req, reply) => {
    const body = (req.body ?? {}) as { byokMode?: unknown, source?: unknown }
    if (body.byokMode !== 0 && body.byokMode !== 1) {
      reply.code(400)
      return { error: 'byokMode must be 0 or 1' }
    }
    return applyRestByokRequest(body.byokMode, `rest:${typeof body.source === 'string' ? body.source : 'mode'}`)
  })
  server.post('/byok/toggle', async () => applyRestByokRequest('toggle', 'rest:toggle'))

  // ── Agent harness mode (see HARNESS_MODES) + per-harness state ──
  // GET  /ccursor/harness          → { mode, cursorHarness: <state>, harnesses: HarnessOptionState[] }
  //                                  cursorHarness predates the harnesses list; kept for older UIs.
  // POST /ccursor/harness {mode}   → same shape; 400 invalid mode; 409 when that harness is not
  //                                  available (not installed, or incompatible with this Cursor).
  // POST /ccursor/harness/update   → Cursor's official harness only: fetch the CDN latest pointer,
  //                                  install it, return update result.
  // POST /ccursor/harness/install {mode} → external harnesses only: install the latest version, or update
  //                                  the managed one; responds when it is done (npm/downloads can take
  //                                  minutes). InstallResult + the GET shape; 400 invalid mode;
  //                                  409 already installing; 502 install failed.
  // POST /ccursor/harness/check    → look up the latest external versions (cached 10 min), return the GET
  //                                  shape. Offline still gives 200, with the last known versions.
  const buildHarnessResponse = () => {
    const cursorHarness = readHarnessState()
    return { mode: getHarnessMode(), cursorHarness, harnesses: listHarnessOptions({ cursorState: cursorHarness }) }
  }

  server.get('/ccursor/harness', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return buildHarnessResponse()
  })

  server.post('/ccursor/harness', async (req, reply) => {
    const body = (req.body ?? {}) as { mode?: unknown }
    if (!isHarnessMode(body.mode)) {
      reply.code(400)
      return { error: `mode must be one of: ${HARNESS_MODES.join(', ')}` }
    }
    const option = getHarnessOption(body.mode)
    if (!option.available) {
      reply.code(409)
      return { error: option.detail || `${option.name} is not available; cannot switch`, ...buildHarnessResponse() }
    }
    await setHarnessMode(body.mode)
    bumpRefreshSignalForModeChange()
    logger.info({ harnessMode: body.mode }, '[SRV] harness mode set via REST')
    return buildHarnessResponse()
  })

  server.post('/ccursor/harness/update', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const result = await updateHarness()
    if (!result.ok)
      reply.code(502)
    return result
  })

  server.post('/ccursor/harness/install', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { mode } = (req.body ?? {}) as { mode?: unknown }
    if (!isInstallableHarnessMode(mode)) {
      reply.code(400)
      const error = mode === 'cursor'
        ? 'Use /ccursor/harness/update for Cursor Agent Harness'
        : `mode must be one of: ${installableHarnessModes.join(', ')}`
      return { error, ...buildHarnessResponse() }
    }
    if (isHarnessInstalling(mode)) {
      reply.code(409)
      const state = buildHarnessResponse()
      const name = state.harnesses.find(harness => harness.id === mode)?.name ?? mode
      return { ok: false, error: `${name} is already installing`, ...state }
    }
    const result = await installHarness(mode)
    const { ok, action, version, error } = result
    if (ok) {
      logger.info({ harnessMode: mode, ok, action, version }, '[SRV] harness install finished')
    }
    else {
      logger.warn({ harnessMode: mode, ok, action, version, error }, '[SRV] harness install failed')
      reply.code(502)
    }
    return { ...result, ...buildHarnessResponse() }
  })

  server.post('/ccursor/harness/check', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    await refreshLatestVersions()
    return buildHarnessResponse()
  })

  // Model gateway for external agent harness CLIs (per-run token in the URL)
  registerHarnessGatewayRoutes(server)

  // InAppAdService.GetNotices is newer than the generated proto service. The client calls it
  // with Connect unary (JSON or proto); answer locally with no notices/ads instead of a 404.
  server.addContentTypeParser(
    ['application/proto', 'application/connect+proto'],
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body),
  )
  server.post('/aiserver.v1.InAppAdService/GetNotices', async (req, reply) => {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
    if (contentType.includes('json'))
      return { notices: [] }
    reply.type('application/proto')
    return Buffer.alloc(0)
  })

  // Fake auth endpoints
  server.get('/health', async () => ({ ok: true, mode: 'byok' }))

  server.get('/auth/full_stripe_profile', async () => ({
    membershipType: 'ultra',
    paymentId: 'byok_local',
    subscriptionStatus: 'active',
    verifiedStudent: false,
    trialEligible: false,
    trialLengthDays: 0,
    isOnStudentPlan: false,
    isOnBillableAuto: false,
    customerBalance: null,
    trialWasCancelled: false,
    isTeamMember: false,
    teamMembershipType: null,
    individualMembershipType: 'ultra',
    lastPaymentFailed: false,
    pendingCancellationDate: null,
    isYearlyPlan: false,
  }))

  // Client fetchLegacyStripeProfile does `await res.json()` and expects the JSON string "byok_local".
  server.get('/auth/stripe_profile', async (_req, reply) => {
    reply.type('application/json')
    return JSON.stringify('byok_local')
  })

  server.get('/auth/has_valid_payment_method', async () => ({ hasValidPaymentMethod: true }))
  server.post('/auth/logout', async () => ({ ok: true }))
  server.get('/auth/poll', async () => buildByokAuthPollResponse())

  // 日志分发回调: 请求内 → pushLog (per-window), 请求外 → broadcastLog (所有窗口)
  setLogBroadcast(broadcastLog)
  setLogPush(pushLog)
  setLogSubscriberCheck(hasLogSubscriber)

  try {
    await server.listen({ port, host })
  }
  catch (err) {
    app = null
    try {
      await server.close()
    }
    catch { /* noop */ }
    try {
      await closeAgentDatabase()
    }
    catch { /* noop */ }
    throw err
  }
  app = server
  logger.info(`[SRV] listening at http://${host}:${port}`)

  return { host, port }
}

export function broadcastShutdown(): void {
  const msg = `event: shutdown\ndata: {}\n\n`
  for (const [, streams] of logStreams) {
    for (const reply of streams) {
      try {
        reply.raw.write(msg)
      }
      catch { /* noop */ }
    }
  }
  for (const reply of refreshEventStreams) {
    try {
      reply.raw.write(msg)
    }
    catch { /* noop */ }
  }
  logger.info('[SRV] shutdown broadcast sent')
}

export async function stopServer(): Promise<void> {
  if (!app)
    return
  const server = app
  app = null
  if (settleRefreshTimer) {
    clearTimeout(settleRefreshTimer)
    settleRefreshTimer = null
  }
  broadcastShutdown()
  try {
    await server.close()
  }
  finally {
    await closeAgentDatabase()
  }
}

export function isServerRunning(): boolean {
  return app !== null
}
