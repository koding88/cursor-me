import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getQuotaSnapshot, parseClaudeUsage, parseOllamaCloudBalance, parseOllamaCloudPlan, parseOllamaCloudProfile, parseOpenAIUsage, queryChatGPTQuota, queryClaudeQuota, queryOllamaCloudQuota, resetQuotaCacheForTests, windowLabelFromSeconds } from '../cloud/quota'
import { resetCredentialsCacheForTests, saveCredential } from '../config/credentialsStore'

let homeDir: string
const originalHome = process.env.CCURSOR_HOME

beforeEach(() => {
  homeDir = mkdtempSync(join(tmpdir(), 'ccursor-quota-test-'))
  process.env.CCURSOR_HOME = homeDir
  resetCredentialsCacheForTests()
  resetQuotaCacheForTests()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetCredentialsCacheForTests()
  resetQuotaCacheForTests()
  if (originalHome === undefined)
    delete process.env.CCURSOR_HOME
  else
    process.env.CCURSOR_HOME = originalHome
  rmSync(homeDir, { recursive: true, force: true })
})

describe('claude quota', () => {
  it('parses Ultra plan with only the 7d window (five_hour is null)', () => {
    const parsed = parseClaudeUsage({
      five_hour: null,
      seven_day: { utilization: 11.0, resets_at: '2027-01-02T00:00:00+00:00' },
      extra_usage: { is_enabled: false, utilization: null },
    }, 'Ultra')
    expect(parsed.windows).toEqual([{
      key: 'seven_day',
      label: '7d',
      percentRemaining: 89,
      resetsAt: '2027-01-02T00:00:00.000Z',
    }])
    expect(parsed.plan).toBe('Ultra')
  })

  it('parses the Fable weekly_scoped limit from the usage limits list', () => {
    const parsed = parseClaudeUsage({
      five_hour: null,
      seven_day: { utilization: 13, resets_at: '2027-01-02T00:00:00+00:00' },
      limits: [
        { kind: 'weekly_all', percent: 13, resets_at: '2027-01-02T00:00:00+00:00', scope: null },
        {
          kind: 'weekly_scoped',
          percent: 0,
          resets_at: '2027-01-02T00:00:00+00:00',
          scope: { model: { id: null, display_name: 'Fable' } },
          is_active: false,
        },
      ],
    }, 'Ultra')
    expect(parsed.windows.map(w => [w.key, w.label, w.percentRemaining])).toEqual([
      ['seven_day', '7d', 87],
      ['weekly_fable', 'Fable', 100],
    ])
    expect(parsed.windows[1].resetsAt).toBe('2027-01-02T00:00:00.000Z')
  })

  it('returns 5h and 7d windows when both are reported', () => {
    const parsed = parseClaudeUsage({
      five_hour: { utilization: 42.4, resets_at: '2026-12-30T15:00:00Z' },
      seven_day: { utilization: 95, resets_at: '2027-01-02T00:00:00Z' },
    })
    expect(parsed.windows.map(w => [w.label, w.percentRemaining])).toEqual([['5h', 58], ['7d', 5]])
  })

  it('queries the OAuth usage endpoint with the CLI access token and maps max_20x to Ultra', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      five_hour: null,
      seven_day: { utilization: 11, resets_at: '2027-01-02T00:00:00Z' },
      limits: [
        { kind: 'weekly_all', percent: 11, resets_at: '2027-01-02T00:00:00Z' },
        { kind: 'weekly_scoped', percent: 0, resets_at: '2027-01-02T00:00:00Z', scope: { model: { display_name: 'Fable' } } },
      ],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const snap = await queryClaudeQuota(async () => ({
      accessToken: 'claude-token',
      subscriptionType: 'max',
      rateLimitTier: 'default_claude_max_20x',
    }))
    expect(snap.connected).toBe(true)
    expect(snap.plan).toBe('Ultra')
    expect(snap.windows.map(w => [w.label, w.percentRemaining])).toEqual([['7d', 89], ['Fable', 100]])
    const [url, init] = fetchMock.mock.calls[0] as any
    expect(url).toBe('https://api.anthropic.com/api/oauth/usage')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer claude-token')
    expect((init.headers as Record<string, string>)['anthropic-beta']).toBe('oauth-2025-04-20')
  })

  it('reports disconnected when no Claude credential exists', async () => {
    const snap = await queryClaudeQuota(async () => ({}))
    expect(snap.connected).toBe(false)
    expect(snap.windows).toEqual([])
  })
})

describe('chatgpt quota', () => {
  it('parses primary 5h and secondary 7d windows from wham usage', () => {
    const observed = Date.parse('2026-12-30T08:00:00Z')
    const parsed = parseOpenAIUsage({
      plan_type: 'pro',
      rate_limit: {
        primary_window: { used_percent: 42, limit_window_seconds: 18000, reset_at: 1798723200 },
        secondary_window: { used_percent: 7, limit_window_seconds: 604800, reset_after_seconds: 3600 },
      },
    }, observed)
    expect(parsed.plan).toBe('pro')
    expect(parsed.windows.map(w => [w.label, w.percentRemaining])).toEqual([['5h', 58], ['7d', 93]])
    expect(parsed.windows[1].resetsAt).toBe('2026-12-30T09:00:00.000Z')
  })

  it('labels durations and falls back to monthly spend limit', () => {
    expect(windowLabelFromSeconds(18000)).toBe('5h')
    expect(windowLabelFromSeconds(604800)).toBe('7d')
    expect(windowLabelFromSeconds(2592000)).toBe('30d')
    const parsed = parseOpenAIUsage({
      rate_limit: null,
      spend_control: { individual_limit: { remaining_percent: 35, resets_at: '2027-01-15T00:00:00Z' } },
    })
    expect(parsed.windows.map(w => [w.label, w.percentRemaining])).toEqual([['30d', 35]])
  })

  it('queries wham/usage with account id from JWT and stores no secret in the snapshot', async () => {
    const payload = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-123' } })).toString('base64url')
    const token = `h.${payload}.s`
    saveCredential({
      provider: 'chatgpt',
      accessToken: token,
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
      metadata: { clientID: 'client-1' },
      updatedAt: Date.now(),
    })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      rate_limit: {
        primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_at: 1798723200 },
      },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const snap = await queryChatGPTQuota()
    expect(snap.connected).toBe(true)
    expect(snap.windows.map(w => [w.label, w.percentRemaining])).toEqual([['5h', 80]])
    expect(JSON.stringify(snap)).not.toContain('acct-123')
    const [url, init] = fetchMock.mock.calls[0] as any
    expect(url).toBe('https://chatgpt.com/backend-api/wham/usage')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`)
    expect((init.headers as Record<string, string>)['ChatGPT-Account-Id']).toBe('acct-123')
  })
})

describe('ollama cloud quota', () => {
  it('parses legacy session (5h) and weekly (7d) limits', () => {
    const windows = parseOllamaCloudBalance({
      included: {
        session: { remaining_percent: 94.05, resets_at: '2026-12-30T12:00:00Z' },
        weekly: { remaining_percent: 88.69, resets_at: '2027-01-04T00:00:00Z' },
      },
      purchased: { balance_usd: 0 },
    })
    expect(windows).toEqual([
      { key: 'five_hour', label: '5h', percentRemaining: 94, resetsAt: '2026-12-30T12:00:00.000Z' },
      { key: 'seven_day', label: '7d', percentRemaining: 89, resetsAt: '2027-01-04T00:00:00.000Z' },
    ])
  })

  it('parses credit plan monthly share', () => {
    const windows = parseOllamaCloudBalance({
      included: {
        balance_usd: 15,
        allowance_usd: 20,
        period: { from: '2026-12-01T00:00:00Z', until: '2027-01-01T00:00:00Z' },
      },
    })
    expect(windows).toEqual([{ key: 'monthly', label: '30d', percentRemaining: 75, resetsAt: '2027-01-01T00:00:00.000Z' }])
  })

  it('parses the Ollama plan label and capitalizes unknown tiers', () => {
    expect(parseOllamaCloudPlan({ Plan: 'max' })).toBe('Max')
    expect(parseOllamaCloudPlan({ plan: 'pro' })).toBe('Pro')
    expect(parseOllamaCloudPlan({ Plan: 'team' })).toBe('Team')
    expect(parseOllamaCloudPlan({ Plan: 'free' })).toBe('Free')
    expect(parseOllamaCloudPlan({ Plan: 'enterprise' })).toBe('Enterprise')
    expect(parseOllamaCloudPlan({})).toBeUndefined()
  })

  it('parses the Ollama Cloud account profile from /api/me', () => {
    expect(parseOllamaCloudProfile({ Email: 'ollama@seanli.fyi', Name: 'seanollama', Plan: 'max' })).toEqual({
      email: 'ollama@seanli.fyi',
      name: 'seanollama',
      plan: 'Max',
    })
    expect(parseOllamaCloudProfile({ plan: 'pro', email: ' a@b.c ' })).toEqual({ email: 'a@b.c', plan: 'Pro' })
    expect(parseOllamaCloudProfile({})).toEqual({})
  })

  it('queries balance and account plan with the saved API key', async () => {
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-key', expiresAt: 0, updatedAt: Date.now() })
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (String(url).endsWith('/api/me'))
        return new Response(JSON.stringify({ Plan: 'max' }), { status: 200 })
      return new Response(JSON.stringify({
        included: {
          session: { remaining_percent: 94.05, resets_at: '2026-12-30T12:00:00Z' },
          weekly: { remaining_percent: 88.69, resets_at: '2027-01-04T00:00:00Z' },
        },
      }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const snap = await queryOllamaCloudQuota()
    expect(snap.connected).toBe(true)
    expect(snap.plan).toBe('Max')
    expect(snap.windows.map(w => [w.label, w.percentRemaining])).toEqual([['5h', 94], ['7d', 89]])
    const [url, init] = fetchMock.mock.calls[0] as any
    expect(url).toBe('https://ollama.com/api/balance')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ollama-key')
    const accountCall = fetchMock.mock.calls.find(([candidate]) => String(candidate).endsWith('/api/me'))
    expect(accountCall).toBeDefined()
    expect(accountCall![1]?.method).toBe('POST')
    expect((accountCall![1]?.headers as Record<string, string>).Authorization).toBe('Bearer ollama-key')
  })
})

describe('quota snapshot cache', () => {
  it('keeps the last good windows as stale when a forced refresh fails (HTTP 429)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T08:00:00Z'))
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-key', expiresAt: 0, updatedAt: Date.now() })
    let call = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/api/me'))
        return new Response(JSON.stringify({ Plan: 'max' }), { status: 200 })
      call += 1
      if (call === 1)
        return new Response(JSON.stringify({ included: { session: { remaining_percent: 93 }, weekly: { remaining_percent: 88 } } }), { status: 200 })
      return new Response('rate limited', { status: 429 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await getQuotaSnapshot(false)
    expect(first.providers['ollama-cloud'].windows.map(w => w.percentRemaining)).toEqual([93, 88])
    expect(first.providers['ollama-cloud'].stale).toBeUndefined()

    // A click within the force cooldown is served from cache, not a second upstream hit.
    vi.setSystemTime(new Date('2026-12-30T08:00:10Z'))
    await getQuotaSnapshot(true)
    expect(call).toBe(1)

    // Past the cooldown the forced refresh hits the 429 but keeps showing the last good reading.
    vi.setSystemTime(new Date('2026-12-30T08:01:00Z'))
    const stale = await getQuotaSnapshot(true)
    const snap = stale.providers['ollama-cloud']
    expect(call).toBe(2)
    expect(snap.windows.map(w => w.percentRemaining)).toEqual([93, 88])
    expect(snap.stale).toBe(true)
    expect(snap.error).toContain('429')
    vi.useRealTimers()
  })

  it('refreshes only the requested provider while others keep their cached reading', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T08:00:00Z'))
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-key', expiresAt: 0, updatedAt: Date.now() })
    saveCredential({
      provider: 'chatgpt',
      accessToken: 'chatgpt-token',
      expiresAt: Date.now() + 3600_000,
      metadata: { chatgptAccountId: 'acct-1' },
      updatedAt: Date.now(),
    })
    let chatgptCalls = 0
    let ollamaCalls = 0
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url)
      if (target.includes('/backend-api/wham/usage')) {
        chatgptCalls += 1
        return new Response(JSON.stringify({
          rate_limit: { primary_window: { limit_window_seconds: 18000, used_percent: 10 } },
        }), { status: 200 })
      }
      if (target.endsWith('/api/balance')) {
        ollamaCalls += 1
        return new Response(JSON.stringify({ included: { session: { remaining_percent: 90 } } }), { status: 200 })
      }
      if (target.endsWith('/api/me'))
        return new Response(JSON.stringify({ Plan: 'max' }), { status: 200 })
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await getQuotaSnapshot(false)
    expect(chatgptCalls).toBe(1)
    expect(ollamaCalls).toBe(1)

    vi.setSystemTime(new Date('2026-12-30T08:01:01Z'))
    const onlyOllama = await getQuotaSnapshot(true, 'ollama-cloud')
    expect(ollamaCalls).toBe(2)
    expect(chatgptCalls).toBe(1)
    expect(onlyOllama.providers['ollama-cloud'].windows.map(w => w.label)).toEqual(['5h'])
    expect(onlyOllama.providers.chatgpt.windows.map(w => w.label)).toEqual(['5h'])

    vi.setSystemTime(new Date('2026-12-30T08:02:02Z'))
    await getQuotaSnapshot(true)
    expect(ollamaCalls).toBe(3)
    expect(chatgptCalls).toBe(2)
    vi.useRealTimers()
  })

  it('serves normal polls from cache for five minutes instead of hitting upstream every minute', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T08:00:00Z'))
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-key', expiresAt: 0, updatedAt: Date.now() })
    let call = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/api/me'))
        return new Response(JSON.stringify({ Plan: 'max' }), { status: 200 })
      call += 1
      return new Response(JSON.stringify({
        included: { session: { remaining_percent: 93 }, weekly: { remaining_percent: 88 } },
      }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await getQuotaSnapshot(false)
    expect(call).toBe(1)

    vi.setSystemTime(new Date('2026-12-30T08:02:00Z'))
    const cached = await getQuotaSnapshot(false)
    expect(cached.providers['ollama-cloud'].windows.map(w => w.percentRemaining)).toEqual([93, 88])
    expect(call).toBe(1)

    vi.setSystemTime(new Date('2026-12-30T08:05:01Z'))
    await getQuotaSnapshot(false)
    expect(call).toBe(2)
    vi.useRealTimers()
  })

  it('backs off on HTTP 429 even for forced refresh and honors Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T08:00:00Z'))
    saveCredential({ provider: 'ollama-cloud', accessToken: 'ollama-key', expiresAt: 0, updatedAt: Date.now() })
    let call = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/api/me'))
        return new Response(JSON.stringify({ Plan: 'max' }), { status: 200 })
      call += 1
      if (call === 1)
        return new Response(JSON.stringify({ included: { session: { remaining_percent: 93 }, weekly: { remaining_percent: 88 } } }), { status: 200 })
      if (call === 2)
        return new Response('rate limited', { status: 429, headers: { 'Retry-After': '120' } })
      return new Response(JSON.stringify({ included: { session: { remaining_percent: 90 }, weekly: { remaining_percent: 85 } } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await getQuotaSnapshot(false)
    expect(call).toBe(1)

    vi.setSystemTime(new Date('2026-12-30T08:01:01Z'))
    const limited = await getQuotaSnapshot(true)
    expect(call).toBe(2)
    expect(limited.providers['ollama-cloud'].stale).toBe(true)
    expect(limited.providers['ollama-cloud'].error).toContain('429')

    // 60s after the 429 is still inside Retry-After: 120, so forced refresh must not call upstream.
    vi.setSystemTime(new Date('2026-12-30T08:02:01Z'))
    const stillLimited = await getQuotaSnapshot(true)
    expect(call).toBe(2)
    expect(stillLimited.providers['ollama-cloud'].stale).toBe(true)
    expect(stillLimited.providers['ollama-cloud'].error).toContain('429')

    // Past the Retry-After window, a forced refresh may try again and recover.
    vi.setSystemTime(new Date('2026-12-30T08:03:02Z'))
    const recovered = await getQuotaSnapshot(true)
    expect(call).toBe(3)
    expect(recovered.providers['ollama-cloud'].windows.map(w => w.percentRemaining)).toEqual([90, 85])
    expect(recovered.providers['ollama-cloud'].stale).toBeUndefined()
    vi.useRealTimers()
  })
})
