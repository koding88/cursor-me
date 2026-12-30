import type { ServerResponse } from 'node:http'
import type { CloudCredential } from '../config/credentialsStore'
import type { CloudProviderType } from '../data/defaults'
import type { DPoPKey } from './dpop'
import type { CallbackServer } from './oauthUtils'
/**
 * OAuth / device-flow sign-ins for cloud subscription providers, mirroring OpenCode's
 * ChatGPT (token sharing), Google AI Ultra (DPoP) and GitHub Copilot (device flow) integrations.
 */
import { createHash, createPublicKey, verify as cryptoVerify, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { version as APP_VERSION } from '../../../package.json'
import { readJsonOrNull, writeJsonAtomic } from '../config/atomic'
import { deleteCredential, getCredential, saveCredential } from '../config/credentialsStore'
import { getCcursorDir } from '../config/paths'
import { logger } from '../logger'
import { CLOUD_PROVIDER_BASE_URLS, CLOUD_PROVIDER_NAMES, OLLAMA_CLOUD_KEY_URL } from './constants'
import { dpopProof, generateDPoPKey, randomJti } from './dpop'
import { generatePkce, randomToken, sleep, startCallbackServer } from './oauthUtils'

const APP_UA = `Cursor++/${APP_VERSION}`

// ── Shared helpers ──

export interface CloudLoginStart {
  provider: CloudProviderType
  mode: 'browser' | 'device'
  url: string
  instructions: string
  userCode?: string
  completion: Promise<CloudCredential>
  cancel: () => void
}

interface OAuthTokens {
  access_token: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  id_token?: string
  token_type?: string
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text)
  }
  catch {
    return null
  }
}

function decodeJwt(token: string): { header: any, payload: any, signingInput: string, signature: string } | null {
  const parts = token.split('.')
  if (parts.length !== 3)
    return null
  try {
    return {
      header: JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')),
      payload: JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')),
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: parts[2],
    }
  }
  catch {
    return null
  }
}

/** Validates token expiry using an arbitrary refresh callback and stores the refreshed credential. */
export async function getValidCredential(provider: CloudProviderType): Promise<CloudCredential> {
  const cred = getCredential(provider)
  if (!cred)
    throw new Error(`${CLOUD_PROVIDER_NAMES[provider]} is not connected. Sign in from the Cursor++ panel.`)
  if ((provider === 'chatgpt' || provider === 'google-ai-plan') && cred.expiresAt && cred.expiresAt < Date.now() + 60_000) {
    if (provider === 'chatgpt')
      return refreshChatGPTCredential(cred)
    return refreshGoogleCredential(cred)
  }
  return cred
}

// ── OpenAI ChatGPT token sharing ──

const OPENAI_ISSUER = 'https://auth.openai.com'
const OPENAI_TOKEN_URL = `${OPENAI_ISSUER}/api/accounts/oauth/token`
const OPENAI_REGISTRATION_CLIENT_ID = 'dynamic_agent_client'
const OPENAI_AGENT_NAME = 'Cursor++'
const OPENAI_RESOURCE = 'https://api.openai.com/v1'
const OPENAI_TOKEN_SHARING_SCOPE = 'chatgpt.tokens.use.direct'
const CHATGPT_AGENT_FILE_NAME = 'chatgpt-agent.json'

interface ChatGPTAgentRecord {
  hostID?: string
  clientID?: string
  idToken?: string
  email?: string
}

function getChatGPTAgentFilePath(): string {
  return join(getCcursorDir(), CHATGPT_AGENT_FILE_NAME)
}

function readChatGPTAgentRecord(): ChatGPTAgentRecord {
  const loaded = readJsonOrNull<ChatGPTAgentRecord>(getChatGPTAgentFilePath())
  if (!loaded || typeof loaded !== 'object')
    return {}
  return {
    ...(typeof loaded.hostID === 'string' && loaded.hostID ? { hostID: loaded.hostID } : {}),
    ...(typeof loaded.clientID === 'string' && loaded.clientID ? { clientID: loaded.clientID } : {}),
    ...(typeof loaded.idToken === 'string' && loaded.idToken ? { idToken: loaded.idToken } : {}),
    ...(typeof loaded.email === 'string' && loaded.email ? { email: loaded.email } : {}),
  }
}

function saveChatGPTAgentRecord(next: ChatGPTAgentRecord): ChatGPTAgentRecord {
  const record: ChatGPTAgentRecord = { ...next }
  try {
    writeJsonAtomic(getChatGPTAgentFilePath(), record)
  }
  catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[CLOUD] failed to persist ChatGPT agent registration')
  }
  return record
}

export interface ChatGPTAuthorizeInput {
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  hostID: string
  /** Issued `oaiapp_...` client ID for returning sign-ins; omit for first-time registration. */
  clientID?: string
  idTokenHint?: string
  loginHint?: string
}

/** Build the Sign in with ChatGPT authorization URL (dynamic registration or saved client). */
export function buildChatGPTAuthorizeUrl(input: ChatGPTAuthorizeInput): string {
  const returning = Boolean(input.clientID && input.clientID !== OPENAI_REGISTRATION_CLIENT_ID)
  const params: Record<string, string> = {
    client_id: returning ? input.clientID! : OPENAI_REGISTRATION_CLIENT_ID,
    ...(returning ? {} : { agent_name_hint: OPENAI_AGENT_NAME }),
    ext_agent_host_id: input.hostID,
    ...(returning && input.idTokenHint ? { id_token_hint: input.idTokenHint } : {}),
    ...(returning && input.loginHint ? { login_hint: input.loginHint } : {}),
    response_type: 'code',
    redirect_uri: input.redirectUri,
    scope: `openid profile email offline_access resource.invoke ${OPENAI_TOKEN_SHARING_SCOPE}`,
    resource: OPENAI_RESOURCE,
    state: input.state,
    nonce: input.nonce,
    code_challenge_method: 'S256',
    code_challenge: input.codeChallenge,
  }
  return `${OPENAI_ISSUER}/api/accounts/authorize?${new URLSearchParams(params)}`
}

export class ChatGPTExchangeError extends Error {
  readonly oauthError?: string
  readonly status: number

  constructor(message: string, oauthError: string | undefined, status: number) {
    super(message)
    this.name = 'ChatGPTExchangeError'
    this.oauthError = oauthError
    this.status = status
  }
}

async function exchangeChatGPT(code: string, clientID: string, redirect: string, verifier: string): Promise<OAuthTokens> {
  const response = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', 'User-Agent': APP_UA },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientID,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      resource: OPENAI_RESOURCE,
    }).toString(),
  })
  const json = parseJson(await response.text())
  if (!response.ok) {
    const oauthError = typeof json?.error === 'string' ? json.error : undefined
    const description = json?.error_description || oauthError || `HTTP ${response.status}`
    const hint = oauthError === 'invalid_grant' ? '. Start sign-in again from the Cursor++ panel.' : ''
    throw new ChatGPTExchangeError(`ChatGPT sign-in failed: ${description}${hint}`, oauthError, response.status)
  }
  return json as OAuthTokens
}

async function verifyOpenAIIdToken(token: string, clientID: string, nonce: string): Promise<string | undefined> {
  const decoded = decodeJwt(token)
  if (!decoded)
    throw new Error('ChatGPT sign-in returned an invalid ID token.')
  const payload = decoded.payload
  if (payload.iss !== OPENAI_ISSUER)
    throw new Error('ChatGPT sign-in returned an invalid ID token.')
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!aud.includes(clientID) || payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub.trim())
    throw new Error('ChatGPT sign-in returned an invalid ID token.')
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now() - 60_000)
    throw new Error('ChatGPT sign-in returned an expired ID token.')
  try {
    const jwksResponse = await fetch(`${OPENAI_ISSUER}/.well-known/jwks.json`, { signal: AbortSignal.timeout(10_000) })
    if (!jwksResponse.ok)
      throw new Error(`JWKS HTTP ${jwksResponse.status}`)
    const jwks = await jwksResponse.json() as { keys?: any[] }
    const keys = Array.isArray(jwks.keys) ? jwks.keys : []
    const jwk = keys.find(k => decoded.header?.kid && k.kid === decoded.header.kid) ?? (keys.length === 1 ? keys[0] : undefined)
    if (!jwk)
      throw new Error('matching JWK not found')
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' })
    const ok = cryptoVerify('RSA-SHA256', Buffer.from(decoded.signingInput), publicKey, Buffer.from(decoded.signature, 'base64url'))
    if (!ok)
      throw new Error('signature verification failed')
  }
  catch (cause) {
    throw new Error(`ChatGPT sign-in returned an invalid ID token. ${cause instanceof Error ? cause.message : ''}`.trim())
  }
  return typeof payload.email === 'string' ? payload.email : undefined
}

export async function refreshChatGPTCredential(cred: CloudCredential): Promise<CloudCredential> {
  const clientID = cred.metadata?.clientID
  if (!clientID)
    throw new Error('This ChatGPT connection has no registered client ID. Connect again.')
  const response = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', 'User-Agent': APP_UA },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientID,
      refresh_token: cred.refreshToken ?? '',
      resource: OPENAI_RESOURCE,
    }).toString(),
  })
  const json = parseJson(await response.text())
  if (!response.ok) {
    if (json?.error === 'invalid_grant')
      throw new Error('This ChatGPT sign-in has expired or was revoked. Connect again.')
    throw new Error(`ChatGPT token refresh failed: ${json?.error_description || json?.error || `HTTP ${response.status}`}`)
  }
  const tokens = json as OAuthTokens
  return saveCredential({
    ...cred,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? cred.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    metadata: {
      ...(cred.metadata ?? {}),
      ...(tokens.scope ? { scopes: tokens.scope.split(' ').filter(Boolean) } : {}),
      ...(tokens.id_token ? { idToken: tokens.id_token } : {}),
    },
  })
}

export async function startChatGPTLogin(): Promise<CloudLoginStart> {
  const storedCredential = getCredential('chatgpt')
  const agentRecord = readChatGPTAgentRecord()
  const storedHostID = storedCredential?.metadata?.hostID
  const hostID = typeof storedHostID === 'string' && storedHostID
    ? storedHostID
    : agentRecord.hostID || `urn:uuid:${randomUUID()}`
  if (agentRecord.hostID !== hostID)
    saveChatGPTAgentRecord({ ...agentRecord, hostID })

  const credentialClientID = typeof storedCredential?.metadata?.clientID === 'string'
    && storedCredential.metadata.clientID
    && storedCredential.metadata.clientID !== OPENAI_REGISTRATION_CLIENT_ID
    ? storedCredential.metadata.clientID
    : undefined
  const savedClientID = credentialClientID
    || (agentRecord.clientID && agentRecord.clientID !== OPENAI_REGISTRATION_CLIENT_ID ? agentRecord.clientID : undefined)
  const idTokenHint = (typeof storedCredential?.metadata?.idToken === 'string' && storedCredential.metadata.idToken)
    || agentRecord.idToken
    || undefined
  const loginHint = storedCredential?.account?.email
    || (typeof storedCredential?.metadata?.email === 'string' ? storedCredential.metadata.email : undefined)
    || agentRecord.email
    || undefined

  let activeCallback: CallbackServer | null = null
  let activeResponse: ServerResponse | undefined
  let cancelled = false

  async function beginAttempt(clientID: string | undefined) {
    const { verifier, challenge } = generatePkce()
    const state = randomToken()
    const nonce = randomToken()
    const callback = await startCallbackServer({ path: '/auth/callback', expectedState: state, providerName: 'ChatGPT' })
    const url = buildChatGPTAuthorizeUrl({
      redirectUri: callback.redirect,
      state,
      nonce,
      codeChallenge: challenge,
      hostID,
      ...(clientID ? { clientID } : {}),
      ...(clientID && idTokenHint ? { idTokenHint } : {}),
      ...(clientID && loginHint ? { loginHint } : {}),
    })
    return { callback, url, verifier, nonce, clientID }
  }

  const firstAttempt = await beginAttempt(savedClientID)

  const completion = (async () => {
    let current = firstAttempt
    try {
      for (let round = 0; round < 2; round++) {
        if (cancelled) {
          current.callback.cancel('ChatGPT sign-in cancelled')
          throw new Error('ChatGPT sign-in cancelled')
        }
        activeCallback = current.callback
        const received = await current.callback.wait()
        activeResponse = received.response
        const callbackClientID = received.params.get('client_id') || undefined
        let clientID = current.clientID
        if (!clientID) {
          if (!callbackClientID || callbackClientID === OPENAI_REGISTRATION_CLIENT_ID)
            throw new Error('ChatGPT sign-in did not return a client ID. Start sign-in again from the Cursor++ panel.')
          clientID = callbackClientID
        }
        else if (callbackClientID && callbackClientID !== clientID) {
          throw new Error('ChatGPT sign-in returned a different client ID than the saved registration. Start sign-in again from the Cursor++ panel.')
        }
        // Persist the issued client ID before the exchange so a failed exchange does not register another client.
        const existing = readChatGPTAgentRecord()
        if (existing.hostID !== hostID || existing.clientID !== clientID)
          saveChatGPTAgentRecord({ ...existing, hostID, clientID })
        try {
          const tokens = await exchangeChatGPT(received.code, clientID, current.callback.redirect, current.verifier)
          if (!tokens.scope?.split(' ').includes(OPENAI_TOKEN_SHARING_SCOPE))
            throw new Error('ChatGPT sign-in finished without token sharing. Sign in again and allow token sharing.')
          if (!tokens.id_token)
            throw new Error('ChatGPT sign-in did not return an ID token.')
          const email = await verifyOpenAIIdToken(tokens.id_token, clientID, current.nonce)
          const idClaims = decodeJwt(tokens.id_token)?.payload
          const authClaims = idClaims?.['https://api.openai.com/auth']
          const chatgptAccountId = typeof authClaims?.chatgpt_account_id === 'string'
            ? authClaims.chatgpt_account_id
            : typeof idClaims?.chatgpt_account_id === 'string'
              ? idClaims.chatgpt_account_id
              : undefined
          const credential = saveCredential({
            provider: 'chatgpt',
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
            ...(email ? { account: { email } } : {}),
            metadata: {
              clientID,
              scopes: tokens.scope?.split(' ').filter(Boolean) ?? [],
              idToken: tokens.id_token,
              ...(email ? { email } : {}),
              ...(chatgptAccountId ? { chatgptAccountId } : {}),
              hostID,
            },
            updatedAt: Date.now(),
          })
          saveChatGPTAgentRecord({
            hostID,
            clientID,
            idToken: tokens.id_token,
            ...(email ? { email } : {}),
          })
          const finishedResponse = activeResponse
          activeResponse = undefined
          activeCallback = null
          current.callback.finish(finishedResponse)
          return credential
        }
        catch (err) {
          const retryable = err instanceof ChatGPTExchangeError && err.oauthError === 'invalid_grant' && round === 0
          if (!retryable)
            throw err
          // OpenAI docs: discard the rejected code and start a fresh authorization with the issued client ID retained.
          logger.warn({ error: err.message }, '[CLOUD] ChatGPT code exchange returned invalid_grant; restarting authorization with the issued client ID')
          const old = current
          const next = await beginAttempt(clientID)
          if (cancelled) {
            next.callback.cancel('ChatGPT sign-in cancelled')
            old.callback.close()
            throw new Error('ChatGPT sign-in cancelled')
          }
          const redirectResponse = received.response
          activeResponse = undefined
          if (redirectResponse && !redirectResponse.writableEnded) {
            redirectResponse.writeHead(302, { 'Location': next.url, 'Cache-Control': 'no-store' })
            redirectResponse.end(() => old.callback.close())
          }
          else {
            old.callback.close()
          }
          current = next
        }
      }
      throw new Error('ChatGPT sign-in failed.')
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const callback = activeCallback
      const response = activeResponse
      activeCallback = null
      activeResponse = undefined
      callback?.finish(response, message)
      throw err
    }
  })()

  return {
    provider: 'chatgpt',
    mode: 'browser',
    url: firstAttempt.url,
    instructions: 'Complete authorization in your browser.',
    completion,
    cancel: () => {
      cancelled = true
      const callback = activeCallback
      activeCallback = null
      activeResponse = undefined
      callback?.cancel('ChatGPT sign-in cancelled')
    },
  }
}

// ── Google AI Ultra plan (OAuth desktop client + DPoP) ──

// Google AI Ultra OAuth is not wired into the UI (not in CLOUD_PROVIDERS); supply credentials
// via environment variables if you re-enable it. No secrets are embedded in the source.
const GOOGLE_CLIENT_ID = process.env.CCURSOR_GOOGLE_CLIENT_ID || ''
const GOOGLE_CLIENT_SECRET = process.env.CCURSOR_GOOGLE_CLIENT_SECRET || ''
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const GOOGLE_QUOTA_SCOPE = 'https://www.googleapis.com/auth/generative-language.peruserquota'

interface GoogleTokenResult {
  status: number
  tokens?: OAuthTokens
  error?: string
  nonce?: string
  serverTime?: number
}

async function googleTokenRequest(
  form: Record<string, string>,
  proof: { key: DPoPKey, jti: string, nonce?: string, iat?: number },
): Promise<GoogleTokenResult> {
  const iat = proof.iat ?? Math.floor(Date.now() / 1000)
  const dpop = await dpopProof({ key: proof.key, url: GOOGLE_TOKEN_URL, jti: proof.jti, iat, nonce: proof.nonce })
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'DPoP': dpop,
      'User-Agent': APP_UA,
    },
    body: new URLSearchParams({
      ...form,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
    }).toString(),
  })
  const text = await response.text()
  const json = parseJson(text)
  const error = typeof json?.error === 'string'
    ? json.error
    : typeof json?.error?.message === 'string'
      ? json.error.message
      : undefined
  const dateHeader = response.headers.get('date')
  const parsedDate = dateHeader ? Date.parse(dateHeader) : Number.NaN
  return {
    status: response.status,
    tokens: response.ok ? json as OAuthTokens : undefined,
    error,
    nonce: response.headers.get('dpop-nonce') ?? undefined,
    serverTime: Number.isNaN(parsedDate) ? undefined : Math.floor(parsedDate / 1000),
  }
}

export async function refreshGoogleCredential(cred: CloudCredential): Promise<CloudCredential> {
  const metadata = cred.metadata ?? {}
  const key = metadata.dpopKey as DPoPKey | undefined
  if (!key)
    throw new Error('Sign in again to keep using your Google AI Ultra plan.')
  const form = { grant_type: 'refresh_token', refresh_token: cred.refreshToken ?? '' }
  const proof: { key: DPoPKey, nonce?: string, iat?: number } = {
    key,
    ...(typeof metadata.dpopNonce === 'string' ? { nonce: metadata.dpopNonce } : {}),
  }
  let result = await googleTokenRequest(form, { ...proof, jti: randomJti() })
  for (let retry = 0; retry < 2; retry++) {
    if (result.error === 'use_dpop_nonce' && result.nonce && proof.nonce !== result.nonce) {
      proof.nonce = result.nonce
    }
    else if (result.error === 'invalid_dpop_proof' && proof.iat === undefined && result.serverTime) {
      proof.iat = result.serverTime
    }
    else {
      break
    }
    result = await googleTokenRequest(form, { ...proof, jti: randomJti() })
  }
  if (result.error === 'invalid_grant' || result.error === 'unauthorized_client')
    throw new Error('Your Google AI Ultra sign-in expired. Sign in with Google again from the Cursor++ panel.')
  const tokens = result.tokens
  if (!tokens)
    throw new Error(`Google sign-in failed: ${result.error ?? `HTTP ${result.status}`}`)
  return saveCredential({
    ...cred,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? cred.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    metadata: {
      ...metadata,
      ...(result.nonce ?? proof.nonce ? { dpopNonce: result.nonce ?? proof.nonce } : {}),
    },
  })
}

export async function startGoogleLogin(): Promise<CloudLoginStart> {
  const { verifier, challenge } = generatePkce()
  const state = randomToken()
  const nonce = randomToken()
  const key = await generateDPoPKey()
  const callback = await startCallbackServer({ path: '/oauth2callback', expectedState: state, providerName: 'Google AI Ultra' })
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: callback.redirect,
    response_type: 'code',
    scope: `openid email profile ${GOOGLE_QUOTA_SCOPE}`,
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    nonce,
  })}`

  let responseRef: Parameters<typeof callback.finish>[0]
  const completion = (async () => {
    try {
      const received = await callback.wait()
      responseRef = received.response
      const result = await googleTokenRequest({
        grant_type: 'authorization_code',
        code: received.code,
        code_verifier: verifier,
        redirect_uri: callback.redirect,
      }, {
        key,
        jti: createHash('sha256').update(received.code).digest('base64url'),
      })
      const tokens = result.tokens
      if (!tokens)
        throw new Error(`Google sign-in failed: ${result.error ?? `HTTP ${result.status}`}`)
      if (!tokens.refresh_token)
        throw new Error('Google didn\'t return a refresh token. Sign in again to approve access.')
      if (!tokens.id_token)
        throw new Error('Google didn\'t return the expected tokens. Sign in again.')
      if (!tokens.scope?.split(' ').includes(GOOGLE_QUOTA_SCOPE))
        throw new Error('Google didn\'t grant access to your plan. Sign in again and approve access.')
      const decoded = decodeJwt(tokens.id_token)
      const claims = decoded?.payload
      const validIssuer = claims && ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)
      if (!claims || !validIssuer || claims.aud !== GOOGLE_CLIENT_ID || claims.nonce !== nonce
        || (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now() - 60_000)) {
        throw new Error('Google returned an unexpected identity. Sign in again.')
      }
      const created = saveCredential({
        provider: 'google-ai-plan',
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
        ...(typeof claims.email === 'string' ? { account: { email: claims.email } } : {}),
        metadata: {
          ...(typeof claims.email === 'string' ? { email: claims.email } : {}),
          ...(typeof claims.sub === 'string' ? { sub: claims.sub } : {}),
          dpopKey: key,
        },
        updatedAt: Date.now(),
      })
      // Validate the refresh flow immediately, like OpenCode does, so a bad key fails now.
      const credential = await refreshGoogleCredential(created)
      callback.finish(responseRef)
      return credential
    }
    catch (err) {
      callback.finish(responseRef, err instanceof Error ? err.message : String(err))
      throw err
    }
  })()

  return {
    provider: 'google-ai-plan',
    mode: 'browser',
    url,
    instructions: 'Complete Google sign-in in your browser.',
    completion,
    cancel: () => callback.cancel('Google sign-in cancelled'),
  }
}

// ── GitHub Copilot device flow ──

const GITHUB_CLIENT_ID = 'Ov23li8tweQw6odWQebz'
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code'
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const GITHUB_USER_API_VERSION = '2025-04-01'

interface GitHubDeviceResponse {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in?: number
  interval?: number
  error?: string
  error_description?: string
}

interface GitHubTokenResponse {
  access_token?: string
  error?: string
  interval?: number
}

export function copilotEntitlementError(user: { chat_enabled?: boolean, can_signup_for_limited?: boolean }): string | undefined {
  if (user.chat_enabled !== false)
    return undefined
  if (user.can_signup_for_limited)
    return 'This GitHub account is not signed up for GitHub Copilot. Sign up at https://github.com/features/copilot/plans and connect again.'
  return 'This GitHub account does not have GitHub Copilot access. It needs an active subscription or an organization seat.'
}

async function githubCopilotUser(accessToken: string): Promise<{ chat_enabled?: boolean, can_signup_for_limited?: boolean, endpoints?: { api?: string }, login?: string } | undefined> {
  const response = await fetch('https://api.github.com/copilot_internal/user', {
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${accessToken}`,
      'User-Agent': APP_UA,
      'X-GitHub-Api-Version': GITHUB_USER_API_VERSION,
    },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok)
    return undefined
  const json = parseJson(await response.text())
  return json && typeof json === 'object' ? json : undefined
}

async function githubAccountInfo(accessToken: string): Promise<CloudCredential['account'] | undefined> {
  try {
    const response = await fetch('https://api.github.com/user', {
      headers: {
        'Accept': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
        'User-Agent': APP_UA,
        'X-GitHub-Api-Version': GITHUB_USER_API_VERSION,
      },
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok)
      return undefined
    const json = parseJson(await response.text()) as any
    if (!json || typeof json !== 'object')
      return undefined
    return {
      ...(typeof json.login === 'string' ? { login: json.login } : {}),
      ...(typeof json.name === 'string' ? { name: json.name } : {}),
      ...(typeof json.email === 'string' ? { email: json.email } : {}),
    }
  }
  catch {
    return undefined
  }
}

export async function startGitHubDeviceLogin(): Promise<CloudLoginStart> {
  const response = await fetch(GITHUB_DEVICE_CODE_URL, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'User-Agent': APP_UA },
    body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, scope: 'read:user' }),
  })
  const device = parseJson(await response.text()) as GitHubDeviceResponse | null
  if (!response.ok || !device?.device_code || !device.user_code)
    throw new Error(`GitHub device authorization failed: ${device?.error_description || device?.error || `HTTP ${response.status}`}`)
  const verificationUrl = device.verification_uri || 'https://github.com/login/device'
  let cancelled = false
  let cancelledReject: ((err: Error) => void) | undefined
  const cancelledPromise = new Promise<never>((_, reject) => {
    cancelledReject = reject
  })

  const completion = (async () => {
    const deadline = Date.now() + (device.expires_in ?? 900) * 1000
    let interval = Math.max(device.interval ?? 5, 1) * 1000
    while (Date.now() < deadline) {
      if (cancelled)
        throw new Error('GitHub sign-in cancelled')
      await Promise.race([sleep(interval + 2000), cancelledPromise])
      if (cancelled)
        throw new Error('GitHub sign-in cancelled')
      const tokenRes = await fetch(GITHUB_ACCESS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'User-Agent': APP_UA },
        body: JSON.stringify({
          client_id: GITHUB_CLIENT_ID,
          device_code: device.device_code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      })
      const token = parseJson(await tokenRes.text()) as GitHubTokenResponse | null
      if (token?.access_token) {
        const user = await githubCopilotUser(token.access_token)
        const denied = user ? copilotEntitlementError(user) : undefined
        if (denied)
          throw new Error(denied)
        const apiEndpoint = typeof user?.endpoints?.api === 'string'
          ? user.endpoints.api.replace(/\/+$/, '')
          : undefined
        const account = await githubAccountInfo(token.access_token)
        return saveCredential({
          provider: 'github-copilot',
          accessToken: token.access_token,
          refreshToken: token.access_token,
          expiresAt: 0,
          ...(account ? { account } : {}),
          metadata: {
            host: 'github.com',
            ...(apiEndpoint ? { apiEndpoint } : {}),
            ...(user?.login ? { login: user.login } : {}),
          },
          updatedAt: Date.now(),
        })
      }
      if (token?.error === 'authorization_pending')
        continue
      if (token?.error === 'slow_down') {
        interval = (token.interval && token.interval > 0 ? token.interval * 1000 : interval + 5000)
        continue
      }
      throw new Error(`Device authorization failed${token?.error ? `: ${token.error}` : ''}`)
    }
    throw new Error('GitHub device sign-in timed out')
  })()

  return {
    provider: 'github-copilot',
    mode: 'device',
    url: verificationUrl,
    userCode: device.user_code,
    instructions: `Open ${verificationUrl} and enter code ${device.user_code}`,
    completion,
    cancel: () => {
      cancelled = true
      cancelledReject?.(new Error('GitHub sign-in cancelled'))
    },
  }
}

export async function revokeCloudCredential(provider: CloudProviderType): Promise<void> {
  const cred = getCredential(provider)
  if (!cred) {
    deleteCredential(provider)
    return
  }
  try {
    if (provider === 'chatgpt') {
      const clientID = cred.metadata?.clientID
      if (clientID && cred.refreshToken) {
        await fetch(`${OPENAI_ISSUER}/api/accounts/oauth/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': APP_UA },
          body: new URLSearchParams({
            token: cred.refreshToken,
            token_type_hint: 'refresh_token',
            client_id: clientID,
          }).toString(),
          signal: AbortSignal.timeout(5000),
        })
      }
    }
    else if (provider === 'google-ai-plan' && cred.refreshToken) {
      await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': APP_UA },
        body: new URLSearchParams({ token: cred.refreshToken }).toString(),
        signal: AbortSignal.timeout(5000),
      })
    }
  }
  catch {
    // Local sign-out still succeeds if the provider is unreachable.
  }
  deleteCredential(provider)
}

// ── Ollama Cloud API key ──

/** Validates an Ollama Cloud API key against the model list, then stores it locally. */
export async function connectOllamaCloud(apiKey: string): Promise<CloudCredential> {
  const key = apiKey.trim()
  if (!key)
    throw new Error('Enter an Ollama Cloud API key.')
  // /v1/models is public on ollama.com, so validate the key with the authenticated balance endpoint.
  let response: Response
  try {
    response = await fetch(`${CLOUD_PROVIDER_BASE_URLS['ollama-cloud'].replace(/\/v1$/, '')}/api/balance`, {
      headers: { 'Authorization': `Bearer ${key}`, 'User-Agent': APP_UA },
      signal: AbortSignal.timeout(15_000),
    })
  }
  catch (cause) {
    throw new Error(`Could not reach Ollama Cloud: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  const text = await response.text().catch(() => '')
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw new Error(`Ollama Cloud rejected this API key. Create a new key at ${OLLAMA_CLOUD_KEY_URL}.`)
    throw new Error(`Ollama Cloud key check failed: HTTP ${response.status} ${text.slice(0, 120)}`.trim())
  }
  return saveCredential({
    provider: 'ollama-cloud',
    accessToken: key,
    expiresAt: 0,
    account: { name: 'API key saved' },
    metadata: { keyUrl: OLLAMA_CLOUD_KEY_URL },
    updatedAt: Date.now(),
  })
}

export async function startCloudLogin(provider: CloudProviderType): Promise<CloudLoginStart> {
  switch (provider) {
    case 'claude-agent':
      throw new Error('Claude Agent uses the local Claude Code CLI. Run `claude auth login` in a terminal.')
    case 'chatgpt': return startChatGPTLogin()
    case 'google-ai-plan': return startGoogleLogin()
    case 'github-copilot': return startGitHubDeviceLogin()
    case 'ollama-cloud':
      throw new Error('Ollama Cloud uses an API key. Paste your key in the Cursor++ panel.')
  }
}
