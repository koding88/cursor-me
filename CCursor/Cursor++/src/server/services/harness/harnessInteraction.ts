/**
 * Lets a harness ask the user something while its turn is running.
 *
 * Questions and permission prompts both become Cursor's AskQuestion card. The transport awaits a promise;
 * meanwhile the card updates sit in a queue that `withInteractions` merges into the harness's own events,
 * so the card reaches the client before there is an answer to wait for.
 */
import type { AgentSession } from '../../handlers/agent/session'
import type { ToolResultEnvelope } from '../../handlers/agent/toolResults'
import type { HarnessEvent } from './harnessStream'
import type { HarnessInteraction, HarnessPermissionDecision, HarnessPermissionRequest, HarnessQuestion, HarnessQuestionAnswer, HarnessQuestionRequest } from './transport'
import { randomUUID } from 'node:crypto'
import { isSessionCancelled, waitForMessageMatching } from '../../handlers/agent/session'
import { buildToolArgs } from '../../handlers/agent/toolBuilders'
import { arr, obj, str, truncate } from '../../handlers/agent/toolkit/results/shared'
import { buildAskQuestionResultFromInteractionResponse } from '../../handlers/agent/toolResults'

/** Answers under this id are permission decisions. */
const PERMISSION_QUESTION_ID = 'permission'
const MAX_INPUT_PREVIEW_CHARS = 1500

/**
 * A transport often asks right after emitting text that is still on its way through the event queue.
 * The card waits until events pause for this long, but never longer than the limit.
 */
const SETTLE_MS = 20
const MAX_SETTLE_MS = 250

const DENY = /^(?:deny|denied|reject|disallow|decline|cancel|abort|block|never|stop|no\b|don['’]?t allow|do not allow)/i
const ALLOW = /allow|approve|accept|yes|proceed|once|always|session/i
const REMEMBER = /always|remember|session|permanent|don['’]?t ask|do not ask/i

export type InteractionUpdate
  = | { type: 'ask', callId: string, interactionId: number, args: Record<string, unknown> }
    | { type: 'answered', callId: string, args: Record<string, unknown>, result: ToolResultEnvelope }

interface Answer { selected: string[], text: string }

const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

function questionInput(question: HarnessQuestion): Record<string, unknown> {
  return {
    id: question.id,
    prompt: question.question || question.header,
    // Cursor adds its own "Other" choice with a text field, so custom answers need nothing here.
    options: (question.options ?? []).map((option, index) => ({
      id: `option-${index + 1}`,
      label: option.description ? `${option.label} — ${option.description}` : option.label,
    })),
    allow_multiple: question.multiple === true,
  }
}

function readAnswers(result: ToolResultEnvelope | null): Map<string, Answer> {
  const answers = result?.result.case === 'success' ? arr(result.result.value.answers).map(obj) : []
  return new Map(answers.map(answer => [str(answer.questionId), {
    selected: arr(answer.selectedOptionIds).filter((id): id is string => typeof id === 'string'),
    text: str(answer.freeformText).trim(),
  }]))
}

/** The stored card must not keep what was typed into a secret question. */
function redactSecrets(result: ToolResultEnvelope, secretIds: Set<string>): ToolResultEnvelope {
  if (secretIds.size === 0 || result.result.case !== 'success')
    return result
  const answers = arr(result.result.value.answers).map(obj).map(answer =>
    secretIds.has(str(answer.questionId)) && answer.freeformText ? { ...answer, freeformText: '••••••' } : answer)
  return { result: { case: 'success', value: { ...result.result.value, answers } } }
}

function previewInput(input: Record<string, unknown> | undefined): string {
  if (!input || Object.keys(input).length === 0)
    return ''
  const key = ['command', 'cmd', 'file_path', 'filePath', 'path', 'url'].find(name => typeof input[name] === 'string' && input[name])
  let text: string
  try {
    text = key ? input[key] as string : JSON.stringify(input, null, 2)
  }
  catch {
    return ''
  }
  return truncate(text, MAX_INPUT_PREVIEW_CHARS)
}

export class HarnessInteractionBridge implements HarnessInteraction {
  private readonly updates: InteractionUpdate[] = []
  private notify: (() => void) | null = null
  private nextInteractionId = 1
  private closed = false
  private resolveClosed: () => void = () => {}
  private readonly whenClosed = new Promise<null>((resolve) => {
    this.resolveClosed = () => resolve(null)
  })

  /** Ends when every question asked so far is settled; Cursor is asked one question at a time. */
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly session: AgentSession | null) {}

  askQuestion = async (request: HarnessQuestionRequest): Promise<HarnessQuestionAnswer> => {
    const cancelled: HarnessQuestionAnswer = { requestId: request.requestId, answers: {}, cancelled: true }
    try {
      const { questions } = request
      if (questions.length === 0)
        return cancelled
      const title = request.title || (questions.length === 1 ? questions[0].header : undefined) || 'Question'
      const secretIds = new Set(questions.filter(question => question.secret).map(question => question.id))
      const given = readAnswers(await this.ask(request.toolCallId, { title, questions: questions.map(questionInput) }, secretIds))

      const answers: HarnessQuestionAnswer['answers'] = {}
      for (const question of questions) {
        const answer = given.get(question.id)
        const labels = (answer?.selected ?? []).map(id => question.options?.[Number(id.replace('option-', '')) - 1]?.label ?? id)
        const values = [...labels, ...(answer?.text ? [answer.text] : [])]
        if (values.length > 0)
          answers[question.id] = question.multiple ? values : values.join(', ')
      }
      return Object.keys(answers).length > 0 ? { requestId: request.requestId, answers } : cancelled
    }
    catch {
      return cancelled
    }
  }

  requestPermission = async (request: HarnessPermissionRequest): Promise<HarnessPermissionDecision> => {
    const { requestId } = request
    const deny = (message: string): HarnessPermissionDecision => ({ requestId, decision: 'deny', message })
    try {
      const options = request.options?.length ? [...request.options] : [{ id: 'allow', label: 'Allow' }]
      const isDeny = (option: { id: string, label: string }): boolean => DENY.test(option.id) || DENY.test(option.label)
      if (!options.some(isDeny))
        options.push({ id: 'deny', label: 'Deny' })

      const result = await this.ask(undefined, {
        title: `Allow ${request.toolName || 'this action'}?`,
        questions: [{
          id: PERMISSION_QUESTION_ID,
          prompt: [request.reason, previewInput(request.input)].filter(Boolean).join('\n\n') || `Allow ${request.toolName || 'this action'}?`,
          options: options.map((option, index) => ({ id: `option-${index + 1}`, label: option.label || option.id })),
        }],
      })
      const answer = readAnswers(result).get(PERMISSION_QUESTION_ID)
      const index = Number(answer?.selected[0]?.replace('option-', '')) - 1
      const chosen = options[index]
      if (!chosen)
        return deny(answer?.text || 'The user did not approve this action.')
      // An option that reads like neither is only trusted in first place, where the contract puts "allow".
      if (isDeny(chosen) || (index > 0 && !ALLOW.test(`${chosen.id} ${chosen.label}`)))
        return deny(answer?.text || 'The user denied this action.')
      return { requestId, decision: 'allow', ...(REMEMBER.test(`${chosen.id} ${chosen.label}`) ? { remember: true } : {}) }
    }
    catch {
      return deny('The permission prompt could not be shown.')
    }
  }

  /** Cancel whatever is still waiting for an answer, and every later request. */
  close(): void {
    this.closed = true
    this.resolveClosed()
  }

  peek(): InteractionUpdate | undefined {
    return this.updates[0]
  }

  shift(): InteractionUpdate | undefined {
    return this.updates.shift()
  }

  /** Resolves when the next update is queued. */
  changed(): Promise<void> {
    return new Promise((resolve) => {
      this.notify = resolve
    })
  }

  /** Resolves once no request is pending; call after close(). */
  settled(): Promise<void> {
    return this.queue
  }

  private push(update: InteractionUpdate): void {
    this.updates.push(update)
    this.notify?.()
    this.notify = null
  }

  private ask(toolCallId: string | undefined, input: Record<string, unknown>, secretIds = new Set<string>()): Promise<ToolResultEnvelope | null> {
    const asked = this.queue.then(() => this.showAndWait(toolCallId, input, secretIds))
    this.queue = asked.then(() => {}, () => {})
    return asked
  }

  private async showAndWait(toolCallId: string | undefined, input: Record<string, unknown>, secretIds: Set<string>): Promise<ToolResultEnvelope | null> {
    const { session } = this
    if (!session || session.closed || this.closed || isSessionCancelled(session))
      return null
    // Harness request ids restart every run; a card id must be unique in the whole conversation.
    const callId = toolCallId || `harness-question-${randomUUID()}`
    const args = buildToolArgs('AskQuestion', input, callId)
    const interactionId = this.nextInteractionId++
    this.push({ type: 'ask', callId, interactionId, args })

    // Matched on the id alone: a reply of another kind is no answer either, and must not leave us waiting.
    const isReply = (message: Record<string, unknown>): boolean =>
      !this.closed && 'interactionResponse' in message && Number(obj(message.interactionResponse).id) === interactionId
    const reply = await Promise.race([waitForMessageMatching(session, isReply, null), this.whenClosed])
    const result = reply ? buildAskQuestionResultFromInteractionResponse(obj(reply.interactionResponse)) : null
    this.push({
      type: 'answered',
      callId,
      args,
      result: result ? redactSecrets(result, secretIds) : { result: { case: 'rejected', value: { reason: 'cancelled' } } },
    })
    return result
  }
}

/** The harness's events with the bridge's card updates merged in. Closes the bridge when the events end. */
export async function* withInteractions(
  events: AsyncIterable<HarnessEvent>,
  bridge: HarnessInteractionBridge,
): AsyncGenerator<HarnessEvent | InteractionUpdate, void, void> {
  const iterator = events[Symbol.asyncIterator]()
  let next: Promise<IteratorResult<HarnessEvent>> | undefined
  let waitingSince = 0
  let idle = false
  try {
    while (true) {
      const update = bridge.peek()
      if (update && (update.type === 'answered' || idle || (waitingSince > 0 && Date.now() - waitingSince > MAX_SETTLE_MS))) {
        waitingSince = 0
        idle = false
        yield bridge.shift()!
        continue
      }
      next ??= iterator.next()
      if (update && waitingSince === 0)
        waitingSince = Date.now()
      const result = await Promise.race([next, (update ? delay(SETTLE_MS) : bridge.changed()).then(() => null)])
      if (!result) {
        idle = update !== undefined
        continue
      }
      if (result.done)
        break
      next = undefined
      yield result.value
    }
  }
  catch (error) {
    yield* drain(bridge)
    throw error
  }
  yield* drain(bridge)
}

async function* drain(bridge: HarnessInteractionBridge): AsyncGenerator<InteractionUpdate, void, void> {
  bridge.close()
  await bridge.settled()
  for (let update = bridge.shift(); update; update = bridge.shift())
    yield update
}
