/**
 * aiserver.v1.ClientLoggerService — 客户端调试日志服务
 *
 * 2 方法:
 *   - GetDebuggingDataUploadUrl (unary) — 获取调试数据上传 URL
 *   - LogWhenTabTurnsOff (unary) — Tab 关闭时上报日志
 *
 * Transport: backendUrl (api2.cursor.sh)
 *
 * BYOK: 返回空 URL，不向官方上传调试数据
 */
import type { ConnectRouter } from '@connectrpc/connect';
import { ClientLoggerService } from '../../gen/aiserver_v1_pb';

export default (router: ConnectRouter) => {
    router.service(ClientLoggerService, {
        getDebuggingDataUploadUrl: async () => ({ url: '' }),
    });
};
