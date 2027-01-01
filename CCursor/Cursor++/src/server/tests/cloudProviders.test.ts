import type { ProviderEntry } from '../data/defaults'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildChatGPTAuthorizeUrl, connectOllamaCloud, copilotEntitlementError, refreshChatGPTCredential, refreshGoogleCredential, revokeCloudCredential, startChatGPTLogin } from '../cloud/auth'
import { dpopProof, generateDPoPKey } from '../cloud/dpop'
import { fetchCloudModels, syncCloudProvider } from '../cloud/models'
import { getCloudStatuses, maskDisconnectedQuota } from '../cloud/status'
import { resetCapabilityResolverCacheForTests } from '../config/capabilityResolver'
import { resetCatalogCacheForTests, setCatalogForTests } from '../config/catalogStore'
import { deleteCredential, getCredential, getCredentialStatuses, resetCredentialsCacheForTests, saveCredential } from '../config/credentialsStore'
import { resetProvidersCacheForTests, setProvidersForTests } from '../config/providersStore'
import { GoogleAIUltraProvider } from '../handlers/llm/google-ai-plan'
import { resetProviderInstanceCache, resolveProviderRuntime } from '../handlers/llm/providerRuntime'
import { createZstdFetch } from '../handlers/llm/zstdFetch'
import { resolveModel, resolveModelProtocol } from '../handlers/models/mapper'

let homeDir: string
const originalHome = process.env.CCURSOR_HOME

beforeEach(() => {
  homeDir = mkdtempSync(join(tmpdir(), 'ccursor-cloud-test-'))
  process.env.CCURSOR_HOME = homeDir
  resetCredentialsCacheForTests()
  resetProvidersCacheForTests()
  resetProviderInstanceCache()
  resetCatalogCacheForTests()
  resetCapabilityResolverCacheForTests()
  setCatalogForTests([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetCredentialsCacheForTests()
  resetProvidersCacheForTests()
  resetProviderInstanceCache()
  if (originalHome === undefined)
    delete process.env.CCURSOR_HOME
  else
    process.env.CCURSOR_HOME = originalHome
  rmSync(homeDir, { recursive: true, force: true })
})

describe('cloud credentials store', () => {
  it('stores credentials with mode 0600 and exposes sanitized status', () => {
    saveCredential({
      provider: 'chatgpt',
      accessToken: 'secret-access',
      refreshToken: 'secret-refresh',
      expiresAt: Date.now() + 3600_000,
      account: { email: 'user@example.com' },
      metadata: { clientID: 'client-1' },
      updatedAt: Date.now(),
    })
    const file = join(homeDir, 'credentials.json')
    expect(readFileSync(file, 'utf-8')).toContain('secret-access')
    const status = getCredentialStatuses()
    expect(status.chatgpt.connected).toBe(true)
    expect(status.chatgpt.account?.email).toBe('user@example.com')
    expect(JSON.stringify(status)).not.toContain('secret-access')
    expect(JSON.stringify(status)).not.toContain('secret-refresh')
    deleteCredential('chatgpt')
    expect(getCredentialStatuses().chatgpt.connected).toBe(false)
  })
})

describe('cloud status', () => {
  it('reports Claude Agent disconnected after its provider entry is removed even while the CLI stays logged in', () => {
    const cliStatus = {
      connected: true,
      installed: true,
      account: { email: 'user@example.com' },
      method: 'cli',
    }
    expect(getCloudStatuses([], cliStatus)['claude-agent'].connected).toBe(false)
    const connected = getCloudStatuses([{ id: 'cloud-claude-agent', type: 'claude-agent' }], cliStatus)['claude-agent']
    expect(connected.connected).toBe(true)
    expect(connected.account?.email).toBe('user@example.com')
  })

  it('hides quota windows for cloud subscriptions that are disconnected', () => {
    const statuses = getCloudStatuses([], { connected: true, installed: true, method: 'cli' })
    const snapshot = {
      updatedAt: 10,
      providers: {
        'claude-agent': { connected: true, windows: [{ key: 'seven_day', label: '7d', percentRemaining: 50 }], updatedAt: 10 },
        'chatgpt': { connected: false, windows: [], updatedAt: 10 },
        'ollama-cloud': { connected: false, windows: [], updatedAt: 10 },
      },
    }
    expect(maskDisconnectedQuota(snapshot, statuses).providers['claude-agent']).toEqual({
      connected: false,
      windows: [],
      updatedAt: 10,
    })
  })
})

describe('chatGPT sign-in registration', () => {
  it('builds dynamic-registration and returning authorize URLs', () => {
    const first = new URL(buildChatGPTAuthorizeUrl({
      redirectUri: 'http://127.0.0.1:51497/auth/callback',
      state: 'state-1',
      nonce: 'nonce-1',
      codeChallenge: 'challenge-1',
      hostID: 'urn:uuid:host-1',
    }))
    expect(first.origin + first.pathname).toBe('https://auth.openai.com/api/accounts/authorize')
    expect(first.searchParams.get('client_id')).toBe('dynamic_agent_client')
    expect(first.searchParams.get('agent_name_hint')).toBe('Cursor++')
    expect(first.searchParams.get('ext_agent_host_id')).toBe('urn:uuid:host-1')
    expect(first.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct')
    expect(first.searchParams.get('resource')).toBe('https://api.openai.com/v1')
    expect(first.searchParams.get('id_token_hint')).toBeNull()

    const returning = new URL(buildChatGPTAuthorizeUrl({
      redirectUri: 'http://127.0.0.1:51497/auth/callback',
      state: 'state-2',
      nonce: 'nonce-2',
      codeChallenge: 'challenge-2',
      hostID: 'urn:uuid:host-1',
      clientID: 'oaiapp_saved',
      idTokenHint: 'id-token-1',
      loginHint: 'user@example.com',
    }))
    expect(returning.searchParams.get('client_id')).toBe('oaiapp_saved')
    expect(returning.searchParams.get('agent_name_hint')).toBeNull()
    expect(returning.searchParams.get('ext_agent_host_id')).toBe('urn:uuid:host-1')
    expect(returning.searchParams.get('id_token_hint')).toBe('id-token-1')
    expect(returning.searchParams.get('login_hint')).toBe('user@example.com')
  })

  it('retries an invalid_grant code exchange with the issued client ID and a fresh authorization', async () => {
    const originalFetch = globalThis.fetch.bind(globalThis)
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'kid-1', use: 'sig', alg: 'RS256' }
    const signIdToken = (input: { clientID: string, nonce: string }) => {
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'kid-1' })).toString('base64url')
      const payload = Buffer.from(JSON.stringify({
        'iss': 'https://auth.openai.com',
        'aud': input.clientID,
        'sub': 'user-sub-1',
        'email': 'user@example.com',
        'nonce': input.nonce,
        'exp': Math.floor(Date.now() / 1000) + 3600,
        'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' },
      })).toString('base64url')
      const signingInput = `${header}.${payload}`
      const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKey).toString('base64url')
      return `${signingInput}.${signature}`
    }
    let tokenCalls = 0
    let secondNonce = ''
    const tokenBodies: URLSearchParams[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
        tokenCalls++
        const body = new URLSearchParams(String(init?.body ?? ''))
        tokenBodies.push(body)
        if (tokenCalls === 1)
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
        const idToken = signIdToken({ clientID: body.get('client_id') ?? '', nonce: secondNonce })
        return new Response(JSON.stringify({
          access_token: 'access-token',
          refresh_token: 'refresh-token',
          expires_in: 3600,
          id_token: idToken,
          scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
        }), { status: 200 })
      }
      if (url === 'https://auth.openai.com/.well-known/jwks.json')
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      return originalFetch(input, init)
    }))

    const login = await startChatGPTLogin()
    const firstUrl = new URL(login.url)
    const redirect1 = new URL(firstUrl.searchParams.get('redirect_uri') ?? '')
    const callback1 = await originalFetch(`${redirect1.href}?code=code-1&state=${firstUrl.searchParams.get('state')}&client_id=oaiapp_test`, { redirect: 'manual' })
    expect(callback1.status).toBe(302)
    const nextLocation = callback1.headers.get('location') ?? ''
    const secondUrl = new URL(nextLocation)
    expect(secondUrl.searchParams.get('client_id')).toBe('oaiapp_test')
    expect(secondUrl.searchParams.get('agent_name_hint')).toBeNull()
    secondNonce = secondUrl.searchParams.get('nonce') ?? ''
    const redirect2 = new URL(secondUrl.searchParams.get('redirect_uri') ?? '')
    const callback2 = await originalFetch(`${redirect2.href}?code=code-2&state=${secondUrl.searchParams.get('state')}&client_id=oaiapp_test`, { redirect: 'manual' })
    expect(callback2.status).toBe(200)

    const credential = await login.completion
    expect(tokenBodies).toHaveLength(2)
    expect(tokenBodies[0].get('client_id')).toBe('oaiapp_test')
    expect(tokenBodies[1].get('client_id')).toBe('oaiapp_test')
    expect(tokenBodies[0].get('code')).toBe('code-1')
    expect(tokenBodies[1].get('code')).toBe('code-2')
    expect(tokenBodies[0].get('code_verifier')).not.toBe(tokenBodies[1].get('code_verifier'))
    expect(credential.accessToken).toBe('access-token')
    expect(credential.metadata?.clientID).toBe('oaiapp_test')
    expect(credential.metadata?.hostID).toBe(firstUrl.searchParams.get('ext_agent_host_id'))
    expect(getCredential('chatgpt')?.refreshToken).toBe('refresh-token')
    const agent = JSON.parse(readFileSync(join(homeDir, 'chatgpt-agent.json'), 'utf-8'))
    expect(agent.clientID).toBe('oaiapp_test')
  })

  it('persists the host ID and reuses the issued client ID on a returning sign-in', async () => {
    const first = await startChatGPTLogin()
    try {
      const firstUrl = new URL(first.url)
      expect(firstUrl.searchParams.get('client_id')).toBe('dynamic_agent_client')
      expect(firstUrl.searchParams.get('agent_name_hint')).toBe('Cursor++')
      const hostID = firstUrl.searchParams.get('ext_agent_host_id')
      expect(hostID).toMatch(/^urn:uuid:/)
      const agentFile = JSON.parse(readFileSync(join(homeDir, 'chatgpt-agent.json'), 'utf-8'))
      expect(agentFile.hostID).toBe(hostID)
    }
    finally {
      first.completion.catch(() => {})
      first.cancel()
    }

    const saved = JSON.parse(readFileSync(join(homeDir, 'chatgpt-agent.json'), 'utf-8'))
    writeFileSync(join(homeDir, 'chatgpt-agent.json'), JSON.stringify({
      ...saved,
      clientID: 'oaiapp_saved',
      idToken: 'id-token-saved',
      email: 'user@example.com',
    }))
    const second = await startChatGPTLogin()
    try {
      const secondUrl = new URL(second.url)
      expect(secondUrl.searchParams.get('client_id')).toBe('oaiapp_saved')
      expect(secondUrl.searchParams.get('agent_name_hint')).toBeNull()
      expect(secondUrl.searchParams.get('ext_agent_host_id')).toBe(saved.hostID)
      expect(secondUrl.searchParams.get('id_token_hint')).toBe('id-token-saved')
      expect(secondUrl.searchParams.get('login_hint')).toBe('user@example.com')
    }
    finally {
      second.completion.catch(() => {})
      second.cancel()
    }
  })
})

describe('cloud OAuth token refresh', () => {
  it('refreshes ChatGPT tokens and preserves metadata', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      expires_in: 3600,
      scope: 'openid chatgpt.tokens.use.direct',
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const cred = saveCredential({
      provider: 'chatgpt',
      accessToken: 'old',
      refreshToken: 'old-refresh',
      expiresAt: Date.now() - 1000,
      metadata: { clientID: 'client-1', email: 'user@example.com' },
      updatedAt: Date.now(),
    })
    const refreshed = await refreshChatGPTCredential(cred)
    expect(refreshed.accessToken).toBe('new-access')
    expect(refreshed.refreshToken).toBe('new-refresh')
    expect(refreshed.metadata?.clientID).toBe('client-1')
    expect(getCredential('chatgpt')?.accessToken).toBe('new-access')
    const body = String((fetchMock.mock.calls[0] as any)[1]?.body ?? '')
    expect(body).toContain('grant_type=refresh_token')
    expect(body).toContain('client_id=client-1')
  })

  it('refreshes Google credentials with a DPoP proof and stores the nonce', async () => {
    const key = await generateDPoPKey()
    let calls = 0
    const fetchMock = vi.fn(async () => {
      calls++
      if (calls === 1) {
        return new Response(JSON.stringify({ error: 'use_dpop_nonce', error_description: 'nonce required' }), {
          status: 400,
          headers: { 'dpop-nonce': 'nonce-2' },
        })
      }
      return new Response(JSON.stringify({
        access_token: 'google-access',
        refresh_token: 'google-refresh-2',
        expires_in: 3600,
      }), { status: 200, headers: { 'dpop-nonce': 'nonce-3' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const cred = saveCredential({
      provider: 'google-ai-plan',
      accessToken: 'old',
      refreshToken: 'google-refresh-1',
      expiresAt: Date.now() - 1000,
      metadata: { dpopKey: key, dpopNonce: 'nonce-1' },
      updatedAt: Date.now(),
    })
    const refreshed = await refreshGoogleCredential(cred)
    expect(refreshed.accessToken).toBe('google-access')
    expect(refreshed.refreshToken).toBe('google-refresh-2')
    expect(refreshed.metadata?.dpopNonce).toBe('nonce-3')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const headers = (fetchMock.mock.calls[0] as any)[1]?.headers as Record<string, string>
    expect(headers.DPoP.split('.')).toHaveLength(3)
    const secondHeaders = (fetchMock.mock.calls[1] as any)[1]?.headers as Record<string, string>
    const payload = JSON.parse(Buffer.from(secondHeaders.DPoP.split('.')[1], 'base64url').toString())
    expect(payload.nonce).toBe('nonce-2')
    expect(payload.htu).toBe('https://oauth2.googleapis.com/token')
  })

  it('builds a valid-looking DPoP proof bound to the token endpoint', async () => {
    const key = await generateDPoPKey()
    const proof = await dpopProof({ key, url: 'https://oauth2.googleapis.com/token?x=1', jti: 'jti-1', iat: 1700000000, nonce: 'n' })
    const [headerB64, payloadB64] = proof.split('.')
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString())
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString())
    expect(header.typ).toBe('dpop+jwt')
    expect(header.alg).toBe('ES256')
    expect(header.jwk.d).toBeUndefined()
    expect(payload.jti).toBe('jti-1')
    expect(payload.htm).toBe('POST')
    expect(payload.htu).toBe('https://oauth2.googleapis.com/token')
    expect(payload.nonce).toBe('n')
  })

  it('rejects GitHub accounts without Copilot access', () => {
    expect(copilotEntitlementError({ chat_enabled: true })).toBeUndefined()
    expect(copilotEntitlementError({ chat_enabled: false, can_signup_for_limited: true })).toContain('not signed up')
    expect(copilotEntitlementError({ chat_enabled: false })).toContain('does not have GitHub Copilot access')
  })
})

describe('cloud model lists', () => {
  it('builds ChatGPT models from the account list, keeping slugs and reasoning levels', async () => {
    saveCredential({
      provider: 'chatgpt',
      accessToken: 'token',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
      metadata: { clientID: 'c' },
      updatedAt: Date.now(),
    })
    setCatalogForTests([{
      providerKey: 'openai',
      providerName: 'OpenAI',
      id: 'gpt-5.6-sol',
      name: 'GPT-5.6 Sol',
      contextLimit: 400_000,
      outputLimit: 128_000,
      reasoning: true,
      reasoningLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      toolCall: true,
      hasImages: true,
    }])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [{
        slug: 'gpt-5.6-sol',
        display_name: 'GPT-5.6 Sol',
        visibility: 'list',
        supported_in_api: true,
        context_window: 1_050_000,
        input_modalities: ['text', 'image'],
        supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }],
      }],
    }), { status: 200 })))
    const models = await fetchCloudModels('chatgpt')
    expect(models).toHaveLength(1)
    expect(models[0].id).toBe('chatgpt-gpt-5.6-sol')
    expect(models[0].apiModel).toBe('gpt-5.6-sol')
    expect(models[0].contextTokenLimit).toBe(1_050_000)
    expect(models[0].maxOutputTokens).toBe(128_000)
    expect(models[0].thinking).toBe(true)
    expect(models[0].reasoningLevels).toEqual(['low', 'medium', 'high'])
    expect(models[0].parameters?.reasoning).toEqual(['low', 'medium', 'high'])
    expect(models[0].supportsImages).toBe(true)
    expect(models[0].capabilitySource).toBe('provider+catalog')
  })

  it('routes GitHub Copilot models by supported endpoints', async () => {
    saveCredential({
      provider: 'github-copilot',
      accessToken: 'gh-token',
      refreshToken: 'gh-token',
      expiresAt: 0,
      metadata: { apiEndpoint: 'https://api.githubcopilot.com' },
      updatedAt: Date.now(),
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [
        {
          id: 'claude-sonnet-4.6',
          name: 'Claude Sonnet 4.6',
          policy: { state: 'enabled' },
          supported_endpoints: ['/v1/messages'],
          capabilities: {
            family: 'claude-sonnet',
            limits: { max_context_window_tokens: 200_000, max_output_tokens: 64_000, max_prompt_tokens: 200_000 },
            supports: { tool_calls: true, vision: true, adaptive_thinking: true, reasoning_effort: ['low', 'medium', 'high'] },
          },
        },
        {
          id: 'gpt-5.4',
          name: 'GPT-5.4',
          policy: { state: 'enabled' },
          supported_endpoints: ['/responses'],
          capabilities: {
            family: 'gpt',
            limits: { max_context_window_tokens: 400_000, max_output_tokens: 128_000, max_prompt_tokens: 272_000 },
            supports: { tool_calls: true, vision: true, reasoning_effort: ['low', 'medium', 'high'] },
          },
        },
        {
          id: 'gemini-2.5-pro',
          name: 'Gemini 2.5 Pro',
          policy: { state: 'enabled' },
          supported_endpoints: ['/chat/completions'],
          capabilities: {
            family: 'gemini-pro',
            limits: { max_context_window_tokens: 1_000_000, max_output_tokens: 64_000, max_prompt_tokens: 1_000_000 },
            supports: { tool_calls: true, vision: true },
          },
        },
      ],
    }), { status: 200 })))
    const models = await fetchCloudModels('github-copilot')
    expect(models.map(m => [m.apiModel, m.apiProtocol])).toEqual([
      ['claude-sonnet-4.6', 'anthropic'],
      ['gpt-5.4', 'openai-responses'],
      ['gemini-2.5-pro', 'openai-chat'],
    ])
    expect(models[0].id).toBe('copilot-claude-sonnet-4.6')
    expect(models[0].parameters).toEqual({ thinking: true, effort: ['low', 'medium', 'high'] })
    expect(models[1].parameters).toEqual({ reasoning: ['low', 'medium', 'high'] })
    expect(models[2].thinking).toBe(false)
  })

  it('exposes Google AI Ultra plan models', async () => {
    const models = await fetchCloudModels('google-ai-plan')
    expect(models.map(m => m.apiModel)).toEqual([
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
      'gemini-flash-lite-latest',
    ])
    expect(models[0].id).toBe('google-ai-gemini-helium')
    expect(models[0].thinking).toBe(true)
    expect(models[0].parameters?.effort?.length).toBeGreaterThan(0)
  })
})

describe('ollama cloud provider', () => {
  it('validates an API key against the balance endpoint and stores it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ total_balance: 0 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const cred = await connectOllamaCloud('  ollama-secret  ')
    expect(cred.accessToken).toBe('ollama-secret')
    expect(getCredential('ollama-cloud')?.accessToken).toBe('ollama-secret')
    expect(getCredentialStatuses()['ollama-cloud'].connected).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as any
    expect(url).toBe('https://ollama.com/api/balance')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ollama-secret')
  })

  it('rejects an invalid Ollama Cloud key without saving it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"unauthorized"}', { status: 401 })))
    await expect(connectOllamaCloud('bad-key')).rejects.toThrow(/rejected this API key/i)
    expect(getCredential('ollama-cloud')).toBeNull()
  })

  it('builds Ollama Cloud models with catalog capabilities and routes them to openai-chat', async () => {
    setCatalogForTests([{
      providerKey: 'ollama-cloud',
      providerName: 'Ollama Cloud',
      id: 'gpt-oss:120b',
      name: 'gpt-oss:120b',
      contextLimit: 131_072,
      outputLimit: 32_768,
      reasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      toolCall: true,
      hasImages: false,
    }, {
      providerKey: 'ollama-cloud',
      providerName: 'Ollama Cloud',
      id: 'qwen3-coder:480b',
      name: 'qwen3-coder:480b',
      contextLimit: 262_144,
      outputLimit: 65_536,
      reasoning: false,
      toolCall: true,
      hasImages: false,
    }, {
      providerKey: 'ollama-cloud',
      providerName: 'Ollama Cloud',
      id: 'glm-5.2',
      name: 'GLM-5.2',
      contextLimit: 200_000,
      outputLimit: 32_768,
      reasoning: true,
      toolCall: true,
      hasImages: false,
    }])
    saveCredential({
      provider: 'ollama-cloud',
      accessToken: 'ollama-token',
      expiresAt: 0,
      updatedAt: Date.now(),
    })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [
        { id: 'gpt-oss:120b', owned_by: 'library' },
        { id: 'qwen3-coder:480b', owned_by: 'library' },
        { id: 'glm-5.4', owned_by: 'ollama' },
        { id: 'deepseek-v4.1-flash:1017', owned_by: 'ollama' },
        { id: 'deepseek-v4.1-flash:1214', owned_by: 'ollama' },
      ],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const entry = await syncCloudProvider('ollama-cloud')
    expect(entry.id).toBe('cloud-ollama-cloud')
    expect(entry.baseUrl).toBe('https://ollama.com/v1')
    expect(entry.models.map(m => m.id)).toEqual([
      'ollama-cloud-gpt-oss:120b',
      'ollama-cloud-qwen3-coder:480b',
      'ollama-cloud-glm-5.4',
      'ollama-cloud-deepseek-v4.1-flash:1017',
      'ollama-cloud-deepseek-v4.1-flash:1214',
    ])
    const gpt = entry.models[0]
    expect(gpt.apiModel).toBe('gpt-oss:120b')
    expect(gpt.displayName).toBe('gpt-oss:120b')
    expect(gpt.contextTokenLimit).toBe(131_072)
    expect(gpt.thinking).toBe(true)
    expect(gpt.reasoningLevels).toEqual(['low', 'medium', 'high'])
    expect(gpt.parameters).toEqual({ reasoning: ['low', 'medium', 'high'] })
    expect(entry.models[1].thinking).toBe(false)
    // Raw ids keep versions distinguishable; glm-5.4 must not inherit glm-5.2 metadata.
    expect(entry.models[2].displayName).toBe('glm-5.4')
    expect(entry.models[2].contextTokenLimit).toBe(131_072)
    expect(entry.models[3].displayName).toBe('deepseek-v4.1-flash:1017')
    expect(entry.models[4].displayName).toBe('deepseek-v4.1-flash:1214')
    expect(entry.models[3].id).not.toBe(entry.models[4].id)
    expect(resolveModelProtocol(entry, gpt)).toBe('openai-chat')
    expect(resolveModel('ollama-cloud-gpt-oss:120b').protocol).toBe('openai-chat')
    const runtime = resolveProviderRuntime('ollama-cloud-gpt-oss:120b')
    expect(runtime.provider.name).toBe('ollama-cloud')
    expect(runtime.providerType).toBe('openai-chat')
  })
})

describe('cloud protocol routing', () => {
  it('maps cloud providers to their wire protocol and routes Copilot models per model', () => {
    const chatgpt: ProviderEntry = {
      id: 'cloud-chatgpt',
      name: 'ChatGPT',
      type: 'chatgpt',
      baseUrl: '',
      auth: { kind: 'apiKey', value: '' },
      models: [{ id: 'chatgpt-gpt-5.6', apiModel: 'gpt-5.6', displayName: 'GPT-5.6', thinking: false }],
    }
    const google: ProviderEntry = {
      id: 'cloud-google-ai-plan',
      name: 'Google AI Ultra',
      type: 'google-ai-plan',
      baseUrl: '',
      auth: { kind: 'apiKey', value: '' },
      models: [{ id: 'google-ai-gemini-helium', apiModel: 'gemini-helium', displayName: 'Gemini Helium', thinking: true }],
    }
    const copilot: ProviderEntry = {
      id: 'cloud-github-copilot',
      name: 'GitHub Copilot',
      type: 'github-copilot',
      baseUrl: '',
      auth: { kind: 'apiKey', value: '' },
      models: [
        { id: 'copilot-claude', apiModel: 'claude-sonnet-4.6', displayName: 'Claude', thinking: true, apiProtocol: 'anthropic' },
        { id: 'copilot-gpt', apiModel: 'gpt-5.4', displayName: 'GPT', thinking: true, apiProtocol: 'openai-responses' },
      ],
    }
    const claudeAgent: ProviderEntry = {
      id: 'cloud-claude-agent',
      name: 'Claude Agent (Claude Code)',
      type: 'claude-agent',
      baseUrl: '',
      auth: { kind: 'apiKey', value: '' },
      models: [{ id: 'claude-agent-opus', apiModel: 'opus', displayName: 'Opus 5.6', thinking: true, apiProtocol: 'anthropic' }],
    }
    expect(resolveModelProtocol(chatgpt, chatgpt.models[0])).toBe('openai-responses')
    expect(resolveModelProtocol(google, google.models[0])).toBe('gemini')
    expect(resolveModelProtocol(copilot, copilot.models[0])).toBe('anthropic')
    expect(resolveModelProtocol(copilot, copilot.models[1])).toBe('openai-responses')
    expect(resolveModelProtocol(claudeAgent, claudeAgent.models[0])).toBe('anthropic')
    setProvidersForTests({ $schemaVersion: 1, providers: [chatgpt, google, copilot, claudeAgent] })
    expect(resolveModel('chatgpt-gpt-5.6').protocol).toBe('openai-responses')
    expect(resolveModel('google-ai-gemini-helium').protocol).toBe('gemini')
    expect(resolveModel('copilot-claude').protocol).toBe('anthropic')
    expect(resolveModel('claude-agent-opus').protocol).toBe('anthropic')
    const runtime = resolveProviderRuntime('copilot-claude')
    expect(runtime.provider.name).toBe('github-copilot')
    expect(runtime.providerType).toBe('anthropic')
  })
})

describe('google Interactions provider streaming', () => {
  it('sends a per-user quota interactions request and decodes SSE text/tool events', async () => {
    const cred = saveCredential({
      provider: 'google-ai-plan',
      accessToken: 'google-token',
      refreshToken: 'google-refresh',
      expiresAt: Date.now() + 3600_000,
      metadata: { dpopKey: await generateDPoPKey() },
      updatedAt: Date.now(),
    })
    let requestUrl = ''
    let requestBody: any
    const sse = [
      'event: step.start\ndata: {"event_type":"step.start","index":0,"step":{"type":"thought","summary":[{"type":"text","text":"Plan"}]}}\n\n',
      'event: step.stop\ndata: {"event_type":"step.stop","index":0}\n\n',
      'event: step.start\ndata: {"event_type":"step.start","index":1,"step":{"type":"model_output","content":[]}}\n\n',
      'event: step.delta\ndata: {"event_type":"step.delta","index":1,"delta":{"type":"text","text":"Hello"}}\n\n',
      'event: step.stop\ndata: {"event_type":"step.stop","index":1}\n\n',
      'event: step.start\ndata: {"event_type":"step.start","index":2,"step":{"type":"function_call","id":"call_1","name":"Read","arguments":{}}}\n\n',
      'event: step.delta\ndata: {"event_type":"step.delta","index":2,"delta":{"type":"arguments_delta","arguments":"{\\"path\\":\\"a\\"}"}}\n\n',
      'event: step.stop\ndata: {"event_type":"step.stop","index":2}\n\n',
      'event: interaction.completed\ndata: {"event_type":"interaction.completed","interaction":{"status":"completed","usage":{"total_input_tokens":10,"total_output_tokens":5,"total_cached_tokens":2}}}\n\n',
    ].join('')
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requestUrl = url
      requestBody = JSON.parse(String(init?.body))
      const headers = init?.headers as Record<string, string>
      expect(headers.Authorization).toBe('Bearer google-token')
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    }))
    const entry: ProviderEntry = {
      id: 'cloud-google-ai-plan',
      name: 'Google AI Ultra',
      type: 'google-ai-plan',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      auth: { kind: 'apiKey', value: '' },
      models: [],
    }
    const provider = new GoogleAIUltraProvider(entry)
    const events = []
    for await (const event of provider.stream({
      model: 'gemini-helium',
      messages: [{ role: 'user', content: 'Hi' }, { role: 'system', content: 'Be terse' }],
      tools: [{ name: 'Read', description: 'Read file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }],
      thinking: true,
      thinkingLevel: 'high',
      maxTokens: 4096,
    }))
      events.push(event)
    expect(requestUrl).toBe('https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota')
    expect(requestBody.model).toBe('gemini-helium')
    expect(requestBody.system_instruction).toBe('Be terse')
    expect(requestBody.generation_config.thinking_level).toBe('high')
    expect(requestBody.tools[0].name).toBe('Read')
    expect(events.map(e => e.type)).toEqual([
      'thinking_delta',
      'thinking_done',
      'text_delta',
      'tool_use_start',
      'tool_use_delta',
      'tool_use_done',
      'done',
    ])
    const done = events[events.length - 1] as any
    expect(done.stopReason).toBe('tool_use')
    expect(done.usage).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 })
    expect(cred.accessToken).toBe('google-token')
  })
})

describe('zstd request compression', () => {
  it('compresses large JSON bodies with zstd when supported', async () => {
    const captured: { body?: any, headers?: Headers } = {}
    const baseFetch = vi.fn(async (_input: any, init?: any) => {
      captured.body = init?.body
      captured.headers = new Headers(init?.headers)
      return new Response('{}', { status: 200 })
    })
    const wrapped = createZstdFetch(baseFetch as any)
    const payload = JSON.stringify({ data: 'x'.repeat(200_000) })
    await wrapped('https://example.test', { method: 'POST', body: payload, headers: { 'content-type': 'application/json' } })
    if (captured.headers?.get('content-encoding') === 'zstd') {
      const raw = Buffer.isBuffer(captured.body) ? captured.body : Buffer.from(captured.body)
      expect(JSON.parse(zstdDecompressSync(raw).toString())).toEqual({ data: 'x'.repeat(200_000) })
    }
    else {
      expect(captured.body).toBe(payload)
    }
  })
})

describe('revoke cloud credential', () => {
  it('removes the local credential even when revocation fails', async () => {
    saveCredential({
      provider: 'chatgpt',
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 1000,
      metadata: { clientID: 'c' },
      updatedAt: Date.now(),
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })))
    await revokeCloudCredential('chatgpt')
    expect(getCredential('chatgpt')).toBeNull()
  })
})
