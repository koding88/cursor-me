/**
 * aiserver.v1.CodebaseSnapshotService — 代码库快照服务 (git packfile 上传)
 *
 * 6 方法:
 *   - RegisterCodebase, RegisterCodebaseSnapshot — 登记代码库/快照
 *   - GetCodebaseSnapshotStatus — 查询快照状态
 *   - CreatePackfileUpload, UploadPackfileChunk, CompletePackfileUpload — 上传 packfile
 *
 * BYOK: 整服务拦截, 不上传代码。返回 verified / alreadyUploaded 让客户端跳过上传;
 *   实际没有任何快照被保存。
 */
import type { ConnectRouter } from '@connectrpc/connect'
import { CodebaseSnapshotService } from '../../gen/aiserver_v1_pb'

export default (router: ConnectRouter) => {
  router.service(CodebaseSnapshotService, {
    registerCodebase: async () => ({}),
    registerCodebaseSnapshot: async () => ({}),
    getCodebaseSnapshotStatus: async () => ({ status: { case: 'verified', value: {} } }),
    createPackfileUpload: async () => ({ result: { case: 'alreadyUploaded', value: {} } }),
    uploadPackfileChunk: async () => ({}),
    completePackfileUpload: async () => ({}),
  })
}
