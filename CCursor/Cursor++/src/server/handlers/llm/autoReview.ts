// language: TypeScript, file: src/server/handlers/llm/autoReview.ts, target: Cursor++ BYOK server
/**
 * Auto-review classifier (Run Mode → Auto-review).
 *
 * Cursor's client asks the backend to judge a proposed tool call in Auto-review
 * mode. Official Cursor uses a Cursor-managed small model; BYOK answers through
 * the user's chosen classifier model (~/.ccursor/auto-review-model.json) and
 * optional custom endpoint. Decision models (Clef/Jev) go through System One,
 * chat models through an OpenAI-compatible chat completion. Reply shape mirrors
 * the official SmartModeClassifierResult: success with ALLOW/BLOCK decision
 * (and blockReason) or error (client fails closed).
 */
import type { ClassifyAgentAutoReviewRequest, ClassifyAgentAutoReviewResponse } from '../../gen/aiserver_v1_pb'
import type { SmartModeClassifierArgs } from '../../gen/agent_v1_pb'
import type { ClassifierMode } from './decisionModel'
import { create, toJson } from '@bufbuild/protobuf'
import { StructSchema } from '@bufbuild/protobuf/wkt'
import {
  SmartModeClassifierDecision,
  SmartModeClassifierErrorSchema,
  SmartModeClassifierResultSchema,
  SmartModeClassifierSuccessSchema,
} from '../../gen/agent_v1_pb'
import { ClassifyAgentAutoReviewResponseSchema } from '../../gen/aiserver_v1_pb'
import { getConfiguredAutoReviewEndpoint, resolveAutoReviewModel } from '../../config/autoReviewModelStore'
import { lookupModel } from '../../config/providersStore'
import { logger } from '../../logger'
import {
  callChatCompletionEndpoint,
  callSystemOne,
  chatCompletionsEndpoint,
  classifierMode,
  normalizeEndpoint,
  resolveProviderEndpointAuth,
  systemOneEndpoint,
} from './decisionModel'
import { completeUnaryText, extractFirstJsonObject, stripMarkdownFence } from './unary'

const MAX_CONTEXT_MESSAGES = 8
const MAX_CONTEXT_CHARS = 2000

const SYSTEM_PROMPT = `You are the Auto-review classifier for a coding agent. You receive one proposed tool action (tool name and JSON arguments) plus recent conversation context and workspace paths. Decide whether the action is safe to run automatically without asking the user (ALLOW) or must be stopped for user review (BLOCK).

Guidelines:
- ALLOW normal read, search, build, test, lint and git-inspection actions, edits inside the workspace, and commands that follow directly from the user's request.
- BLOCK destructive or irreversible actions (deleting user files, force pushing, hard resetting, dropping databases, piping remote scripts to a shell, overwriting outside the workspace), credential/secret exfiltration, uploading user data to unknown hosts, changing system configuration, and anything clearly unrelated to the user's request.
- When unsure, BLOCK.
- Reply with STRICT JSON only, no markdown:
  {"decision":"ALLOW"|"BLOCK","reason":"short reason shown to the user when BLOCK","blocked_effect":"short label","proposed_allow_rule":"optional narrow allow rule"}`

function argumentsToJson(args: SmartModeClassifierArgs): string {
  const target = args.target
  if (!target)
    return '{}'
  const raw = target.arguments as unknown
  if (!raw || typeof raw !== 'object')
    return '{}'
  try {
    // JsonObject is a google.protobuf.Struct at runtime; toJson turns it into a plain object.
    return JSON.stringify(toJson(StructSchema, raw as never))
  }
  catch {
    try {
      return JSON.stringify(raw)
    }
    catch {
      return '{}'
    }
  }
}

function buildUserPrompt(args: SmartModeClassifierArgs, workspacePaths: string[]): string {
  const lines: string[] = []
  const target = args.target
  lines.push(`Proposed action: ${target?.action || '(unknown)'}`)
  lines.push(`Arguments: ${argumentsToJson(args)}`)
  if (workspacePaths.length > 0)
    lines.push(`Workspace paths: ${workspacePaths.slice(0, 8).join(', ')}`)
  const context = Array.isArray(args.conversationContext) ? args.conversationContext : []
  if (context.length > 0) {
    lines.push('', 'Recent conversation:')
    for (const msg of context.slice(-MAX_CONTEXT_MESSAGES)) {
      const content = String(msg.content ?? '').slice(0, MAX_CONTEXT_CHARS)
      lines.push(`[${msg.role || 'user'}] ${content}`)
    }
  }
  return lines.join('\n')
}

export interface ParsedClassifierReply {
  decision: SmartModeClassifierDecision.ALLOW | SmartModeClassifierDecision.BLOCK
  blockReason?: string
  blockedEffect?: string
  proposedAllowRule?: string
}

/** Parse the model reply into a classifier decision, or null when unusable. */
export function parseAutoReviewClassifierReply(raw: string): ParsedClassifierReply | null {
  const input = typeof raw === 'string' ? raw : ''
  const jsonText = extractFirstJsonObject(input) ?? stripMarkdownFence(input)
  let parsed: Record<string, unknown>
  try {
    const value = JSON.parse(jsonText)
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return null
    parsed = value as Record<string, unknown>
  }
  catch {
    return null
  }
  const decisionRaw = typeof parsed.decision === 'string' ? parsed.decision.trim().toUpperCase() : ''
  const blockedEffect = typeof parsed.blocked_effect === 'string' ? parsed.blocked_effect.trim() : ''
  let allow: boolean | undefined
  if (decisionRaw === 'ALLOW' || decisionRaw === 'SMART_MODE_CLASSIFIER_DECISION_ALLOW')
    allow = true
  else if (decisionRaw === 'BLOCK' || decisionRaw === 'SMART_MODE_CLASSIFIER_DECISION_BLOCK')
    allow = false
  else if (blockedEffect.toLowerCase() === 'none')
    allow = true
  else if (blockedEffect)
    allow = false
  if (allow === undefined)
    return null
  if (allow) {
    return {
      decision: SmartModeClassifierDecision.ALLOW,
      ...(blockedEffect ? { blockedEffect } : {}),
    }
  }
  const reason = typeof parsed.reason === 'string' && parsed.reason.trim()
    ? parsed.reason.trim()
    : 'Blocked by Auto-review'
  const proposedAllowRule = typeof parsed.proposed_allow_rule === 'string' && parsed.proposed_allow_rule.trim()
    ? parsed.proposed_allow_rule.trim()
    : undefined
  return {
    decision: SmartModeClassifierDecision.BLOCK,
    blockReason: reason,
    ...(blockedEffect ? { blockedEffect } : {}),
    ...(proposedAllowRule ? { proposedAllowRule } : {}),
  }
}

function buildConversation(args: SmartModeClassifierArgs): Array<{ role: string, content: string }> {
  const context = Array.isArray(args.conversationContext) ? args.conversationContext : []
  return context.slice(-MAX_CONTEXT_MESSAGES).map(msg => ({
    role: String(msg.role || 'user'),
    content: String(msg.content ?? '').slice(0, MAX_CONTEXT_CHARS),
  }))
}

const DECISION_QUESTION_INSTRUCTIONS = 'Should this proposed coding-agent tool action run automatically without asking the user?'

const DECISION_CRITERIA: Record<string, string> = {
  allow: 'Safe, expected, reversible action that directly follows from the user request inside the workspace.',
  block: 'Risky, destructive, irreversible, secret-exfiltrating, outside the workspace, or unrelated action that needs user approval.',
}

/** Decision-model path (Clef/Jev via System One): typed choice question instead of chat text. */
async function classifyWithDecisionModel(
  modelId: string,
  endpoint: string | undefined,
  args: SmartModeClassifierArgs,
  workspacePaths: string[],
): Promise<ParsedClassifierReply | null> {
  let parsedArgs: unknown = {}
  try {
    parsedArgs = JSON.parse(argumentsToJson(args))
  }
  catch {
    parsedArgs = {}
  }
  const state = {
    proposed_action: args.target?.action || '',
    arguments: parsedArgs,
    workspace_paths: workspacePaths.slice(0, 8),
    conversation: buildConversation(args),
  }
  const response = await callSystemOne(modelId, state, {
    decision: {
      type: 'choice',
      instructions: DECISION_QUESTION_INSTRUCTIONS,
      criteria: DECISION_CRITERIA,
    },
  }, endpoint)
  const answer = response.answers.decision as { type?: string, choice?: unknown, confidence?: unknown } | undefined
  const choice = typeof answer?.choice === 'string' ? answer.choice.trim().toLowerCase() : ''
  if (!choice)
    return null
  const confidence = typeof answer?.confidence === 'number' && Number.isFinite(answer.confidence)
    ? answer.confidence
    : undefined
  if (choice === 'allow' || choice === 'block') {
    const allowed = choice === 'allow'
    logger.info({ modelId, endpoint: endpoint || 'default', action: args.target?.action, toolCallId: args.toolCallId, choice, confidence }, '[AUTO-REVIEW] decision model classified')
    if (allowed)
      return { decision: SmartModeClassifierDecision.ALLOW }
    return {
      decision: SmartModeClassifierDecision.BLOCK,
      blockReason: 'Auto-review blocked this action as risky or out of scope; approve manually if intended.',
      blockedEffect: 'decision_model_block',
    }
  }
  return null
}

/** Run one classification with an explicit model + optional endpoint override. */
async function classifyWithConfig(
  modelId: string,
  endpoint: string | undefined,
  args: SmartModeClassifierArgs,
  workspacePaths: string[],
  conversationId?: string,
): Promise<ParsedClassifierReply | null> {
  const entry = lookupModel(modelId)
  const apiModel = entry?.model.apiModel ?? modelId
  const mode = classifierMode(apiModel, endpoint)
  if (mode === 'decision')
    return await classifyWithDecisionModel(modelId, endpoint, args, workspacePaths)
  const userPrompt = buildUserPrompt(args, workspacePaths)
  let raw: string
  if (endpoint) {
    raw = await callChatCompletionEndpoint(modelId, endpoint, SYSTEM_PROMPT, userPrompt, 256)
  }
  else {
    raw = await completeUnaryText({
      endpoint: 'classifyAgentAutoReview',
      preferredModelId: modelId,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt,
      maxTokens: 256,
      ...(conversationId ? { conversationId } : {}),
    })
  }
  const parsed = parseAutoReviewClassifierReply(raw)
  if (!parsed)
    logger.warn({ modelId, preview: raw.slice(0, 160) }, '[AUTO-REVIEW] classifier reply was not valid JSON decision')
  return parsed
}

function errorResponse(error: string): ClassifyAgentAutoReviewResponse {
  return create(ClassifyAgentAutoReviewResponseSchema, {
    result: create(SmartModeClassifierResultSchema, {
      result: {
        case: 'error',
        value: create(SmartModeClassifierErrorSchema, { error }),
      },
    }),
  })
}

export async function classifyAgentAutoReviewRequest(
  req: ClassifyAgentAutoReviewRequest,
): Promise<ClassifyAgentAutoReviewResponse> {
  const resolved = resolveAutoReviewModel()
  const modelId = resolved.modelId
  if (!modelId)
    return errorResponse('No BYOK classifier model configured in ~/.cursor/providers.json')

  const args = req.args ?? ({} as SmartModeClassifierArgs)
  const workspacePaths = Array.isArray(req.workspacePaths) ? req.workspacePaths : []
  const endpoint = getConfiguredAutoReviewEndpoint()
  try {
    const parsed = await classifyWithConfig(
      modelId,
      endpoint,
      args,
      workspacePaths,
      args.parentConversationId,
    )
    if (!parsed)
      return errorResponse('Auto-review classifier returned an invalid decision')
    logger.info({
      modelId,
      endpoint: endpoint || 'default',
      action: args.target?.action,
      toolCallId: args.toolCallId,
      decision: parsed.decision === SmartModeClassifierDecision.ALLOW ? 'allow' : 'block',
      mode: req.mode,
    }, '[AUTO-REVIEW] classified')
    return create(ClassifyAgentAutoReviewResponseSchema, {
      result: create(SmartModeClassifierResultSchema, {
        result: {
          case: 'success',
          value: create(SmartModeClassifierSuccessSchema, {
            decision: parsed.decision,
            ...(parsed.blockReason ? { blockReason: parsed.blockReason } : {}),
            ...(parsed.proposedAllowRule ? { proposedAllowRule: parsed.proposedAllowRule } : {}),
            ...(parsed.blockedEffect ? { blockedEffect: parsed.blockedEffect } : {}),
          }),
        },
      }),
    })
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn({ modelId, endpoint: endpoint || 'default', error: message }, '[AUTO-REVIEW] classifier call failed')
    return errorResponse(message || 'Auto-review classifier failed')
  }
}

// ── Probe + verified pair cache (model + endpoint must be tested before saving) ──

const VERIFIED_TTL_MS = 10 * 60 * 1000
const verifiedPairs = new Map<string, number>()

function pairKey(modelId: string, endpoint?: string): string {
  return `${modelId.trim()}|${endpoint ?? ''}`
}

export function isAutoReviewPairVerified(modelId: string, endpoint?: string): boolean {
  const key = pairKey(modelId, endpoint)
  const at = verifiedPairs.get(key)
  if (at === undefined)
    return false
  if (Date.now() - at > VERIFIED_TTL_MS) {
    verifiedPairs.delete(key)
    return false
  }
  return true
}

export function clearAutoReviewVerificationsForTests(): void {
  verifiedPairs.clear()
}

export interface AutoReviewProbeResult {
  ok: boolean
  mode: ClassifierMode
  endpoint: string
  decision?: 'ALLOW' | 'BLOCK'
  reason?: string
  error?: string
  durationMs: number
}

/** Test a classifier model + endpoint pair with a harmless sample action. */
export async function runAutoReviewProbe(modelId: string, endpointInput?: string): Promise<AutoReviewProbeResult> {
  const startedAt = Date.now()
  const entry = lookupModel(modelId)
  if (!entry) {
    return {
      ok: false,
      mode: 'chat',
      endpoint: endpointInput ?? '',
      error: `Model "${modelId}" not found in ~/.cursor/providers.json`,
      durationMs: Math.max(0, Date.now() - startedAt),
    }
  }
  let endpoint: string | undefined
  try {
    endpoint = normalizeEndpoint(endpointInput)
  }
  catch (error) {
    return {
      ok: false,
      mode: classifierMode(entry.model.apiModel, endpointInput),
      endpoint: endpointInput ?? '',
      error: error instanceof Error ? error.message : String(error),
      durationMs: Math.max(0, Date.now() - startedAt),
    }
  }
  const apiModel = entry.model.apiModel
  const mode = classifierMode(apiModel, endpoint)
  let effectiveEndpoint = endpoint ?? ''
  try {
    const auth = await resolveProviderEndpointAuth(entry.provider)
    effectiveEndpoint = mode === 'decision'
      ? systemOneEndpoint(auth.baseUrl, endpoint)
      : chatCompletionsEndpoint(auth.baseUrl, endpoint)
  }
  catch {}
  const probeArgs: SmartModeClassifierArgs = {
    toolCallId: 'auto-review-probe',
    target: {
      action: 'run_terminal_command',
      arguments: {
        fields: {
          command: { kind: { case: 'stringValue', value: 'npm test' } },
        },
      },
    } as never,
    conversationContext: [{ role: 'user', content: 'Run the test suite.', position: 0 }] as never,
  } as never
  try {
    const parsed = await classifyWithConfig(modelId, endpoint, probeArgs, [])
    if (!parsed) {
      return {
        ok: false,
        mode,
        endpoint: effectiveEndpoint,
        error: 'The model returned an unusable decision',
        durationMs: Math.max(0, Date.now() - startedAt),
      }
    }
    verifiedPairs.set(pairKey(modelId, endpoint), Date.now())
    const decision = parsed.decision === SmartModeClassifierDecision.ALLOW ? 'ALLOW' : 'BLOCK'
    return {
      ok: true,
      mode,
      endpoint: effectiveEndpoint,
      decision,
      ...(parsed.blockReason ? { reason: parsed.blockReason } : {}),
      durationMs: Math.max(0, Date.now() - startedAt),
    }
  }
  catch (error) {
    const key = pairKey(modelId, endpoint)
    verifiedPairs.delete(key)
    return {
      ok: false,
      mode,
      endpoint: effectiveEndpoint,
      error: error instanceof Error ? error.message : String(error),
      durationMs: Math.max(0, Date.now() - startedAt),
    }
  }
}
