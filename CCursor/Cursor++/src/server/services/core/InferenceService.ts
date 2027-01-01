/**
 * aiserver.v1.InferenceService — 推理服务
 *
 * 7 方法:
 *   - StartRunInferenceImagePrecaption (unary) — 发送前预生成图片描述 (上传图片)
 *   - RecordAgentFollowupClassification, RecordAgentPostTurnLabeling (unary) — 上报对话内容用于标注
 *   - Stream, RunInference (bidi), RunInferenceSSE, RunInferencePoll — 推理流
 *
 * BYOK:
 *   - 三个 unary 始终 stub。
 *   - Route B (harnessMode='cursor'): RunInferenceSSE 由本地翻译器服务 (官方 managed-local 环路
 *     把 RunInference bidi 降级为 RunInferenceSSE 接收 + BidiAppend 发送)。请求帧经 BidiAppend 进
 *     inferenceSession, 响应帧由 runInferenceSSE 翻译 provider 流产生。
 *   - RunInference bidi 本身不在白名单, 直通官方。
 */
import type { ConnectRouter } from '@connectrpc/connect'
import { InferenceService, RunInferenceImagePrecaptionOutcome } from '../../gen/aiserver_v1_pb'
import { closeInferenceStream, openInferenceStream } from '../../handlers/agent/inferenceSession'
import { logger } from '../../logger'
import { runInferenceSSE } from '../harness/inferenceRun'
import { streamModelForInvocation } from '../harness/providerStream'

export default (router: ConnectRouter) => {
  router.service(InferenceService, {
    startRunInferenceImagePrecaption: async () => ({ outcome: RunInferenceImagePrecaptionOutcome.SKIPPED }),
    recordAgentFollowupClassification: async () => ({}),
    recordAgentPostTurnLabeling: async () => ({}),

    // Route B managed-local inference: server-streaming RunInferenceServerMessage frames.
    async* runInferenceSSE(req) {
      const requestId = req.requestId
      if (!requestId) {
        logger.warn('[SVC] RunInferenceSSE missing requestId')
        return
      }
      logger.info({ requestId }, '[SVC] RunInferenceSSE started')
      openInferenceStream(requestId)
      try {
        yield* runInferenceSSE(requestId, { streamModel: streamModelForInvocation })
      }
      finally {
        closeInferenceStream(requestId)
        logger.info({ requestId }, '[SVC] RunInferenceSSE closed')
      }
    },

    // RunInferencePoll — fallback polling variant of the inference stream. Route B uses the
    // RunInferenceSSE + BidiAppend pair; the poll variant is served as an empty (clean) stream so
    // a client that probes it gets a valid, error-free response instead of an unimplemented trailer.
    // eslint-disable-next-line require-yield
    async* runInferencePoll() {
      logger.info('[SVC] RunInferencePoll (empty stream; use RunInferenceSSE)')
    },
  })
}
