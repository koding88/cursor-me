import type { DescMethod } from '@bufbuild/protobuf'
import type { AddressInfo } from 'node:net'
import { create, toBinary } from '@bufbuild/protobuf'
import { createClient, createRouterTransport } from '@connectrpc/connect'
import { fastifyConnectPlugin } from '@connectrpc/connect-fastify'
import { createConnectTransport } from '@connectrpc/connect-node'
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BYOK_REDIRECT } from '../data/defaults'
import {
  AiService,
  BugBotStatus_Status,
  CodebaseSnapshotService,
  DashboardService,
  FastRepoInitHandshakeV2Response_Status,
  FastUpdateFileV2Response_Status,
  FileSyncService,
  FSSyncErrorType,
  FSUploadErrorType,
  InferenceService,
  PrepaidBillingMode,
  RemoveRepositoryResponse_Status,
  RepositoryService,
  RunInferenceImagePrecaptionOutcome,
  XaiCommerceBearerRefusalReason,
} from '../gen/aiserver_v1_pb'
import routes from '../services'

const transport = createRouterTransport(routes)
const ai = createClient(AiService, transport)
const dashboard = createClient(DashboardService, transport)
const fileSync = createClient(FileSyncService, transport)
const repository = createClient(RepositoryService, transport)
const snapshot = createClient(CodebaseSnapshotService, transport)
const inference = createClient(InferenceService, transport)

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = []
  for await (const item of stream)
    items.push(item)
  return items
}

describe('tier B dashboard stubs', () => {
  it('setUserPrivacyMode resolves', async () => {
    await expect(dashboard.setUserPrivacyMode({})).resolves.toBeDefined()
  })

  it('getUserPrepaidBilling reports no prepaid balance', async () => {
    const res = await dashboard.getUserPrepaidBilling({})
    expect(res.billingMode).toBe(PrepaidBillingMode.ON_DEMAND)
    expect(res.eligible).toBe(false)
    expect(res.availableCents).toBe(0n)
    expect(res.topUps).toEqual([])
    expect(res.autoTopUp).toBeUndefined()
  })

  it('getXaiCommerceBearerToken refuses without a credential', async () => {
    const res = await dashboard.getXaiCommerceBearerToken({})
    expect(res.result.case).toBe('refusal')
    expect(res.result.value).toMatchObject({ reason: XaiCommerceBearerRefusalReason.UNAVAILABLE })
  })
})

describe('tier B upload blocking', () => {
  it('reports file sync as disabled', async () => {
    expect((await fileSync.fSIsEnabledForUser({})).enabled).toBe(false)
  })

  it('never acknowledges a file sync or upload as stored', async () => {
    for (const call of [fileSync.fSSyncFile, fileSync.fSInternalSyncFile])
      expect((await call({})).error).toBe(FSSyncErrorType.FS_SYNC_ERROR_TYPE_NON_EXISTANT)
    for (const call of [fileSync.fSUploadFile, fileSync.fSInternalUploadFile])
      expect((await call({})).error).toBe(FSUploadErrorType.FS_UPLOAD_ERROR_TYPE_NON_EXISTANT)
  })

  it('fails the indexing handshake and file updates', async () => {
    const handshake = await repository.fastRepoInitHandshakeV2({})
    expect(handshake.status).toBe(FastRepoInitHandshakeV2Response_Status.FAILURE)
    expect(handshake.codebases).toEqual([])
    expect((await repository.fastUpdateFileV2({})).status).toBe(FastUpdateFileV2Response_Status.FAILURE)
  })

  it('syncMerkleSubtreeV2 matches every requested path so nothing is uploaded', async () => {
    const res = await repository.syncMerkleSubtreeV2({ localPartialPaths: [{}, {}] })
    expect(res.result).toEqual({ case: 'match', value: true })
    expect(res.results.map(r => r.result)).toEqual([
      { case: 'match', value: true },
      { case: 'match', value: true },
    ])
  })

  it('does not claim an official index was removed', async () => {
    expect((await repository.removeRepositoryV2({})).status).toBe(RemoveRepositoryResponse_Status.NOT_FOUND)
  })

  it('semantic search streams end empty', async () => {
    expect(await collect(repository.semSearch({}))).toEqual([])
    expect(await collect(repository.semSearchFast({}))).toEqual([])
  })

  it('codebase snapshots never request a packfile upload', async () => {
    expect((await snapshot.getCodebaseSnapshotStatus({})).status.case).toBe('verified')
    expect((await snapshot.createPackfileUpload({})).result.case).toBe('alreadyUploaded')
  })
})

describe('tier B inference stubs', () => {
  it('skips image precaptioning', async () => {
    const res = await inference.startRunInferenceImagePrecaption({ image: new Uint8Array([1]) })
    expect(res.outcome).toBe(RunInferenceImagePrecaptionOutcome.SKIPPED)
  })
})

describe('tier B streams', () => {
  async function* noInput(): AsyncGenerator<never> {}

  it('bugbot streams report an error status and end', async () => {
    const plain = await collect(ai.streamBugBot({}))
    expect(plain.map(r => r.status?.status)).toEqual([BugBotStatus_Status.ERROR])
    for (const stream of [ai.streamBugBotAgenticSSE({ requestId: 'r1' }), ai.streamBugBotAgentic(noInput())]) {
      const messages = await collect(stream)
      expect(messages).toHaveLength(1)
      expect(messages[0]!.message).toMatchObject({
        case: 'bugbotResponse',
        value: { status: { status: BugBotStatus_Status.ERROR } },
      })
    }
  })

  it('stt streams end with an empty final transcript', async () => {
    for (const stream of [ai.streamSttSSE({ requestId: 'r2' }), ai.streamStt(noInput())])
      expect(await collect(stream)).toMatchObject([{ text: '', isFinal: true }])
  })
})

describe('tier B redirects over HTTP/1.1', () => {
  const app = Fastify()
  let baseUrl = ''

  beforeAll(async () => {
    await app.register(fastifyConnectPlugin, { routes })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  })

  afterAll(() => app.close())

  const services = [FileSyncService, RepositoryService, CodebaseSnapshotService, InferenceService]
  const redirected = services.flatMap(service => service.methods.filter(method =>
    BYOK_REDIRECT.includes(service.typeName) || BYOK_REDIRECT.includes(`${service.typeName}/${method.name}`)))

  it.each(redirected.map(method => [`${method.parent.typeName}/${method.name}`, method] as [string, DescMethod]))(
    '%s is implemented',
    async (path, method) => {
      const payload = toBinary(method.input, create(method.input))
      const streaming = method.methodKind !== 'unary'
      const res = await fetch(`${baseUrl}/${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': streaming ? 'application/connect+proto' : 'application/proto',
          'Connect-Protocol-Version': '1',
        },
        body: streaming ? new Uint8Array([0, 0, 0, 0, payload.length, ...payload]) : new Uint8Array(payload),
      })
      expect(res.status).toBe(200)
      expect(await res.text()).not.toContain('"error"')
    },
  )

  it('sse stream stubs work over the real transport', async () => {
    const client = createClient(AiService, createConnectTransport({ baseUrl, httpVersion: '1.1' }))
    expect(await collect(client.streamBugBot({}))).toHaveLength(1)
    expect(await collect(client.streamBugBotAgenticSSE({ requestId: 'r3' }))).toHaveLength(1)
    expect(await collect(client.streamSttSSE({ requestId: 'r4' }))).toHaveLength(1)
  })
})
