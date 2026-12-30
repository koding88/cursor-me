import { createClient, createRouterTransport } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'
import { Http2Config, ServerConfigService } from '../gen/aiserver_v1_pb'
import { buildServerConfig } from '../handlers/server/config'
import routes from '../services'

describe('server config dev user flag', () => {
  it('buildServerConfig enables the spoofable dev-user flag', () => {
    const config = buildServerConfig()
    expect(config.isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers).toBe(true)
    expect(config.http2Config).toBe(Http2Config.FORCE_ALL_DISABLED)
  })

  it('getServerConfig returns the flag over the Connect router transport', async () => {
    const client = createClient(ServerConfigService, createRouterTransport(routes))
    const res = await client.getServerConfig({})
    expect(res.isDevDoNotUseForSecretThingsBecauseCanBeSpoofedByUsers).toBe(true)
    expect(res.http2Config).toBe(Http2Config.FORCE_ALL_DISABLED)
  })
})
