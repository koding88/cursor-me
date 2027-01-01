/**
 * Collects what a harness reports, in the order it reports it, as events the Cursor side can render.
 * Each adapter parser owns one and only has to translate its CLI's JSON lines into these calls.
 */
import type { LLMUsage } from '../../handlers/llm/types'

export interface HarnessToolEvent {
  id: string
  name: string
  input?: Record<string, unknown>
  output?: string
  isError?: boolean
  phase: 'start' | 'done'
  /** Shell tools, when the harness reports it. */
  exitCode?: number
  /** Edit tools: unified diff hunks. */
  diff?: string
  /** Edit tools: whole file before the edit. */
  before?: string
}

export type HarnessEvent
  = | { type: 'text', text: string }
    | { type: 'thinking', text: string }
    | { type: 'thinking_done' }
    | { type: 'tool', tool: HarnessToolEvent }

export type HarnessToolOutcome = Pick<HarnessToolEvent, 'output' | 'isError' | 'exitCode' | 'diff' | 'before'>

export class HarnessStream {
  sessionId: string | undefined
  /** Why the run failed. Parsers overwrite or clear it as later events supersede earlier ones. */
  error: string | undefined
  /** The harness reported a finished turn. */
  completed = false
  /** Usage as reported by the CLI; the gateway's own count is preferred. */
  usage: LLMUsage | undefined

  private events: HarnessEvent[] = []
  private thinkingOpen = false
  /** All answer text so far, and the part since the last break. */
  private text = ''
  private block = ''
  private readonly tools = new Map<string, { name: string, input: Record<string, unknown>, done: boolean }>()

  drain(): HarnessEvent[] {
    const { events } = this
    this.events = []
    return events
  }

  get hasOutput(): boolean {
    return this.text !== '' || this.tools.size > 0
  }

  /** The next text starts a new paragraph. Call between separate answer segments. */
  breakText(): void {
    this.block = ''
  }

  addText(delta: string): void {
    if (!delta)
      return
    this.endThinking()
    const separator = this.block === '' && this.text !== '' && !this.text.endsWith('\n') ? '\n\n' : ''
    this.text += separator + delta
    this.block += delta
    this.events.push({ type: 'text', text: separator + delta })
  }

  /** The harness's own statement of its final answer: add only what has not been streamed yet. */
  addFinalText(final: string): void {
    if (this.text === '')
      this.addText(final)
    else if (this.block !== '' && final.startsWith(this.block))
      this.addText(final.slice(this.block.length))
    else if (final.startsWith(this.text))
      this.addText(final.slice(this.text.length))
  }

  addThinking(delta: string): void {
    if (!delta)
      return
    this.breakText()
    this.thinkingOpen = true
    this.events.push({ type: 'thinking', text: delta })
  }

  endThinking(): void {
    if (!this.thinkingOpen)
      return
    this.thinkingOpen = false
    this.events.push({ type: 'thinking_done' })
  }

  startTool(id: string, name: string, input: Record<string, unknown>): void {
    if (!id || this.tools.has(id))
      return
    this.endThinking()
    this.breakText()
    this.tools.set(id, { name, input, done: false })
    this.events.push({ type: 'tool', tool: { id, name, input, phase: 'start' } })
  }

  finishTool(id: string, outcome: HarnessToolOutcome): void {
    const tool = this.tools.get(id)
    if (!tool || tool.done)
      return
    tool.done = true
    this.events.push({ type: 'tool', tool: { id, name: tool.name, input: tool.input, phase: 'done', ...outcome } })
  }

  /** No tool card may be left spinning once the run is over. */
  closeOpenTools(reason: string): void {
    for (const [id, tool] of this.tools) {
      if (!tool.done)
        this.finishTool(id, { output: reason, isError: true })
    }
  }
}
