/**
 * aiserver.v1.InferenceService — 推理服务
 *
 * 7 方法:
 *   - StartRunInferenceImagePrecaption (unary) — 发送前预生成图片描述 (上传图片)
 *   - RecordAgentFollowupClassification, RecordAgentPostTurnLabeling (unary) — 上报对话内容用于标注
 *   - Stream, RunInference, RunInferenceSSE, RunInferencePoll — 推理流
 *
 * BYOK: 只拦截前三个 unary。推理流需要完整的协议转换, 未实装也不在白名单内, 直通官方。
 */
import type { ConnectRouter } from '@connectrpc/connect'
import { InferenceService, RunInferenceImagePrecaptionOutcome } from '../../gen/aiserver_v1_pb'

export default (router: ConnectRouter) => {
  router.service(InferenceService, {
    startRunInferenceImagePrecaption: async () => ({ outcome: RunInferenceImagePrecaptionOutcome.SKIPPED }),
    recordAgentFollowupClassification: async () => ({}),
    recordAgentPostTurnLabeling: async () => ({}),
  })
}
