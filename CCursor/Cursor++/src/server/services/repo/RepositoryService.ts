/**
 * aiserver.v1.RepositoryService — 代码仓库索引服务
 *
 * 19 方法:
 *   - FastRepoInitHandshake (unary) — 仓库初始化握手
 *   - SemSearchFast (unary) — 语义搜索 (→ http2RepoTransport)
 *   - TriggerReindex (unary) — 触发重新索引
 *   - GetRepoInfo, GetRepoSyncStatus — 仓库状态
 *   - StreamRegisterRepos (server_streaming) — 注册仓库流
 *   - StreamFastRepoInit (server_streaming) — 快速初始化流
 *   - ListRepoFiles, GetFileMetadata — 文件列表/元数据
 *   - 等等
 *
 * Transport: repoTransport (repoBackendUrl, repo42.cursor.sh)
 *
 * BYOK: 整服务拦截, 不上传代码索引。握手返回 FAILURE, Merkle 比对返回 match (无需上传),
 *   搜索返回空。RemoveRepositoryV2 返回 NOT_FOUND 而不是成功: 官方侧已有的索引并未被删除。
 */
import type { ConnectRouter } from '@connectrpc/connect';
import {
    FastRepoInitHandshakeResponse_Status,
    FastRepoInitHandshakeV2Response_Status,
    FastUpdateFileResponse_Status,
    FastUpdateFileV2Response_Status,
    GetCopyStatusResponse_CompletedStatus,
    GetCopyStatusResponse_Phase,
    RemoveRepositoryResponse_Status,
    RepositoryService,
} from '../../gen/aiserver_v1_pb';

export default (router: ConnectRouter) => {
    router.service(RepositoryService, {
        fastRepoInitHandshake: async () => ({ status: FastRepoInitHandshakeResponse_Status.FAILURE }),
        fastRepoInitHandshakeV2: async () => ({
            status: FastRepoInitHandshakeV2Response_Status.FAILURE,
            codebases: [],
        }),
        syncMerkleSubtree: async () => ({ result: { case: 'match', value: true } }),
        syncMerkleSubtreeV2: async (req) => ({
            result: { case: 'match', value: true },
            results: req.localPartialPaths.map(() => ({ result: { case: 'match' as const, value: true } })),
        }),
        fastUpdateFile: async () => ({ status: FastUpdateFileResponse_Status.FAILURE }),
        fastUpdateFileV2: async () => ({ status: FastUpdateFileV2Response_Status.FAILURE }),
        fastRepoSyncComplete: async () => ({}),
        ensureIndexCreated: async () => ({}),
        getCopyStatus: async () => ({
            phase: GetCopyStatusResponse_Phase.COMPLETED,
            completedStatus: GetCopyStatusResponse_CompletedStatus.FAILURE,
            errorMessage: 'Codebase indexing is disabled in BYOK mode',
        }),
        removeRepositoryV2: async () => ({ status: RemoveRepositoryResponse_Status.NOT_FOUND }),
        searchRepositoryV2: async () => ({ codeResults: [] }),
        async* semSearchFast() {},
        async* semSearch() {},
        async* getLineNumberClassifications() {},
        getHighLevelFolderDescription: async () => ({ description: '' }),
        getEmbeddings: async () => ({ embeddings: [] }),
        getUploadLimits: async () => ({ softLimit: 0, hardLimit: 0 }),
        getNumFilesToSend: async () => ({ numFiles: 0 }),
        getAvailableChunkingStrategies: async () => ({ chunkingStrategies: [] }),
    });
};
