/**
 * DeepSeek Harness, over the gateway's Anthropic Messages wire. `run` drives `dsh --profile sdk`;
 * `launch` and `createParser` are the older one-shot `dsh --profile headless --json` path.
 */
import type { HarnessAdapter } from './types'
import { join } from 'node:path'
import { runDeepseek } from '../transports/deepseek'
import { contentText, errorText, num, obj, str, toUsage } from './shared'

const EXIT_CODE = /\n?\[exit code: (\d+)\]\s*$/

export const deepseekAdapter: HarnessAdapter = {
  name: 'DeepSeek Harness',
  requiresResult: true,
  run: runDeepseek,

  launch: ({ root, prompt, imagePaths, resumeId, gatewayUrl, token }) => ({
    args: [
      '--profile',
      'headless',
      '--json',
      '--permission-mode',
      'danger-full-access',
      ...(resumeId ? ['--session-id', resumeId] : []),
      '--',
      imagePaths.length > 0 ? `${prompt}\n\nAttached images: ${imagePaths.join(' ')}` : prompt,
    ],
    env: {
      DSH_HOME: join(root, 'dsh-home'),
      DEEPSEEK_BASE_URL: `${gatewayUrl}/anthropic`,
      DEEPSEEK_API_KEY: token,
    },
  }),

  createParser: stream => (event) => {
    switch (event.type) {
      case 'session':
        stream.sessionId = str(event.sessionId) || stream.sessionId
        break
      case 'text':
        stream.addText(str(event.text))
        break
      case 'thinking':
        stream.addThinking(str(event.text))
        break
      case 'tool_call':
        stream.startTool(str(event.callId), str(event.tool), obj(event.input))
        break
      case 'tool_result': {
        const text = contentText(event.result)
        const exitCode = EXIT_CODE.exec(text)?.[1]
        stream.finishTool(str(event.callId), {
          output: exitCode ? text.replace(EXIT_CODE, '') : text || errorText(event.error, ''),
          isError: event.status === 'error' || !!event.error || Number(exitCode ?? 0) !== 0,
          ...(exitCode ? { exitCode: Number(exitCode) } : {}),
        })
        break
      }
      case 'status': {
        if (event.phase === 'step_start')
          stream.breakText()
        if (event.phase !== 'step_end' && event.phase !== 'turn_end')
          break
        stream.endThinking()
        if (event.phase === 'step_end' && event.usage) {
          const usage = obj(event.usage)
          const previous = stream.usage
          stream.usage = toUsage(
            num(previous?.inputTokens) + num(usage.inputTokens),
            num(previous?.outputTokens) + num(usage.outputTokens),
            num(previous?.cacheReadTokens) + num(usage.cacheReadTokens),
            num(previous?.cacheWriteTokens) + num(usage.cacheWriteTokens),
          )
        }
        break
      }
      case 'final': {
        stream.sessionId = str(event.sessionId) || stream.sessionId
        const reason = obj(event.reason)
        if (reason.kind !== 'completed') {
          stream.error = errorText(reason, `DeepSeek Harness stopped (${str(reason.kind, 'unknown reason')}).`)
          break
        }
        stream.error = undefined
        stream.completed = true
        // The last step's text in full; `text` events are cut off at 8 KiB.
        stream.addFinalText(str(event.text))
        break
      }
      case 'error':
        stream.error = errorText(event, 'DeepSeek Harness reported an error.')
        break
    }
  },
}
