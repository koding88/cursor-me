/**
 * Rich transport contract for external agent harnesses.
 *
 * A transport owns the harness process/protocol end to end (spawning, JSON-RPC/NDJSON parsing, stdin
 * replies, cancellation, cleanup) and yields the normalized HarnessEvents the Cursor side renders.
 * It is optional on HarnessAdapter (`run`): legacy adapters that only offer launch/createParser keep
 * working through the old runner path; when `run` exists the runner uses it.
 */
import type { HarnessEvent } from './harnessStream'
import type { LLMUsage } from '../../handlers/llm/types'

export interface HarnessQuestionOption {
  label: string
  description?: string
}

/** One question shown to the user. Multiple questions in one request are answered together. */
export interface HarnessQuestion {
  id: string
  question: string
  header?: string
  options?: HarnessQuestionOption[]
  /** True when more than one option may be selected. */
  multiple?: boolean
  /** True when the user may type an answer that is not one of the options. */
  allowCustom?: boolean
  /** True for secrets/passwords (the UI hides the text). */
  secret?: boolean
}

export interface HarnessQuestionRequest {
  /** Adapter-generated unique id for this request; echoed back in the answer. */
  requestId: string
  questions: HarnessQuestion[]
  title?: string
  /** Set when the harness models the question as a tool call so the UI can show that tool. */
  toolCallId?: string
  toolName?: string
}

export interface HarnessQuestionAnswer {
  requestId: string
  /** Map of question id → selected option label(s) or typed answer. */
  answers: Record<string, string | string[]>
  cancelled?: boolean
}

export interface HarnessPermissionRequest {
  requestId: string
  toolName?: string
  input?: Record<string, unknown>
  reason?: string
  /** Choices offered by the harness, if any. The first should be allow/approve. */
  options?: Array<{ id: string, label: string }>
}

export interface HarnessPermissionDecision {
  requestId: string
  decision: 'allow' | 'deny'
  /** True when the user chose an always-allow option. */
  remember?: boolean
  message?: string
}

/** Calls out to Cursor for user answers or permission decisions. Never throws; returns a safe default. */
export interface HarnessInteraction {
  askQuestion: (request: HarnessQuestionRequest) => Promise<HarnessQuestionAnswer>
  requestPermission: (request: HarnessPermissionRequest) => Promise<HarnessPermissionDecision>
}

export interface HarnessTransportContext {
  runId: string
  /** Persistent per-harness runtime root: <runtimeRoot>/<mode>. Keep sessions/homes/config here. */
  root: string
  /** Isolated HOME for this harness runtime: <root>/home. */
  home: string
  cwd: string
  /** The user's current message (attachments are separate). */
  prompt: string
  /**
   * Cursor++ rules, skills and context that should reach the model (may be empty). The transport
   * decides how to deliver it for its harness (system prompt append, instruction file, prompt prefix).
   */
  instructions: string
  /** Absolute paths of attached images already written to disk (may be empty). */
  imagePaths: string[]
  resumeId: string | undefined
  /** Gateway base without protocol suffix: http://127.0.0.1:<port>/harness-gateway/<token> */
  gatewayUrl: string
  token: string
  isCancelled: () => boolean
  interaction: HarnessInteraction
  /** Persist the harness session/thread id as soon as it is known (so the next turn can resume). */
  setSessionId: (id: string) => void
}

export interface HarnessTransportRun {
  /** Normalized events in order; ends when the harness turn ends or cancellation stops it. */
  events: AsyncIterable<HarnessEvent>
  /** Usage reported by the CLI itself; only a fallback, gateway usage is preferred. */
  usage: () => LLMUsage | undefined
  /** Kill the process/turn and clean every file the run created. Safe to call repeatedly. */
  dispose: () => void
}

export type HarnessTransport = (context: HarnessTransportContext) => HarnessTransportRun | Promise<HarnessTransportRun>
