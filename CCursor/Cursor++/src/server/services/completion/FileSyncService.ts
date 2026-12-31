/**
 * aiserver.v1.FileSyncService — 文件同步服务 (Tab 补全上下文)
 *
 * 9 方法:
 *   - FSIsEnabledForUser (unary) — 检查用户是否启用文件同步
 *   - FSConfig (unary) — 获取文件同步配置
 *   - FSSyncFile / FSUploadFile (unary) — 同步/上传文件内容到服务端
 *   - FSGetFileContents / FSGetMultiFileContents (unary) — 获取已同步文件
 *   - FSInternal* — 内部同步/上传/健康检查
 *
 * Transport: geoCppTransport (geoCppBackendUrl, gcpp.cursor.sh)
 *   不经过 api2，但部分配置下可能回落到 api2。
 *
 * BYOK: 隐私优先, 报告未启用并丢弃所有上传。同步/上传返回 NON_EXISTANT 而不是成功 ——
 *   客户端连续同步成功后会依赖服务端副本, 而这里并没有保存文件。
 */
import type { ConnectRouter } from '@connectrpc/connect';
import { FileSyncService, FSSyncErrorType, FSUploadErrorType } from '../../gen/aiserver_v1_pb';

const syncRejected = async () => ({ error: FSSyncErrorType.FS_SYNC_ERROR_TYPE_NON_EXISTANT });
const uploadRejected = async () => ({ error: FSUploadErrorType.FS_UPLOAD_ERROR_TYPE_NON_EXISTANT });

export default (router: ConnectRouter) => {
    router.service(FileSyncService, {
        fSIsEnabledForUser: async () => ({ enabled: false }),
        fSConfig: async () => ({}),
        fSSyncFile: syncRejected,
        fSUploadFile: uploadRejected,
        fSInternalSyncFile: syncRejected,
        fSInternalUploadFile: uploadRejected,
        fSGetFileContents: async () => ({ contents: '' }),
        fSGetMultiFileContents: async () => ({ files: [] }),
    });
};
