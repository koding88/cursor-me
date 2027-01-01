/**
 * ZCode, over the gateway's Chat Completions wire.
 *
 * `run` drives `zcode app-server --stdio`. `launch`/`createParser` are the older one-shot
 * `zcode --prompt --output-format stream-json`, which cannot ask the user anything.
 */
import type { HarnessAdapter } from './types'
import { buildZcodeConfig, runZcode, zcodeConfigPath, zcodeEnv } from '../transports/zcode'
import { contentText, errorText, num, obj, str, toUsage } from './shared'

export const zcodeAdapter: HarnessAdapter = {
  name: 'ZCode',
  requiresResult: true,

  run: runZcode,

  launch: ({ runId, root, home, cwd, prompt, imagePaths, resumeId, gatewayUrl, token }) => {
    return {
      args: [
        // ZCode rejects a separate value that starts with a dash.
        ...(prompt.startsWith('-') ? [`--prompt=${prompt}`] : ['--prompt', prompt]),
        '--cwd',
        cwd,
        '--mode',
        'yolo',
        '--output-format',
        'stream-json',
        '--no-color',
        ...(resumeId ? ['--resume', resumeId] : []),
        ...imagePaths.flatMap(path => ['--attach', path]),
      ],
      env: zcodeEnv(root, home, runId),
      configFile: { path: zcodeConfigPath(home, runId), content: JSON.stringify(buildZcodeConfig(`${gatewayUrl}/openai/v1`, token), null, 2) },
    }
  },

  createParser: stream => (event) => {
    const payload = obj(event.payload)
    const sessionId = str(event.sessionId)
    // Subagents run in sessions of their own and report on the same stream.
    if (sessionId && stream.sessionId && sessionId !== stream.sessionId && event.type !== 'result')
      return
    stream.sessionId = sessionId || stream.sessionId

    switch (event.type) {
      case 'model.streaming': {
        const kind = str(payload.kind)
        if (kind === 'text_start') {
          stream.breakText()
        }
        else if (kind === 'text_delta') {
          stream.addText(str(payload.delta))
        }
        else if (/^(?:thinking|reasoning)/.test(kind)) {
          stream.addThinking(str(payload.delta))
          if (kind.endsWith('_end'))
            stream.endThinking()
        }
        break
      }
      case 'tool.updated': {
        const id = str(payload.toolCallId)
        // A subagent's tool call, mirrored into the main session.
        if (id.startsWith('tool_subagent_'))
          break
        // Input comes with "scheduled"; "started" repeats the call without it.
        if (payload.kind === 'scheduled' || payload.kind === 'started') {
          stream.startTool(id, str(payload.toolName), obj(payload.input))
        }
        else if (payload.kind === 'result') {
          const result = obj(payload.result)
          const exitCode = obj(obj(obj(result.perf).detail).command).exitCode
          stream.finishTool(id, {
            output: contentText(result.content) || (result.success === false ? errorText(result.error, 'Tool failed') : ''),
            isError: result.success === false || (typeof exitCode === 'number' && exitCode !== 0),
            ...(typeof exitCode === 'number' ? { exitCode } : {}),
          })
        }
        else if (payload.kind === 'error') {
          stream.finishTool(id, { output: errorText(payload.error, 'Tool failed'), isError: true })
        }
        break
      }
      case 'turn.failed':
      case 'session.error': {
        const error = obj(payload.error ?? event.error)
        const message = errorText(payload.error ?? event.error ?? payload, 'ZCode reported an error.')
        const cause = str(error.underlyingErrorMessage)
        stream.error = cause && !message.includes(cause) ? `${message} ${cause}` : message
        break
      }
      case 'result': {
        const usage = obj(event.usage)
        stream.usage = toUsage(num(usage.inputTokens), num(usage.outputTokens), num(usage.cacheReadTokens), num(usage.cacheWriteTokens))
        const failure = [event.resultType, obj(event.projection).status].map(value => str(value)).find(value => /error|fail/i.test(value))
        if (failure)
          stream.error ??= errorText(event, `ZCode stopped (${failure}).`)
        if (stream.error)
          break
        stream.completed = true
        stream.addFinalText(str(event.response))
        break
      }
    }
  },
}
