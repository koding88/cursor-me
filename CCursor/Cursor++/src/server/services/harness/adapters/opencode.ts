/**
 * opencode, over the gateway's Chat Completions wire. `run` drives its server API
 * (transports/opencode.ts); launch/createParser are the plain `opencode run --format json`.
 */
import type { HarnessAdapter } from './types'
import { join } from 'node:path'
import { addTokens, runOpencode, toolOutcome } from '../transports/opencode'
import { opencodeProviders } from '../transports/opencodeConfig'
import { contentText, errorText, obj, str } from './shared'

function buildConfig(baseURL: string, apiKey: string): unknown {
  return {
    providers: opencodeProviders(baseURL, apiKey),
    permissions: ['read', 'edit', 'shell', 'glob', 'grep']
      .map(action => ({ action, resource: '*', effect: 'allow' })),
  }
}

export const opencodeAdapter: HarnessAdapter = {
  name: 'opencode',
  requiresResult: false,
  run: runOpencode,

  launch: ({ runId, root, home, prompt, imagePaths, resumeId, gatewayUrl, token }) => {
    // One file per run: opencode reads it after launch, and another conversation may be starting too.
    const configPath = join(root, 'config', `opencode-${runId}.json`)
    return {
      args: [
        'run',
        '--format',
        'json',
        '--standalone',
        '--auto',
        '--thinking',
        '--model',
        'cursorpp/byok',
        ...(resumeId ? ['--session', resumeId] : []),
        ...imagePaths.flatMap(path => ['--file', path]),
        '--',
        prompt,
      ],
      env: {
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_DATA_HOME: join(home, '.local', 'share'),
        XDG_CACHE_HOME: join(home, '.cache'),
        OPENCODE_CONFIG: configPath,
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        OPENCODE_DISABLE_CLAUDE_CODE: '1',
        OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
      },
      configFile: { path: configPath, content: JSON.stringify(buildConfig(`${gatewayUrl}/openai/v1`, token), null, 2) },
    }
  },

  createParser: (stream) => {
    const seenByPart = new Map<string, string>()
    let currentPart = ''

    /** Part text is cumulative: return only what is new. */
    const newText = (part: Record<string, unknown>): string => {
      const id = str(part.id)
      const text = str(part.text)
      const seen = seenByPart.get(id) ?? ''
      if (id !== currentPart) {
        currentPart = id
        stream.breakText()
      }
      const delta = text.startsWith(seen) ? text.slice(seen.length) : text
      seenByPart.set(id, seen + delta)
      return delta
    }

    return (event) => {
      stream.sessionId = str(event.sessionID) || stream.sessionId
      const part = obj(event.part)
      if (event.type !== 'reasoning')
        stream.endThinking()
      switch (event.type) {
        case 'text':
          stream.addText(newText(part))
          break
        case 'reasoning':
          stream.addThinking(newText(part))
          break
        case 'tool_use': {
          const id = str(part.id) || str(part.callID)
          const state = obj(part.state)
          stream.startTool(id, str(part.tool), obj(state.input))
          if (state.status !== 'completed' && state.status !== 'error')
            break
          const failed = state.status === 'error'
          const output = failed ? errorText(state.error, 'Tool failed') : contentText(state.output)
          stream.finishTool(id, toolOutcome(output, failed, obj(obj(state.metadata).metadata)))
          break
        }
        case 'step_finish':
          stream.usage = addTokens(stream.usage, obj(part.tokens))
          break
        case 'error':
          stream.error = errorText(event.error, 'opencode reported an error.')
          break
      }
    }
  },
}
