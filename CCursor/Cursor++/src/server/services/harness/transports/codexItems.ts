/** Codex app-server notifications about one thread → HarnessStream calls. */
import type { HarnessStream, HarnessToolOutcome } from '../harnessStream'
import type { JsonObject } from '../adapters/types'
import { contentText, errorText, list, num, obj, str } from '../adapters/shared'

/** Codex reports `/bin/zsh -lc '<command>'`; show the command the model wrote. */
export function unwrapShellCommand(command: string): string {
  const script = /^\S*\/(?:ba|z|da)?sh -l?c ([\s\S]+)$/.exec(command)?.[1]
  if (!script)
    return command
  if (/^'[\s\S]*'$/.test(script))
    return script.slice(1, -1).replaceAll(`'"'"'`, `'`).replaceAll(`'\\''`, `'`)
  if (/^"[\s\S]*"$/.test(script))
    return script.slice(1, -1).replace(/\\(["\\$`])/g, '$1')
  return script
}

interface CodexTool {
  id: string
  name: string
  input: JsonObject
  outcome: HarnessToolOutcome
}

/** `collabAgentToolCall.tool` → card name. Only spawning one is a sub-agent task of its own. */
const AGENT_TOOLS: Record<string, string> = {
  spawnAgent: 'subagent',
  sendInput: 'send_input',
  resumeAgent: 'resume_agent',
  wait: 'wait_agent',
  closeAgent: 'close_agent',
}

/** Updates come as hunks; for added and deleted files Codex reports the plain content instead. */
function fileDiff(path: string, kind: string, diff: string): string {
  const header = `--- ${kind === 'add' ? '/dev/null' : `a/${path}`}\n+++ ${kind === 'delete' ? '/dev/null' : `b/${path}`}\n`
  if (kind === 'update' || diff.startsWith('@@'))
    return header + diff
  if (!diff)
    return header
  const lines = diff.replace(/\n$/, '').split('\n')
  const range = kind === 'add' ? `-0,0 +1,${lines.length}` : `-1,${lines.length} +0,0`
  return `${header}@@ ${range} @@\n${lines.map(line => `${kind === 'add' ? '+' : '-'}${line}`).join('\n')}\n`
}

export function fileChanges(item: JsonObject): Array<{ path: string, kind: string, diff: string }> {
  return list(item.changes).map((change) => {
    const path = str(change.path)
    const kind = str(obj(change.kind).type) || str(change.kind) || 'update'
    return { path, kind, diff: fileDiff(path, kind, str(change.diff)) }
  })
}

function describeItem(item: JsonObject, id: string, streamedOutput: string): CodexTool[] {
  const { status } = item
  const failed = status === 'failed' || status === 'declined' || status === 'interrupted' || !!item.error
  const one = (name: string, input: JsonObject, output: string, extra: HarnessToolOutcome = {}): CodexTool[] =>
    [{ id, name, input, outcome: { output: item.error ? errorText(item.error, 'Tool failed') : output, isError: failed, ...extra } }]

  switch (item.type) {
    case 'commandExecution': {
      const exitCode = typeof item.exitCode === 'number' ? item.exitCode : undefined
      const output = str(item.aggregatedOutput) || streamedOutput
      return one('exec_command', { command: unwrapShellCommand(str(item.command)), workdir: str(item.cwd) }, status === 'declined' ? output || 'Not approved.' : output, {
        isError: failed || (exitCode ?? 0) !== 0,
        ...(exitCode !== undefined ? { exitCode } : {}),
      })
    }
    case 'fileChange':
      // One card per file: an edit card can only show one.
      return fileChanges(item).map(({ path, kind, diff }, index) => ({
        id: index === 0 ? id : `${id}_${index}`,
        name: 'file_change',
        input: { paths: [path] },
        outcome: { output: status === 'declined' ? 'Not approved.' : failed ? 'The patch could not be applied.' : `${kind} ${path}`, isError: failed, diff },
      }))
    case 'mcpToolCall': {
      const result = obj(item.result)
      return one(`mcp__${str(item.server)}__${str(item.tool)}`, obj(item.arguments), contentText(result.content) || (result.structuredContent ? JSON.stringify(result.structuredContent) : ''))
    }
    case 'webSearch': {
      const action = obj(item.action)
      return one('web_search', { query: str(item.query) || str(action.query) || str(action.url) }, list(item.results).map(result => [str(result.title), str(result.url)].filter(Boolean).join(' ')).filter(Boolean).join('\n'))
    }
    case 'imageView':
      return one('view_image', { path: str(item.path) }, '')
    case 'imageGeneration':
      return one('image_generation', { prompt: str(item.revisedPrompt) }, str(item.savedPath))
    case 'collabAgentToolCall': {
      const prompt = str(item.prompt)
      const agents = Object.values(obj(item.agentsStates)).map(obj)
      return one(
        AGENT_TOOLS[str(item.tool)] ?? str(item.tool),
        { ...(prompt ? { description: prompt.split('\n')[0].slice(0, 80), prompt } : {}), ...(list(item.receiverThreadIds).length > 0 ? { agents: item.receiverThreadIds } : {}) },
        agents.map(agent => str(agent.message) || str(agent.status)).filter(Boolean).join('\n\n'),
      )
    }
    default:
      return []
  }
}

const PLAN_MARKS: Record<string, string> = { completed: '[x]', inProgress: '[~]', pending: '[ ]' }

export class CodexItemMapper {
  /** Streamed so far, per agentMessage / reasoning / commandExecution item. */
  private readonly messages = new Map<string, string>()
  private readonly reasoning = new Map<string, { kind: string, part: number }>()
  private readonly outputs = new Map<string, string>()
  /** Items as first reported: approval requests only refer to them by id. */
  private readonly items = new Map<string, JsonObject>()
  private plans = 0

  constructor(private readonly stream: HarnessStream, private readonly runId: string) {}

  /** Item ids are only unique within a turn, but Cursor needs them unique within a conversation. */
  callId(itemId: string): string {
    return `codex_${this.runId}_${itemId}`
  }

  item(itemId: string): JsonObject {
    return this.items.get(itemId) ?? {}
  }

  onNotification(method: string, params: JsonObject): void {
    const itemId = str(params.itemId)
    switch (method) {
      case 'item/started':
        this.onItem(obj(params.item), false)
        break
      case 'item/completed':
        this.onItem(obj(params.item), true)
        break
      case 'item/agentMessage/delta':
        this.addMessage(itemId, str(params.delta))
        break
      case 'item/reasoning/summaryTextDelta':
        this.addReasoning(itemId, 'summary', num(params.summaryIndex), str(params.delta))
        break
      case 'item/reasoning/textDelta':
        this.addReasoning(itemId, 'content', num(params.contentIndex), str(params.delta))
        break
      case 'item/commandExecution/outputDelta':
        this.outputs.set(itemId, (this.outputs.get(itemId) ?? '') + str(params.delta))
        break
      case 'turn/plan/updated':
        this.onPlan(params)
        break
    }
  }

  /** Close what never completed, e.g. a server the model left running in the background. */
  closeOpenTools(reason: string): void {
    for (const [itemId, output] of this.outputs)
      this.stream.finishTool(this.callId(itemId), { output: `${output.trimEnd()}\n\n${reason}`, isError: true })
    this.stream.closeOpenTools(reason)
  }

  private addMessage(itemId: string, delta: string): void {
    const seen = this.messages.get(itemId)
    if (seen === undefined)
      this.stream.breakText()
    this.messages.set(itemId, (seen ?? '') + delta)
    this.stream.addText(delta)
  }

  /** A model can report both a summary and the raw reasoning; show whichever comes first. */
  private addReasoning(itemId: string, kind: string, part: number, delta: string): void {
    const seen = this.reasoning.get(itemId)
    if (seen && seen.kind !== kind)
      return
    this.reasoning.set(itemId, { kind, part })
    this.stream.addThinking(seen && seen.part !== part ? `\n\n${delta}` : delta)
  }

  private onItem(item: JsonObject, done: boolean): void {
    const id = str(item.id)
    switch (item.type) {
      case 'agentMessage': {
        const text = str(item.text)
        const seen = this.messages.get(id) ?? ''
        if (done && text.startsWith(seen) && text.length > seen.length)
          this.addMessage(id, text.slice(seen.length))
        return
      }
      case 'reasoning':
        if (!done)
          return
        if (!this.reasoning.has(id)) {
          const parts = [item.summary, item.content].map(value => Array.isArray(value) ? value.filter(part => typeof part === 'string').join('\n\n') : '')
          this.stream.addThinking(parts[0] || parts[1])
        }
        this.stream.endThinking()
        return
    }
    this.items.set(id, item)
    for (const tool of describeItem(item, this.callId(id), this.outputs.get(id) ?? '')) {
      this.stream.startTool(tool.id, tool.name, tool.input)
      if (done)
        this.stream.finishTool(tool.id, tool.outcome)
    }
    if (done)
      this.outputs.delete(id)
  }

  /** Codex has no item for update_plan, only this notification. */
  private onPlan(params: JsonObject): void {
    const plan = list(params.plan).map(({ step, status }) => ({ step: str(step), status: str(status) }))
    const explanation = str(params.explanation)
    const id = this.callId(`plan_${++this.plans}`)
    this.stream.startTool(id, 'update_plan', { ...(explanation ? { explanation } : {}), plan })
    this.stream.finishTool(id, { output: plan.map(({ step, status }) => `${PLAN_MARKS[status] ?? '[ ]'} ${step}`).join('\n'), isError: false })
  }
}
