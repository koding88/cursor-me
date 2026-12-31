// language: TypeScript, file: src/server/cloud/quota.ts, target: Cursor++ BYOK server (Node)
/**
 * Subscription quota readers for the three cloud providers:
 * - Claude Agent: Claude Code CLI OAuth token → Anthropic OAuth usage endpoint (5h / 7d windows).
 * - ChatGPT: stored ChatGPT token → chatgpt.com wham/usage (5h / 7d windows).
 * - Ollama Cloud: API key → ollama.com/api/balance (session 5h + weekly 7d; credit plans monthly).
 *
 * Endpoint shapes follow slkiser/opencode-quota (MIT). Results are cached for a short TTL so
 * the status bar can poll without tripping provider rate limits.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { version as APP_VERSION } from '../../../package.json'
import { getCredential, saveCredential } from '../config/credentialsStore'
import { logger } from '../logger'
import { getValidCredential } from './auth'

const APP_UA = `Cursor++/${APP_VERSION}`
const execFileAsync = promisify(execFile)

const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const CLAUDE_CREDENTIALS_SERVICE = 'Claude Code-credentials'
const CHATGPT_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const OLLAMA_BALANCE_URL = 'https://ollama.com/api/balance'
const OLLAMA_ACCOUNT_URL = 'https://ollama.com/api/me'

export interface QuotaWindow {
  key: string
  label: string
  /** 0-100, share of the window still available. */
  percentRemaining: number
  resetsAt?: string
}

export interface QuotaProviderSnapshot {
  connected: boolean
  windows: QuotaWindow[]
  plan?: string
  error?: string
  /** Windows are the last good reading kept after a transient failure (e.g. HTTP 429). */
  stale?: boolean
  account?: { email?: string, name?: string }
  updatedAt: number
}

export type QuotaProviderKey = 'claude-agent' | 'chatgpt' | 'ollama-cloud'

export function isQuotaProviderKey(value: unknown): value is QuotaProviderKey {
  return value === 'claude-agent' || value === 'chatgpt' || value === 'ollama-cloud'
}

export interface QuotaSnapshot {
  updatedAt: number
  providers: Record<QuotaProviderKey, QuotaProviderSnapshot>
}

interface UsageWindow {
  percentRemaining: number
  resetsAt?: string
}

function finite(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isFinite(n) ? n : undefined
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function isoTime(value: unknown): string | undefined {
  if (typeof value !== 'string')
    return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

function epochSecondsToIso(value: unknown): string | undefined {
  const n = finite(value)
  if (n === undefined || n <= 0)
    return undefined
  const ms = Math.round(n * 1000)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

interface RateLimitMeta {
  status: number
  retryAfterMs?: number
}

/** 429 metadata kept out of the public snapshot JSON (read by getProviderQuota). */
const rateLimitMeta = new WeakMap<QuotaProviderSnapshot, RateLimitMeta>()

function parseRetryAfterMs(value: string | null, now = Date.now()): number | undefined {
  const trimmed = value?.trim()
  if (!trimmed)
    return undefined
  const ms = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)
    ? Number(trimmed) * 1000
    : Date.parse(trimmed) - now
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

function errorSnapshot(error: string, response: Response): QuotaProviderSnapshot {
  const snapshot: QuotaProviderSnapshot = { connected: true, windows: [], error, updatedAt: Date.now() }
  if (response.status === 429)
    rateLimitMeta.set(snapshot, { status: 429, retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')) })
  return snapshot
}

// ── Claude (Anthropic OAuth usage) ──

interface ClaudeCredential {
  accessToken?: string
  subscriptionType?: string
  rateLimitTier?: string
  expiresAt?: number
}

function parseClaudeCredential(raw: string): ClaudeCredential {
  const trimmed = raw.trim()
  if (!trimmed)
    return {}
  if (!trimmed.startsWith('{')) {
    // Keychain may hold the bare token.
    return { accessToken: trimmed }
  }
  try {
    const root = recordOf(JSON.parse(trimmed))
    const oauth = recordOf(root?.claudeAiOauth) ?? recordOf(root?.oauth) ?? root
    const token = oauth?.accessToken ?? oauth?.access_token ?? oauth?.token
    const rateLimitTier = typeof oauth?.rateLimitTier === 'string'
      ? oauth.rateLimitTier
      : typeof oauth?.rate_limit_tier === 'string' ? oauth.rate_limit_tier : undefined
    return {
      ...(typeof token === 'string' && token ? { accessToken: token } : {}),
      ...(typeof oauth?.subscriptionType === 'string' ? { subscriptionType: oauth.subscriptionType } : {}),
      ...(rateLimitTier ? { rateLimitTier } : {}),
      ...(finite(oauth?.expiresAt) !== undefined ? { expiresAt: finite(oauth?.expiresAt) } : {}),
    }
  }
  catch {
    return {}
  }
}

async function readClaudeCredential(): Promise<ClaudeCredential> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('security', ['find-generic-password', '-s', CLAUDE_CREDENTIALS_SERVICE, '-w'], { timeout: 4000 })
      const fromKeychain = parseClaudeCredential(stdout)
      if (fromKeychain.accessToken)
        return fromKeychain
    }
    catch {
      // Keychain entry missing or locked; try the credentials file below.
    }
  }
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  for (const file of [join(configDir, '.credentials.json'), join(homedir(), '.claude', '.credentials.json')]) {
    try {
      if (!existsSync(file))
        continue
      const parsed = parseClaudeCredential(readFileSync(file, 'utf-8'))
      if (parsed.accessToken)
        return parsed
    }
    catch {
      // unreadable file: keep looking
    }
  }
  return {}
}

function resolveClaudePlanLabel(cred: ClaudeCredential, payload: unknown): string | undefined {
  const tier = cred.rateLimitTier?.toLowerCase()
  if (tier?.includes('max_20x'))
    return 'Ultra'
  if (tier?.includes('max_5x'))
    return 'Max 5x'
  const subscription = cred.subscriptionType?.toLowerCase()
  if (subscription === 'max') {
    const root = recordOf(payload)
    // Ultra/Max 20x reports no 5-hour window (five_hour: null) and a weekly window.
    if (root && 'five_hour' in root && root.five_hour === null)
      return 'Ultra'
    return 'Max'
  }
  if (!cred.subscriptionType)
    return undefined
  if (subscription === 'pro' || subscription === 'team' || subscription === 'enterprise' || subscription === 'free')
    return cred.subscriptionType.charAt(0).toUpperCase() + cred.subscriptionType.slice(1)
  return cred.subscriptionType
}

/** The `weekly_scoped` limit for the Fable model in the OAuth usage `limits` list. */
function parseFableWeeklyWindow(root: Record<string, unknown>): UsageWindow | undefined {
  const limits = root.limits
  if (!Array.isArray(limits))
    return undefined
  for (const raw of limits) {
    const limit = recordOf(raw)
    if (!limit || limit.kind !== 'weekly_scoped')
      continue
    const model = recordOf(recordOf(limit.scope)?.model)
    const displayName = model?.display_name ?? model?.displayName
    if (typeof displayName !== 'string' || displayName.toLowerCase() !== 'fable')
      continue
    const used = finite(limit.percent) ?? finite(limit.percent_precise) ?? finite(limit.percentPrecise)
    if (used === undefined)
      continue
    const resetsAt = isoTime(limit.resets_at ?? limit.resetsAt)
    return { percentRemaining: clampPercent(100 - used), ...(resetsAt ? { resetsAt } : {}) }
  }
  return undefined
}

/** Parses the Anthropic OAuth usage reply (five_hour / seven_day / Fable; a plan without a window sends null). */
export function parseClaudeUsage(payload: unknown, plan?: string): { windows: QuotaWindow[], plan?: string } {
  const root = recordOf(payload)
  if (!root)
    return { windows: [] }
  const candidates = [root, recordOf(root.usage), recordOf(root.quota), recordOf(root.rate_limits)].filter(Boolean) as Array<Record<string, unknown>>
  let source: Record<string, unknown> | undefined
  for (const candidate of candidates) {
    if ('five_hour' in candidate || 'fiveHour' in candidate || 'seven_day' in candidate || 'sevenDay' in candidate) {
      source = candidate
      break
    }
  }
  if (!source)
    return { windows: [], ...(plan ? { plan } : {}) }

  const readWindow = (snake: string, camel: string): { present: boolean, window?: UsageWindow } => {
    const value = source![snake] !== undefined ? source![snake] : source![camel]
    if (value === null || value === undefined)
      return { present: value === null }
    const rec = recordOf(value)
    if (!rec)
      return { present: false }
    const used = finite(rec.utilization) ?? finite(rec.used_percentage) ?? finite(rec.used_percent) ?? finite(rec.percent)
    if (used === undefined)
      return { present: false }
    const resetsAt = isoTime(rec.resets_at ?? rec.resetsAt ?? rec.reset_at ?? rec.resetAt)
    return { present: true, window: { percentRemaining: clampPercent(100 - used), ...(resetsAt ? { resetsAt } : {}) } }
  }

  const fiveHour = readWindow('five_hour', 'fiveHour')
  const sevenDay = readWindow('seven_day', 'sevenDay')
  const windows: QuotaWindow[] = []
  if (fiveHour.window)
    windows.push({ key: 'five_hour', label: '5h', ...fiveHour.window })
  if (sevenDay.window)
    windows.push({ key: 'seven_day', label: '7d', ...sevenDay.window })
  const fableWeekly = parseFableWeeklyWindow(source)
  if (fableWeekly)
    windows.push({ key: 'weekly_fable', label: 'Fable', ...fableWeekly })
  return { windows, ...(plan ? { plan } : {}) }
}

export async function queryClaudeQuota(readCredential: () => Promise<ClaudeCredential> = readClaudeCredential): Promise<QuotaProviderSnapshot> {
  const cred = await readCredential()
  if (!cred.accessToken)
    return { connected: false, windows: [], updatedAt: Date.now() }
  if (cred.expiresAt !== undefined && cred.expiresAt < Date.now())
    return { connected: true, windows: [], error: 'Claude login expired. Run `claude auth login`.', updatedAt: Date.now() }
  try {
    const response = await fetch(CLAUDE_USAGE_URL, {
      headers: {
        'Authorization': `Bearer ${cred.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'Accept': 'application/json',
        'User-Agent': APP_UA,
      },
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    if (!response.ok) {
      const error = response.status === 401 || response.status === 403
        ? 'Claude usage request was rejected. Run `claude auth login`.'
        : `Claude usage request failed: HTTP ${response.status}`
      return errorSnapshot(error, response)
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    }
    catch {
      json = undefined
    }
    const parsed = parseClaudeUsage(json, resolveClaudePlanLabel(cred, json))
    return { connected: true, windows: parsed.windows, ...(parsed.plan ? { plan: parsed.plan } : {}), updatedAt: Date.now() }
  }
  catch (err) {
    return { connected: true, windows: [], error: `Claude usage request failed: ${err instanceof Error ? err.message : String(err)}`, updatedAt: Date.now() }
  }
}

// ── ChatGPT (wham usage) ──

function decodeJwtPayload(token: string): Record<string, any> | undefined {
  const parts = token.split('.')
  if (parts.length !== 3)
    return undefined
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'))
  }
  catch {
    return undefined
  }
}

function chatgptAccountId(token: string, metadataAccountId?: unknown): string | undefined {
  if (typeof metadataAccountId === 'string' && metadataAccountId)
    return metadataAccountId
  const payload = decodeJwtPayload(token)
  if (!payload)
    return undefined
  const authClaims = recordOf(payload['https://api.openai.com/auth'])
  const id = authClaims?.chatgpt_account_id ?? payload.chatgpt_account_id ?? payload.account_id
  return typeof id === 'string' && id ? id : undefined
}

/** Window label from its duration in seconds: 18000 → 5h, 604800 → 7d. */
export function windowLabelFromSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0)
    return 'window'
  if (seconds % 86400 === 0)
    return `${seconds / 86400}d`
  if (seconds % 3600 === 0)
    return `${seconds / 3600}h`
  if (seconds % 60 === 0)
    return `${seconds / 60}m`
  return `${Math.round(seconds)}s`
}

/** Parses ChatGPT wham/usage: rate_limit.primary_window / secondary_window → remaining percent. */
export function parseOpenAIUsage(payload: unknown, observedAtMs = Date.now()): { windows: QuotaWindow[], plan?: string } {
  const root = recordOf(payload)
  if (!root)
    return { windows: [] }
  const rateLimit = recordOf(root.rate_limit)
  type Sized = QuotaWindow & { seconds: number }
  const sized: Sized[] = []
  for (const raw of [rateLimit?.primary_window, rateLimit?.secondary_window]) {
    const win = recordOf(raw)
    if (!win)
      continue
    const seconds = finite(win.limit_window_seconds)
    const used = finite(win.used_percent)
    if (seconds === undefined || seconds <= 0 || used === undefined)
      continue
    let resetsAt = epochSecondsToIso(win.reset_at)
    if (!resetsAt) {
      const resetAfter = finite(win.reset_after_seconds)
      if (resetAfter !== undefined && resetAfter > 0)
        resetsAt = new Date(observedAtMs + Math.round(resetAfter * 1000)).toISOString()
    }
    sized.push({
      key: `window_${seconds}`,
      label: windowLabelFromSeconds(seconds),
      seconds,
      percentRemaining: clampPercent(100 - used),
      ...(resetsAt ? { resetsAt } : {}),
    })
  }
  const spend = recordOf(recordOf(root.spend_control)?.individual_limit)
  if (spend) {
    const remaining = finite(spend.remaining_percent)
    if (remaining !== undefined && !sized.some(w => w.seconds === 2_592_000 || w.seconds === 2_628_000 || w.seconds === 2_678_400)) {
      const resetsAt = isoTime(spend.resets_at)
      sized.push({
        key: 'monthly',
        label: '30d',
        seconds: 2_592_000,
        percentRemaining: clampPercent(remaining),
        ...(resetsAt ? { resetsAt } : {}),
      })
    }
  }
  sized.sort((a, b) => a.seconds - b.seconds)
  const plan = typeof root.plan_type === 'string' && root.plan_type ? root.plan_type : undefined
  return {
    windows: sized.map(({ seconds: _seconds, ...win }) => win),
    ...(plan ? { plan } : {}),
  }
}

export async function queryChatGPTQuota(): Promise<QuotaProviderSnapshot> {
  const stored = getCredential('chatgpt')
  if (!stored)
    return { connected: false, windows: [], updatedAt: Date.now() }
  let cred = stored
  try {
    cred = await getValidCredential('chatgpt')
  }
  catch (err) {
    return { connected: true, windows: [], error: err instanceof Error ? err.message : String(err), updatedAt: Date.now() }
  }
  const accountId = chatgptAccountId(cred.accessToken, cred.metadata?.chatgptAccountId ?? cred.metadata?.accountId)
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${cred.accessToken}`,
    'User-Agent': APP_UA,
    'Accept': 'application/json',
  }
  if (accountId)
    headers['ChatGPT-Account-Id'] = accountId
  try {
    const response = await fetch(CHATGPT_USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) })
    const text = await response.text()
    if (!response.ok) {
      const error = response.status === 401 || response.status === 403
        ? 'ChatGPT usage request was rejected. Sign in with ChatGPT again.'
        : `ChatGPT usage request failed: HTTP ${response.status}`
      return errorSnapshot(error, response)
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    }
    catch {
      json = undefined
    }
    const parsed = parseOpenAIUsage(json)
    return { connected: true, windows: parsed.windows, ...(parsed.plan ? { plan: parsed.plan } : {}), updatedAt: Date.now() }
  }
  catch (err) {
    return { connected: true, windows: [], error: `ChatGPT usage request failed: ${err instanceof Error ? err.message : String(err)}`, updatedAt: Date.now() }
  }
}

// ── Ollama Cloud (balance) ──

/** Parses Ollama Cloud balance: legacy session (5h) + weekly (7d) limits, or credit plan monthly share. */
export function parseOllamaCloudBalance(payload: unknown): QuotaWindow[] {
  const root = recordOf(payload)
  if (!root)
    return []
  const included = recordOf(root.included)
  const windows: QuotaWindow[] = []
  const readWindow = (value: unknown): { percentRemaining: number, resetsAt?: string } | undefined => {
    const rec = recordOf(value)
    if (!rec)
      return undefined
    const remaining = finite(rec.remaining_percent)
    if (remaining === undefined || remaining < 0 || remaining > 100)
      return undefined
    const resetsAt = isoTime(rec.resets_at)
    return { percentRemaining: clampPercent(remaining), ...(resetsAt ? { resetsAt } : {}) }
  }
  const session = readWindow(included?.session)
  if (session)
    windows.push({ key: 'five_hour', label: '5h', ...session })
  const weekly = readWindow(included?.weekly)
  if (weekly)
    windows.push({ key: 'seven_day', label: '7d', ...weekly })
  const balanceUsd = finite(included?.balance_usd)
  const allowanceUsd = finite(included?.allowance_usd)
  if (balanceUsd !== undefined && allowanceUsd !== undefined && allowanceUsd > 0) {
    const period = recordOf(included?.period)
    const resetsAt = isoTime(period?.until)
    windows.push({
      key: 'monthly',
      label: '30d',
      percentRemaining: clampPercent((balanceUsd / allowanceUsd) * 100),
      ...(resetsAt ? { resetsAt } : {}),
    })
  }
  return windows
}

/** Plan tiers from Ollama's `/api/me` (`Plan`: free / pro / max / team / ...), best-effort. */
export function parseOllamaCloudPlan(payload: unknown): string | undefined {
  const root = recordOf(payload)
  const raw = root?.Plan ?? root?.plan
  if (typeof raw !== 'string' || !raw.trim())
    return undefined
  const value = raw.trim()
  const known: Record<string, string> = {
    free: 'Free',
    pro: 'Pro',
    max: 'Max',
    team: 'Team',
    enterprise: 'Enterprise',
  }
  return known[value.toLowerCase()] ?? value.charAt(0).toUpperCase() + value.slice(1)
}

export interface OllamaCloudProfile {
  plan?: string
  email?: string
  name?: string
}

/** Account identity from Ollama's `/api/me`: email, display name and plan tier. */
export function parseOllamaCloudProfile(payload: unknown): OllamaCloudProfile {
  const root = recordOf(payload)
  if (!root)
    return {}
  const emailRaw = root.Email ?? root.email
  const nameRaw = root.Name ?? root.name
  const email = typeof emailRaw === 'string' && emailRaw.trim() ? emailRaw.trim() : undefined
  const name = typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : undefined
  const plan = parseOllamaCloudPlan(root)
  return {
    ...(plan ? { plan } : {}),
    ...(email ? { email } : {}),
    ...(name ? { name } : {}),
  }
}

async function fetchOllamaCloudProfile(accessToken: string): Promise<OllamaCloudProfile> {
  try {
    const response = await fetch(OLLAMA_ACCOUNT_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': APP_UA,
      },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok)
      return {}
    const text = await response.text()
    try {
      return parseOllamaCloudProfile(JSON.parse(text))
    }
    catch {
      return {}
    }
  }
  catch {
    return {}
  }
}

export async function queryOllamaCloudQuota(): Promise<QuotaProviderSnapshot> {
  const cred = getCredential('ollama-cloud')
  if (!cred)
    return { connected: false, windows: [], updatedAt: Date.now() }
  try {
    const response = await fetch(OLLAMA_BALANCE_URL, {
      headers: { 'Authorization': `Bearer ${cred.accessToken}`, 'Accept': 'application/json', 'User-Agent': APP_UA },
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    if (!response.ok) {
      const error = response.status === 401 || response.status === 403
        ? 'Ollama Cloud rejected this API key. Save a new key in the Cursor++ panel.'
        : `Ollama Cloud balance request failed: HTTP ${response.status}`
      return errorSnapshot(error, response)
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    }
    catch {
      json = undefined
    }
    const profile = await fetchOllamaCloudProfile(cred.accessToken)
    const currentAccount = cred.account ?? {}
    if (profile.email || profile.name) {
      const nextAccount = {
        ...currentAccount,
        ...(profile.email ? { email: profile.email } : {}),
        ...(profile.name ? { name: profile.name } : {}),
      }
      if (nextAccount.email !== currentAccount.email || nextAccount.name !== currentAccount.name) {
        try {
          saveCredential({ ...cred, account: nextAccount })
        }
        catch {}
      }
    }
    return {
      connected: true,
      windows: parseOllamaCloudBalance(json),
      ...(profile.plan ? { plan: profile.plan } : {}),
      ...(profile.email || profile.name ? { account: { ...(profile.email ? { email: profile.email } : {}), ...(profile.name ? { name: profile.name } : {}) } } : {}),
      updatedAt: Date.now(),
    }
  }
  catch (err) {
    return { connected: true, windows: [], error: `Ollama Cloud balance request failed: ${err instanceof Error ? err.message : String(err)}`, updatedAt: Date.now() }
  }
}

// ── Snapshot with short TTL cache ──

// Match OpenCode's quota plugin: normal polling checks upstream at most every 5 minutes.
// Anthropic's OAuth usage endpoint rate-limits aggressively per token when polled every minute.
const CACHE_TTL_MS = 5 * 60_000
// A forced refresh (status-bar click) is still throttled this long per provider.
const FORCE_COOLDOWN_MS = 60_000
// HTTP 429 backoff: 60s, 120s, 240s... capped at 15 minutes, or Retry-After if longer.
const RATE_LIMIT_BACKOFF_BASE_MS = 60_000
const RATE_LIMIT_BACKOFF_MAX_MS = 15 * 60_000
const cache = new Map<QuotaProviderKey, { at: number, value: QuotaProviderSnapshot }>()
const lastGood = new Map<QuotaProviderKey, QuotaProviderSnapshot>()
const lastUpstreamAt = new Map<QuotaProviderKey, number>()
const inflight = new Map<QuotaProviderKey, Promise<QuotaProviderSnapshot>>()
const rateLimitBackoff = new Map<QuotaProviderKey, { failures: number, retryAt: number, error: string }>()

const QUERIES: Record<QuotaProviderKey, () => Promise<QuotaProviderSnapshot>> = {
  'claude-agent': queryClaudeQuota,
  'chatgpt': queryChatGPTQuota,
  'ollama-cloud': queryOllamaCloudQuota,
}

/**
 * Keep the gauge from blanking on a transient error: when a fresh reply has no windows but the
 * provider is still connected and we have a previous good reading, show that reading as stale.
 */
function withFallback(key: QuotaProviderKey, value: QuotaProviderSnapshot): QuotaProviderSnapshot {
  if (value.windows.length > 0) {
    lastGood.set(key, value)
    return value
  }
  if (value.connected) {
    const good = lastGood.get(key)
    if (good && good.windows.length > 0) {
      return {
        connected: true,
        windows: good.windows,
        ...(good.plan ? { plan: good.plan } : {}),
        ...(good.account ? { account: good.account } : {}),
        ...(value.error ? { error: value.error } : {}),
        stale: true,
        updatedAt: good.updatedAt,
      }
    }
  }
  return value
}

async function getProviderQuota(key: QuotaProviderKey, force: boolean): Promise<QuotaProviderSnapshot> {
  const now = Date.now()
  const blocked = rateLimitBackoff.get(key)
  if (blocked && blocked.retryAt > now) {
    const good = lastGood.get(key)
    return withFallback(key, {
      connected: good?.connected ?? true,
      windows: [],
      ...(good?.plan ? { plan: good.plan } : {}),
      error: blocked.error,
      updatedAt: now,
    })
  }
  const effectiveForce = force && now - (lastUpstreamAt.get(key) ?? 0) >= FORCE_COOLDOWN_MS
  if (!effectiveForce) {
    const hit = cache.get(key)
    if (hit && now - hit.at < CACHE_TTL_MS)
      return hit.value
    const pending = inflight.get(key)
    if (pending)
      return pending
  }
  lastUpstreamAt.set(key, now)
  const promise = QUERIES[key]().catch((err): QuotaProviderSnapshot => ({
    connected: false,
    windows: [],
    error: err instanceof Error ? err.message : String(err),
    updatedAt: Date.now(),
  })).then((raw) => {
    const meta = rateLimitMeta.get(raw)
    if (meta?.status === 429) {
      const failures = (rateLimitBackoff.get(key)?.failures ?? 0) + 1
      const waitMs = Math.min(
        RATE_LIMIT_BACKOFF_MAX_MS,
        Math.max(RATE_LIMIT_BACKOFF_BASE_MS * 2 ** (failures - 1), meta.retryAfterMs ?? 0),
      )
      rateLimitBackoff.set(key, { failures, retryAt: Date.now() + waitMs, error: raw.error ?? 'HTTP 429' })
      logger.warn({ provider: key, failures, retryInMs: waitMs, retryAfterMs: meta.retryAfterMs }, '[QUOTA] upstream rate limited; backing off')
      inflight.delete(key)
      // Do not cache a 429 reply: once the cooldown ends the next request should try upstream again.
      return withFallback(key, raw)
    }
    rateLimitBackoff.delete(key)
    const value = withFallback(key, raw)
    cache.set(key, { at: Date.now(), value })
    inflight.delete(key)
    return value
  })
  inflight.set(key, promise)
  return promise
}

export async function getQuotaSnapshot(force = false, onlyProvider?: QuotaProviderKey): Promise<QuotaSnapshot> {
  const keys: QuotaProviderKey[] = ['claude-agent', 'chatgpt', 'ollama-cloud']
  const results = await Promise.all(keys.map((key) => {
    if (onlyProvider && key !== onlyProvider) {
      const cached = cache.get(key)?.value
      if (cached)
        return Promise.resolve(cached)
      const good = lastGood.get(key)
      if (good)
        return Promise.resolve(good)
    }
    return getProviderQuota(key, force && (!onlyProvider || key === onlyProvider))
  }))
  const providers = {} as Record<QuotaProviderKey, QuotaProviderSnapshot>
  keys.forEach((key, i) => {
    providers[key] = results[i]
  })
  return { updatedAt: Date.now(), providers }
}

/** Drop cached quota data after a credential changes so the next read queries upstream. */
export function invalidateQuotaCache(provider?: QuotaProviderKey): void {
  const keys: QuotaProviderKey[] = provider ? [provider] : ['claude-agent', 'chatgpt', 'ollama-cloud']
  for (const key of keys) {
    cache.delete(key)
    lastUpstreamAt.delete(key)
    rateLimitBackoff.delete(key)
  }
}

export function resetQuotaCacheForTests(): void {
  cache.clear()
  inflight.clear()
  lastGood.clear()
  lastUpstreamAt.clear()
  rateLimitBackoff.clear()
}
