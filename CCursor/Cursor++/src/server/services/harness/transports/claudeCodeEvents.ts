/** Translates Claude Code's SDK messages (the same objects `--output-format stream-json` prints) for a HarnessStream. */
import type { JsonObject } from '../adapters/types'
import type { HarnessStream } from '../harnessStream'
import { contentText, list, num, obj, str, toUsage } from '../adapters/shared'

export const QUESTION_TOOL = 'AskUserQuestion'

const EXIT_CODE = /^Exit code (\d+)\n?/
/** Edit tools stream a whole file as input; their card only needs the path, which usually comes first. */
const EARLY_PATH = /^\s*\{\s*"(file_path|notebook_path)"\s*:\s*("(?:[^"\\]|\\.)*")/
const EDIT_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit'])

interface StreamedTool {
  id: string
  name: string
  json: string
}

function unifiedDiff(patch: unknown): string {
  return list(patch).map((hunk) => {
    const lines = Array.isArray(hunk.lines) ? hunk.lines.filter(line => typeof line === 'string') : []
    return [`@@ -${num(hunk.oldStart)},${num(hunk.oldLines)} +${num(hunk.newStart)},${num(hunk.newLines)} @@`, ...lines].join('\n')
  }).join('\n')
}

/** What an edit tool reports about the file, for the diff of its card. */
function editDetails(details: JsonObject): { before?: string, diff?: string } {
  if (!('originalFile' in details))
    return {}
  const diff = unifiedDiff(details.structuredPatch)
  // null means a new file, except on an update: there the old content was too large to report.
  const unknown = details.originalFile === null && details.type === 'update'
  return { ...(unknown ? {} : { before: str(details.originalFile) }), ...(diff ? { diff } : {}) }
}

export function createClaudeParser(stream: HarnessStream): (message: JsonObject) => void {
  // Each content block is streamed as deltas, then repeated whole in an `assistant` message.
  let textStreamed = false
  let thinkingStreamed = false
  let streamedTool: StreamedTool | undefined
  /** Tools shown before their input was complete. The card shares this object, so it is completed in place. */
  const early = new Map<string, JsonObject>()
  /** Subagents running in the background; their report arrives in a later notification. */
  const background = new Set<string>()

  const startTool = (block: JsonObject): void => {
    const id = str(block.id)
    const name = str(block.name)
    const input = obj(block.input)
    const shown = early.get(id)
    if (shown) {
      Object.assign(shown, input)
      early.delete(id)
    }
    else if (name !== QUESTION_TOOL) {
      stream.startTool(id, name, input)
    }
  }

  const streamEvent = (event: JsonObject): void => {
    const delta = obj(event.delta)
    switch (event.type) {
      case 'message_start':
        // A reply that broke off mid-tool is requested again under new ids.
        for (const id of early.keys())
          stream.finishTool(id, { output: 'The model\'s reply was interrupted.', isError: true })
        early.clear()
        textStreamed = false
        thinkingStreamed = false
        break
      case 'content_block_start': {
        stream.breakText()
        const block = obj(event.content_block)
        streamedTool = block.type === 'tool_use' ? { id: str(block.id), name: str(block.name), json: '' } : undefined
        break
      }
      case 'content_block_stop':
        stream.endThinking()
        streamedTool = undefined
        break
      case 'content_block_delta':
        if (delta.type === 'text_delta') {
          textStreamed = true
          stream.addText(str(delta.text))
        }
        else if (delta.type === 'thinking_delta') {
          thinkingStreamed = true
          stream.addThinking(str(delta.thinking))
        }
        else if (delta.type === 'input_json_delta' && streamedTool && EDIT_TOOLS.has(streamedTool.name)) {
          streamedTool.json += str(delta.partial_json)
          const match = EARLY_PATH.exec(streamedTool.json)
          if (match) {
            const input = { [match[1]]: JSON.parse(match[2]) as string }
            early.set(streamedTool.id, input)
            stream.startTool(streamedTool.id, streamedTool.name, input)
            streamedTool = undefined
          }
        }
        break
    }
  }

  const toolResults = (message: JsonObject): void => {
    const blocks = list(obj(message.message).content).filter(block => block.type === 'tool_result')
    // Describes the only result of the message.
    const details = blocks.length === 1 ? obj(message.tool_use_result) : {}
    for (const block of blocks) {
      const id = str(block.tool_use_id)
      if (details.status === 'async_launched' && details.agentId) {
        background.add(id)
        continue
      }
      // A subagent's report is wrapped in instructions for the model; the details have it as written.
      const report = details.status === 'completed' && details.agentId ? contentText(details.content) : ''
      const text = report || contentText(block.content)
      const isError = block.is_error === true
      const exitCode = isError ? EXIT_CODE.exec(text)?.[1] : undefined
      stream.finishTool(id, {
        output: exitCode ? text.replace(EXIT_CODE, '') : text,
        isError,
        ...(exitCode ? { exitCode: Number(exitCode) } : {}),
        ...editDetails(details),
      })
    }
  }

  return (message) => {
    // A subagent's tools are shown like any other. Its text is not: it would interleave with the
    // answer, and what matters of it is the report that becomes the Agent tool's result.
    if (message.parent_tool_use_id) {
      if (message.type === 'assistant')
        list(obj(message.message).content).filter(block => block.type === 'tool_use').forEach(startTool)
      else if (message.type === 'user')
        toolResults(message)
      return
    }
    switch (message.type) {
      case 'system':
        if (message.subtype === 'init') {
          stream.sessionId = str(message.session_id) || stream.sessionId
        }
        else if (message.subtype === 'task_notification' && background.delete(str(message.tool_use_id))) {
          stream.finishTool(str(message.tool_use_id), { output: str(message.summary), isError: message.status !== 'completed' })
        }
        break
      case 'stream_event':
        streamEvent(obj(message.event))
        break
      case 'assistant': {
        const reply = obj(message.message)
        // API failures are also reported as an assistant message; the `result` carries them too.
        if (reply.model === '<synthetic>')
          break
        for (const block of list(reply.content)) {
          if (block.type === 'text' && !textStreamed) {
            stream.breakText()
            stream.addText(str(block.text))
          }
          else if (block.type === 'thinking' && !thinkingStreamed) {
            stream.addThinking(str(block.thinking))
            stream.endThinking()
          }
          else if (block.type === 'tool_use') {
            startTool(block)
          }
        }
        textStreamed = false
        thinkingStreamed = false
        break
      }
      case 'user':
        toolResults(message)
        break
      // Repeats once per background task that reports back, so the last one decides.
      case 'result': {
        stream.sessionId = str(message.session_id) || stream.sessionId
        const usage = obj(message.usage)
        stream.usage = toUsage(
          num(usage.input_tokens),
          num(usage.output_tokens),
          num(usage.cache_read_input_tokens),
          num(usage.cache_creation_input_tokens),
        )
        if (message.is_error === true || str(message.subtype).startsWith('error')) {
          const errors = Array.isArray(message.errors) ? message.errors.filter(error => typeof error === 'string') : []
          stream.error = errors.join('\n') || str(message.result) || `Claude Code failed (${str(message.subtype, 'error')}).`
        }
        else {
          stream.error = undefined
          stream.completed = true
          stream.addFinalText(str(message.result))
        }
        break
      }
    }
  }
}
