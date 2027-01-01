/**
 * Codex over the gateway's Responses wire. `run` drives `codex app-server`; launch/createParser are the
 * older `codex exec --json` path, which has no deltas and cannot ask for approval.
 */
import type { HarnessAdapter, JsonObject } from './types'
import { join } from 'node:path'
import { runCodex } from '../transports/codex'
import { unwrapShellCommand } from '../transports/codexItems'
import { contentText, errorText, list, num, obj, str, toUsage } from './shared'

function buildConfig(baseUrl: string): string {
  return [
    'model = "byok"',
    'model_provider = "cursorpp"',
    'approval_policy = "never"',
    'sandbox_mode = "danger-full-access"',
    '',
    '[model_providers.cursorpp]',
    'name = "Cursor++"',
    `base_url = ${JSON.stringify(baseUrl)}`,
    'env_key = "CURSORPP_CODEX_KEY"',
    'wire_api = "responses"',
    '',
  ].join('\n')
}

export { unwrapShellCommand }

interface CodexTool {
  name: string
  input: JsonObject
  output: string
  exitCode?: number
}

function describeTool(item: JsonObject): CodexTool | null {
  switch (item.type) {
    case 'command_execution':
      return {
        name: 'exec_command',
        input: { command: unwrapShellCommand(str(item.command)) },
        output: str(item.aggregated_output),
        ...(typeof item.exit_code === 'number' ? { exitCode: item.exit_code } : {}),
      }
    case 'file_change': {
      const changes = list(item.changes)
      return {
        name: 'file_change',
        input: { paths: changes.map(change => str(change.path)) },
        output: changes.map(change => `${str(change.kind, 'update')} ${str(change.path)}`).join('\n'),
      }
    }
    case 'mcp_tool_call':
      return {
        name: `mcp__${str(item.server)}__${str(item.tool)}`,
        input: obj(item.arguments),
        output: contentText(obj(item.result).content) || (item.result ? JSON.stringify(item.result) : ''),
      }
    case 'web_search':
      return { name: 'web_search', input: { query: str(item.query) }, output: '' }
    default:
      return null
  }
}

export const codexAdapter: HarnessAdapter = {
  name: 'Codex',
  requiresResult: true,
  run: runCodex,

  launch: ({ runId, root, cwd, prompt, imagePaths, resumeId, gatewayUrl, token }) => {
    const codexHome = join(root, 'codex-home')
    // A per-run profile instead of config.toml: two conversations starting together would otherwise
    // overwrite each other's gateway URL. CODEX_HOME itself must stay shared for resume to work.
    const profile = `ccursor-${runId}`
    return {
      args: [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--dangerously-bypass-approvals-and-sandbox',
        '--profile',
        profile,
        '-C',
        cwd,
        ...imagePaths.flatMap(path => ['-i', path]),
        ...(resumeId ? ['resume', resumeId] : []),
        // Also ends the variadic -i, and keeps a prompt like "review" from being read as a subcommand.
        '--',
        prompt,
      ],
      env: { CODEX_HOME: codexHome, CURSORPP_CODEX_KEY: token },
      configFile: { path: join(codexHome, `${profile}.config.toml`), content: buildConfig(`${gatewayUrl}/openai`) },
    }
  },

  createParser: (stream, runId) => {
    const messages = new Map<string, string>()

    const onItem = (item: JsonObject, phase: unknown): void => {
      const id = str(item.id)
      const done = phase === 'item.completed'
      switch (item.type) {
        case 'agent_message': {
          const text = str(item.text)
          const seen = messages.get(id)
          if (seen === undefined)
            stream.breakText()
          if (text.startsWith(seen ?? ''))
            stream.addText(text.slice(seen?.length ?? 0))
          messages.set(id, text)
          return
        }
        case 'reasoning':
          if (done) {
            stream.addThinking(str(item.text))
            stream.endThinking()
          }
          return
        case 'error':
          if (item.severity !== 'warning')
            stream.error = errorText(item, 'Codex reported an error.')
          return
      }
      const tool = describeTool(item)
      if (!tool)
        return
      // Item ids restart at item_0 every turn, but Cursor needs them unique within a conversation.
      const callId = `codex_${runId}_${id}`
      stream.startTool(callId, tool.name, tool.input)
      if (!done)
        return
      const failed = item.status === 'failed' || item.status === 'declined' || !!item.error || (tool.exitCode ?? 0) !== 0
      stream.finishTool(callId, {
        output: item.error ? errorText(item.error, 'Tool failed') : tool.output,
        isError: failed,
        ...(tool.exitCode !== undefined ? { exitCode: tool.exitCode } : {}),
      })
    }

    return (event) => {
      switch (event.type) {
        case 'thread.started':
          stream.sessionId = str(event.thread_id) || stream.sessionId
          break
        case 'item.started':
        case 'item.updated':
        case 'item.completed':
          onItem(obj(event.item), event.type)
          break
        case 'turn.completed': {
          // Errors before this were recovered from ("Reconnecting... 1/5").
          stream.error = undefined
          stream.completed = true
          const usage = obj(event.usage)
          const cached = num(usage.cached_input_tokens)
          stream.usage = toUsage(num(usage.input_tokens) - cached, num(usage.output_tokens), cached, 0)
          break
        }
        case 'turn.failed':
        case 'error':
          stream.error = errorText(event, 'Codex reported an error.')
          break
      }
    }
  },
}
