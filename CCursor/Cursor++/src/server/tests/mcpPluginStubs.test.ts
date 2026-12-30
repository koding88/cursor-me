import { createClient, createRouterTransport } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'
import {
  DashboardService,
  DeleteMcpOAuthTokenResponse_Outcome,
} from '../gen/aiserver_v1_pb'
import routes from '../services'

const transport = createRouterTransport(routes)
const dashboard = createClient(DashboardService, transport)

const EMPTY_MCP_CONFIG = '{"mcpServers":{}}'

describe('mCP/plugin stubs on DashboardService', () => {
  it('getMcpConfig returns empty mcpServers config and empty metadata map', async () => {
    const res = await dashboard.getMcpConfig({
      teamScope: false,
      teamId: 0,
      redactSecrets: true,
      expandPluginVariables: false,
      localOverrideRowsOnly: false,
    })
    expect(res.configJson).toBe(EMPTY_MCP_CONFIG)
    expect(JSON.parse(res.configJson)).toEqual({ mcpServers: {} })
    expect(res.serverMetadataByName).toEqual({})
  })

  it('getAvailableMcpServers returns an empty server list', async () => {
    const res = await dashboard.getAvailableMcpServers({})
    expect(res.servers).toEqual([])
  })

  it('probeMcpUrl reports probing unavailable without any authUrl', async () => {
    const res = await dashboard.probeMcpUrl({
      url: 'https://example.invalid/mcp',
      headers: {},
      oauthRedirectUri: 'http://localhost/callback',
      authClientId: '',
      authClientSecret: '',
      hostedLoopbackCallbackCapable: false,
    } as any)
    expect(res.isAvailable).toBe(false)
    expect(res.requiresAuth).toBe(false)
    expect(res.authUrl).toBeUndefined()
    expect(res.error).toMatch(/unavailable in BYOK mode/i)
  })

  it('completeMcpOAuth returns empty strings for both fields', async () => {
    const res = await dashboard.completeMcpOAuth({
      stateId: 'state-1',
      authorizationCode: 'code-1',
    })
    expect(res.postAuthReturnUrl).toBe('')
    expect(res.accountKey).toBe('')
  })

  it('deleteMcpOAuthToken returns NOT_FOUND without erroring', async () => {
    const res = await dashboard.deleteMcpOAuthToken({
      serverUrl: 'https://example.invalid/mcp',
      source: 'portal',
      accountKey: '',
    })
    expect(res.outcome).toBe(DeleteMcpOAuthTokenResponse_Outcome.NOT_FOUND)
  })

  it('getPluginMcpConfig returns empty mcpServers config and empty commitSha', async () => {
    const res = await dashboard.getPluginMcpConfig({ pluginId: 1n })
    expect(res.configJson).toBe(EMPTY_MCP_CONFIG)
    expect(res.commitSha).toBe('')
  })

  it('addMcpServersFromPlugin returns no added server ids', async () => {
    const res = await dashboard.addMcpServersFromPlugin({
      pluginId: 1n,
      scope: 'user',
      substitutions: {},
      oauthRedirectUri: '',
    })
    expect(res.addedServerIds).toEqual([])
  })
})
