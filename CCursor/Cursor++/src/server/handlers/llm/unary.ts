// language: TypeScript, file: src/server/handlers/llm/unary.ts, target: Cursor++ BYOK server
/**
 * Unary LLM helper endpoints (Tier A item 2)
 *
 * Writes commit messages, branch names, tab names, prompt-hook evaluations and
 * transcript overviews through the configured BYOK provider. Every call goes
 * through LLMProvider.stream — no provider SDK is touched directly.
 *
 * Prompt-hook evaluation throws a ConnectError with ErrorDetails when the model
 * output is not strict JSON with a boolean `ok`, so the client's failClosed
 * policy blocks the prompt instead of silently allowing it.
 */
import type { Value } from '@bufbuild/protobuf/wkt'
import type { LLMStreamRequest } from './types'
import type { CreateTranscriptOverviewRequest } from '../../gen/agent_v1_pb'
import type {
  EvaluatePromptHookRequest,
  NameTabRequest,
  WriteGitBranchNameRequest,
  WriteGitCommitMessageRequest,
} from '../../gen/aiserver_v1_pb'
import type { ProviderRuntime } from './providerRuntime'
import type { UtilityTestCaseId } from '../../config/utilityTestCases'
import { create, toJson } from '@bufbuild/protobuf'
import { StructSchema, ValueSchema } from '@bufbuild/protobuf/wkt'
import { ConnectError } from '@connectrpc/connect'
import { CustomErrorDetailsSchema, ErrorDetails_Error, ErrorDetailsSchema } from '../../gen/aiserver_v1_shared_pb'
import {
  ConversationMessage_MessageType,
  ConversationMessageSchema,
  EvaluatePromptHookRequestSchema,
  NameTabRequestSchema,
  WriteGitBranchNameRequestSchema,
  WriteGitCommitMessageRequestSchema,
} from '../../gen/aiserver_v1_pb'
import { logger } from '../../logger'
import { resolveUtilityModel } from '../../config/utilityModelStore'
import { UTILITY_TEST_CASES, isUtilityTestCaseId } from '../../config/utilityTestCases'
import { CreateTranscriptOverviewRequestSchema } from '../../gen/agent_v1_pb'
import { makeByokConnectError, makeModelNotFoundError, makeProviderError } from '../errors'
import { ModelNotFoundError, resolveModel } from '../models/mapper'
import { resolveRequestedModelId } from '../models/requestedModelId'
import { resolveProviderRuntime } from './providerRuntime'

export type UnaryEndpoint =
  | 'writeGitCommitMessage'
  | 'writeGitBranchName'
  | 'nameTab'
  | 'evaluatePromptHook'
  | 'createTranscriptOverview'
  | 'testUtilityModel'
  | 'classifyAgentAutoReview'

interface UnaryCompletionOptions {
  endpoint: UnaryEndpoint
  systemPrompt: string
  userPrompt: string
  maxTokens: number
  preferredModelId?: string
  conversationId?: string
}

/** Attach the selected model id to the ConnectError message/title so the UI toast shows it. */
function withModelContext(base: ConnectError, modelId: string): ConnectError {
  if (!modelId || base.message.includes(modelId))
    return base
  const detail = base.findDetails(ErrorDetailsSchema)[0]
  if (!detail?.details)
    return new ConnectError(`${base.message} · model: ${modelId}`, base.code, base.metadata, undefined, base.cause)
  const title = `${detail.details.title} · model: ${modelId}`
  const newDetail = create(ErrorDetailsSchema, {
    ...detail,
    details: create(CustomErrorDetailsSchema, {
      ...detail.details,
      title,
      additionalInfo: { ...detail.details.additionalInfo, modelId },
    }),
  })
  return new ConnectError(title, base.code, base.metadata, [{ desc: ErrorDetailsSchema, value: newDetail }], base.cause)
}

/** Normalize any thrown value into a ConnectError carrying ErrorDetails. */
export function toUnaryConnectError(error: unknown, context?: Record<string, string>): ConnectError {
  if (error instanceof ConnectError)
    return context?.modelId ? withModelContext(error, context.modelId) : error
  if (error instanceof ModelNotFoundError)
    return makeModelNotFoundError(error.modelId)
  const wrapped = makeProviderError(error, context)
  return context?.modelId ? withModelContext(wrapped, context.modelId) : wrapped
}

function emptyModelResponseError(endpoint: UnaryEndpoint, modelId?: string): ConnectError {
  return makeByokConnectError({
    errorCode: ErrorDetails_Error.PROVIDER_ERROR,
    title: modelId ? `Empty model response · model: ${modelId}` : 'Empty model response',
    detail: `The model${modelId ? ` (${modelId})` : ''} returned an empty response for ${endpoint}. Large diffs can make reasoning models spend the whole output budget on reasoning; try increasing utility model output or switching model via POST /ccursor/utility-model.`,
    isRetryable: true,
    additionalInfo: {
      endpoint,
      ...(modelId ? { modelId } : {}),
    },
  })
}

/**
 * Resolve the model for a unary request: use the preferred id when it is a
 * model registered in providers.json, otherwise use the configured utility
 * model (`~/.ccursor/utility-model.json`) or the default utility selection.
 * Throws a clear non-retryable error when nothing is configured.
 */
export function resolveUnaryModelId(preferredModelId?: string, endpoint: UnaryEndpoint = 'writeGitCommitMessage'): string {
  const preferred = preferredModelId?.trim()
  if (preferred) {
    const candidate = resolveRequestedModelId(preferred)
    try {
      resolveModel(candidate)
      return candidate
    }
    catch (error) {
      if (!(error instanceof ModelNotFoundError))
        throw error
      logger.warn({ endpoint, preferredModelId: preferred }, '[UNARY] preferred model not configured, falling back to utility model')
    }
  }
  const resolved = resolveUtilityModel()
  if (!resolved.modelId) {
    throw makeByokConnectError({
      errorCode: ErrorDetails_Error.CUSTOM,
      title: 'No model configured',
      detail: 'No model is configured in `~/.ccursor/providers.json`.\n\nOpen the Cursor++ side panel → Providers, add a model, then try again.',
      isRetryable: false,
      additionalInfo: { endpoint },
    })
  }
  if (resolved.requestedModelId && resolved.fallbackReason) {
    logger.warn({
      endpoint,
      requestedModelId: resolved.requestedModelId,
      fallbackModelId: resolved.modelId,
      reason: resolved.fallbackReason,
    }, '[UNARY] configured utility model unavailable; using fallback')
  }
  return resolved.modelId
}

/** Run a single-turn system+user completion and return the concatenated text. */
export async function completeUnaryText(options: UnaryCompletionOptions): Promise<string> {
  const modelId = resolveUnaryModelId(options.preferredModelId, options.endpoint)
  let route: ProviderRuntime
  try {
    route = resolveProviderRuntime(modelId)
  }
  catch (error) {
    throw toUnaryConnectError(error, { endpoint: options.endpoint, modelId })
  }

  // 1M-window Anthropic models need context-1m when a large diff/transcript exceeds 200K.
  const anthropicBetas = route.summaryAnthropicBetas()
  const request: LLMStreamRequest = {
    model: route.model,
    messages: [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: options.userPrompt },
    ],
    maxTokens: options.maxTokens,
    thinking: false,
    ...(anthropicBetas ? { anthropicBetas } : {}),
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
  }

  logger.info({ endpoint: options.endpoint, modelId, provider: route.providerType, maxTokens: options.maxTokens }, '[UNARY] request starting (utility model)')
  const startedAt = Date.now()
  let raw = ''
  try {
    for await (const event of route.provider.stream(request)) {
      if (event.type === 'text_delta')
        raw += event.text
    }
  }
  catch (error) {
    logger.warn({
      endpoint: options.endpoint,
      modelId,
      error: error instanceof Error ? error.message : String(error),
    }, '[UNARY] request failed')
    throw toUnaryConnectError(error, { endpoint: options.endpoint, modelId })
  }
  const text = raw.trim()
  logger.info({ endpoint: options.endpoint, modelId, outputChars: text.length, durationMs: Date.now() - startedAt }, '[UNARY] request done')
  if (!text)
    throw emptyModelResponseError(options.endpoint, modelId)
  return text
}

export function stripMarkdownFence(text: string): string {
  const trimmed = text.trim()
  const fenced = /^```[^\n]*\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed)
  if (fenced)
    return fenced[1].trim()
  if (trimmed.startsWith('```') && trimmed.endsWith('```')) {
    const firstNewline = trimmed.indexOf('\n')
    if (firstNewline !== -1)
      return trimmed.slice(firstNewline + 1, trimmed.length - 3).trim()
  }
  return trimmed
}

export function stripWrappingQuotes(text: string): string {
  let out = text.trim()
  while (out.length >= 2) {
    const first = out[0]
    const last = out[out.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === '`' && last === '`')) {
      out = out.slice(1, -1).trim()
      continue
    }
    break
  }
  return out
}

export function cleanCommitMessage(raw: string): string {
  const text = stripWrappingQuotes(stripMarkdownFence(raw))
  return text.replace(/\r\n/g, '\n').trim()
}

export function cleanBranchName(raw: string): string {
  let text = stripMarkdownFence(raw)
  const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0) ?? ''
  text = stripWrappingQuotes(firstLine)
  text = text.replace(/^(?:git\s+checkout\s+-b|git\s+branch)\s+/i, '').trim().toLowerCase()
  text = text.replace(/[^a-z0-9/_-]+/g, '-')
  text = text.replace(/_+/g, '-')
  text = text.replace(/-+/g, '-')
  text = text.replace(/\/+/g, '/')
  text = text.replace(/^[-/]+|[-/]+$/g, '')
  if (text.length > 50)
    text = text.slice(0, 50).replace(/[-/]+$/g, '')
  return text
}

export function cleanTabName(raw: string): string {
  let text = stripWrappingQuotes(stripMarkdownFence(raw))
  const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0) ?? ''
  text = stripWrappingQuotes(firstLine)
  text = text.replace(/\s+/g, ' ').replace(/[.。!！?？:：]+$/g, '').trim()
  if (text.length > 40) {
    const sliced = text.slice(0, 40)
    const lastSpace = sliced.lastIndexOf(' ')
    text = (lastSpace >= 16 ? sliced.slice(0, lastSpace) : sliced).trim()
  }
  text = stripWrappingQuotes(text)
  return text || 'New Chat'
}

export function extractFirstJsonObject(text: string): string | null {
  const input = stripMarkdownFence(text)
  for (let start = input.indexOf('{'); start !== -1; start = input.indexOf('{', start + 1)) {
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < input.length; i++) {
      const ch = input[i]
      if (inString) {
        if (escaped)
          escaped = false
        else if (ch === '\\')
          escaped = true
        else if (ch === '"')
          inString = false
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{') {
        depth++
        continue
      }
      if (ch === '}') {
        depth--
        if (depth === 0)
          return input.slice(start, i + 1)
      }
    }
  }
  return null
}

function invalidHookResponseError(problem: string, raw: string): ConnectError {
  const preview = raw.trim().slice(0, 200)
  return makeByokConnectError({
    errorCode: ErrorDetails_Error.CUSTOM,
    title: 'Invalid prompt hook response',
    detail: `The model returned an invalid prompt-hook evaluation (${problem}). Expected strict JSON {"ok":true|false,"reason":"..."}. Received: ${preview || '<empty>'}`,
    isRetryable: true,
    additionalInfo: { endpoint: 'evaluatePromptHook' },
  })
}

export function parsePromptHookResult(raw: string): { ok: boolean, reason?: string } {
  const candidate = extractFirstJsonObject(raw)
  if (!candidate)
    throw invalidHookResponseError('no JSON object found', raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  }
  catch {
    throw invalidHookResponseError('JSON parse failed', raw)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw invalidHookResponseError('expected a JSON object', raw)
  const record = parsed as Record<string, unknown>
  if (typeof record.ok !== 'boolean')
    throw invalidHookResponseError('expected boolean "ok" field', raw)
  const reason = typeof record.reason === 'string' ? record.reason.trim() : ''
  return reason ? { ok: record.ok, reason } : { ok: record.ok }
}

const COMMIT_SYSTEM_PROMPT = `You write git commit messages from a diff and the repository's previous commit messages.
Follow the style of the previous commit messages. If they consistently use Conventional Commits (for example "type(scope): summary"), use the same convention; otherwise write a concise imperative subject line of at most 72 characters, optionally followed by a blank line and a short body.
Only describe changes that are actually present in the provided diffs. Do not invent files, features, issue numbers, or motivation.
Return ONLY the commit message text, with no markdown code fences, no surrounding quotes, and no preamble.`

const BRANCH_SYSTEM_PROMPT = `You write git branch names from a diff and optional repository context.
Return a lowercase kebab-case branch name of at most 50 characters that summarizes the change.
If the context suggests a repository convention with a type prefix (for example feat/, fix/, chore/), you may keep one type/ prefix.
Return ONLY the branch name, with no quotes, backticks, git commands, markdown fences, or explanation.`

const TAB_SYSTEM_PROMPT = `You write short titles for chat tabs in a coding assistant.
Given the user's first message, reply with a short title of 2-5 words and at most 40 characters, in the same language as the user's message.
Keep the title plain and neutral; if it is a project or side chat, adapt only subtly.
Return ONLY the title text, with no quotes, trailing punctuation, markdown, or explanation.`

const HOOK_SYSTEM_PROMPT = `You evaluate a prompt-hook instruction against JSON input for a coding assistant.
Decide whether the prompt should be allowed under the hook instruction.
Reply with ONLY strict JSON in the form {"ok":true|false,"reason":"short explanation"}.
"ok" must be a boolean. Set "ok" to false when the instruction blocks the prompt and explain why in "reason".
Do not wrap the JSON in markdown fences and do not add any other text.`

const OVERVIEW_SYSTEM_PROMPT = `You summarize coding-assistant transcripts.
Write a concise structured plain-text overview of at most 120 words covering what was discussed, what was done, decisions made, and open items.
Use plain text only, with no markdown code fences, no preamble, and no closing chatter.
Return ONLY the overview.`

async function generateGitCommitMessageWithModel(req: WriteGitCommitMessageRequest, preferredModelId?: string): Promise<{ commitMessage: string }> {
  const sections: string[] = []
  const previous = req.previousCommitMessages.filter(m => m.trim().length > 0)
  sections.push(previous.length > 0
    ? `Previous commit messages (most recent first):\n${previous.map(m => `- ${m.trim()}`).join('\n')}`
    : 'Previous commit messages: (none provided)')

  const ctx = req.explicitContext
  if (ctx) {
    const contextLines: string[] = []
    if (ctx.context?.trim())
      contextLines.push(`Context:\n${ctx.context.trim()}`)
    if (ctx.repoContext?.trim())
      contextLines.push(`Repository context:\n${ctx.repoContext.trim()}`)
    if (ctx.modeSpecificContext?.trim())
      contextLines.push(`Mode-specific context:\n${ctx.modeSpecificContext.trim()}`)
    const rules = ctx.rules.filter(r => r.name?.trim() || r.description?.trim() || r.body?.trim())
    if (rules.length > 0) {
      contextLines.push(`Rules:\n${rules.map((r) => {
        const header = `## ${r.name?.trim() || 'rule'}`
        return [header, r.description?.trim(), r.body?.trim()].filter(Boolean).join('\n')
      }).join('\n\n')}`)
    }
    if (contextLines.length > 0)
      sections.push(`Explicit context:\n${contextLines.join('\n\n')}`)
  }

  const diffs = req.diffs.filter(d => d.trim().length > 0)
  sections.push(diffs.length > 0 ? `Diffs:\n${diffs.join('\n\n---\n\n')}` : 'Diffs: (empty)')

  const raw = await completeUnaryText({
    endpoint: 'writeGitCommitMessage',
    systemPrompt: COMMIT_SYSTEM_PROMPT,
    userPrompt: sections.join('\n\n'),
    // Reasoning models (e.g. Ollama minimax) can spend a 512-token budget entirely on
    // reasoning for a large diff and return no content. Leave enough room for both.
    maxTokens: 4096,
    ...(preferredModelId ? { preferredModelId } : {}),
  })
  const commitMessage = cleanCommitMessage(raw)
  if (!commitMessage)
    throw emptyModelResponseError('writeGitCommitMessage')
  return { commitMessage }
}

export function generateGitCommitMessage(req: WriteGitCommitMessageRequest): Promise<{ commitMessage: string }> {
  return generateGitCommitMessageWithModel(req)
}

async function generateGitBranchNameWithModel(req: WriteGitBranchNameRequest, preferredModelId?: string): Promise<{ branchName: string }> {
  const sections: string[] = []
  if (req.context?.trim())
    sections.push(`Context:\n${req.context.trim()}`)
  const diffs = req.diffs.trim()
  sections.push(diffs ? `Diffs:\n${diffs}` : 'Diffs: (empty)')

  const raw = await completeUnaryText({
    endpoint: 'writeGitBranchName',
    systemPrompt: BRANCH_SYSTEM_PROMPT,
    userPrompt: sections.join('\n\n'),
    maxTokens: 1024,
    conversationId: req.conversationId?.trim() || undefined,
    ...(preferredModelId ? { preferredModelId } : {}),
  })
  const branchName = cleanBranchName(raw)
  if (!branchName)
    throw emptyModelResponseError('writeGitBranchName')
  return { branchName }
}

export function generateGitBranchName(req: WriteGitBranchNameRequest): Promise<{ branchName: string }> {
  return generateGitBranchNameWithModel(req)
}

function firstHumanMessage(req: NameTabRequest): string {
  const human = req.messages.find(m => m.type === ConversationMessage_MessageType.HUMAN && m.text.trim().length > 0)
  return human?.text.trim() ?? ''
}

async function generateTabNameWithModel(req: NameTabRequest, preferredModelId?: string): Promise<{ name: string, reason: string, icon: string }> {
  const firstMessage = firstHumanMessage(req)
  if (!firstMessage)
    return { name: 'New Chat', reason: '', icon: '' }

  const raw = await completeUnaryText({
    endpoint: 'nameTab',
    systemPrompt: TAB_SYSTEM_PROMPT,
    userPrompt: `First user message:\n${firstMessage}\n\nFlags: isProject=${req.isProject}, isSideChat=${req.isSideChat}`,
    maxTokens: 512,
    conversationId: req.conversationId?.trim() || undefined,
    ...(preferredModelId ? { preferredModelId } : {}),
  })
  return { name: cleanTabName(raw), reason: '', icon: '' }
}

export function generateTabName(req: NameTabRequest): Promise<{ name: string, reason: string, icon: string }> {
  return generateTabNameWithModel(req)
}

function hookInputToJson(value: Value | undefined): string {
  if (value === undefined)
    return 'null'
  try {
    return JSON.stringify(toJson(ValueSchema, value), null, 2) ?? 'null'
  }
  catch {
    return 'null'
  }
}

async function evaluatePromptHookRequestWithModel(req: EvaluatePromptHookRequest, preferredModelId?: string): Promise<{ ok: boolean, reason?: string }> {
  const raw = await completeUnaryText({
    endpoint: 'evaluatePromptHook',
    systemPrompt: HOOK_SYSTEM_PROMPT,
    userPrompt: `Hook instruction:\n${req.prompt.trim()}\n\nHook input JSON:\n${hookInputToJson(req.hookInputJson)}`,
    maxTokens: 2048,
    preferredModelId: preferredModelId ?? req.modelName,
  })
  return parsePromptHookResult(raw)
}

export function evaluatePromptHookRequest(req: EvaluatePromptHookRequest): Promise<{ ok: boolean, reason?: string }> {
  return evaluatePromptHookRequestWithModel(req)
}

async function generateTranscriptOverviewWithModel(req: CreateTranscriptOverviewRequest, preferredModelId?: string): Promise<{ overview: string }> {
  const transcript = req.formattedConversation.trim()
  if (!transcript)
    return { overview: '' }

  const raw = await completeUnaryText({
    endpoint: 'createTranscriptOverview',
    systemPrompt: OVERVIEW_SYSTEM_PROMPT,
    userPrompt: `Transcript:\n${transcript}`,
    maxTokens: 2048,
    ...(preferredModelId ? { preferredModelId } : {}),
  })
  const overview = stripMarkdownFence(raw)
  if (!overview)
    throw emptyModelResponseError('createTranscriptOverview')
  return { overview }
}

export function generateTranscriptOverview(req: CreateTranscriptOverviewRequest): Promise<{ overview: string }> {
  return generateTranscriptOverviewWithModel(req)
}

export interface UtilityCaseTestResult {
  ok: boolean
  caseId: UtilityTestCaseId
  modelId?: string
  provider?: string
  output?: string
  error?: string
  durationMs: number
}

const SAMPLE_DIFF = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,4 +1,7 @@
 export function login(user) {
-  return false
+  if (!user)
+    throw new Error('missing user')
+  return true
 }
`

function sampleHookInput(): Value {
  return create(ValueSchema, {
    kind: {
      case: 'structValue',
      value: create(StructSchema, {
        fields: {
          prompt: create(ValueSchema, { kind: { case: 'stringValue', value: 'Read package.json and list the npm scripts.' } }),
        },
      }),
    },
  })
}

function previewOutput(value: string, maxLength = 160): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > maxLength ? `${flat.slice(0, maxLength)}…` : flat
}

async function runUtilityScenario(caseId: UtilityTestCaseId, modelId: string): Promise<{ output: string }> {
  switch (caseId) {
    case 'commitMessage': {
      const result = await generateGitCommitMessageWithModel(create(WriteGitCommitMessageRequestSchema, {
        diffs: [SAMPLE_DIFF],
        previousCommitMessages: ['feat(auth): add login form', 'fix(auth): handle expired session'],
      }), modelId)
      if (!/^[a-z]+(?:\([^)]+\))?!?: .+/i.test(result.commitMessage))
        throw new Error(`Expected a Conventional Commit subject, received: ${previewOutput(result.commitMessage)}`)
      return { output: result.commitMessage }
    }
    case 'branchName': {
      const result = await generateGitBranchNameWithModel(create(WriteGitBranchNameRequestSchema, {
        diffs: SAMPLE_DIFF,
        context: 'Branch names use type prefixes such as feat/, fix/, chore/.',
      }), modelId)
      if (!/^[a-z0-9][a-z0-9/_-]{0,49}$/.test(result.branchName))
        throw new Error(`Expected a lowercase kebab-case branch name, received: ${previewOutput(result.branchName)}`)
      return { output: result.branchName }
    }
    case 'tabTitle': {
      const result = await generateTabNameWithModel(create(NameTabRequestSchema, {
        messages: [create(ConversationMessageSchema, {
          type: ConversationMessage_MessageType.HUMAN,
          text: 'Add retry logic to the payment webhook handler',
        })],
        isProject: false,
        isSideChat: false,
      }), modelId)
      if (!result.name.trim() || result.name.length > 40 || result.name === 'New Chat')
        throw new Error(`Expected a short tab title, received: ${previewOutput(result.name)}`)
      return { output: result.name }
    }
    case 'promptHook': {
      const result = await evaluatePromptHookRequestWithModel(create(EvaluatePromptHookRequestSchema, {
        prompt: 'Allow prompts that only ask to read files. Block prompts that delete or modify files.',
        hookInputJson: sampleHookInput(),
      }), modelId)
      const output = JSON.stringify(result)
      if (result.ok !== true)
        throw new Error(`Expected a read-only prompt to be allowed, received: ${previewOutput(output)}`)
      return { output }
    }
    case 'transcriptOverview': {
      const result = await generateTranscriptOverviewWithModel(create(CreateTranscriptOverviewRequestSchema, {
        formattedConversation: 'User: Why does the login endpoint return 401 for valid users?\nAssistant: The session cookie was missing the Secure flag. Fixed in src/auth.ts.\nUser: Thanks, please add a regression test.',
      }), modelId)
      const words = result.overview.trim().split(/\s+/).filter(Boolean).length
      if (!result.overview.trim() || words > 160)
        throw new Error(`Expected a concise transcript overview, received: ${previewOutput(result.overview)}`)
      return { output: result.overview }
    }
  }
}

/** Run one scenario through the selected utility model and validate the result shape. */
export async function testUtilityCase(input: { caseId: UtilityTestCaseId, modelId?: string }): Promise<UtilityCaseTestResult> {
  const startedAt = Date.now()
  let modelId: string | undefined
  try {
    if (!isUtilityTestCaseId(input.caseId))
      throw new Error(`Unknown test case: ${String(input.caseId)}`)
    const preferred = input.modelId?.trim() || undefined
    modelId = resolveUnaryModelId(preferred, 'testUtilityModel')
    const { output } = await runUtilityScenario(input.caseId, modelId)
    let provider: string | undefined
    try {
      provider = resolveProviderRuntime(modelId).providerType
    }
    catch {
      // provider already worked; skip the label if it cannot be resolved again
    }
    return {
      ok: true,
      caseId: input.caseId,
      modelId,
      ...(provider ? { provider } : {}),
      output,
      durationMs: Date.now() - startedAt,
    }
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      caseId: input.caseId,
      ...(modelId ? { modelId } : {}),
      error: message,
      durationMs: Date.now() - startedAt,
    }
  }
}

/** Run the selected scenarios in order (used by the HTTP test endpoint). */
export async function testAllUtilityCases(input: { modelId?: string, caseIds?: UtilityTestCaseId[] } = {}): Promise<UtilityCaseTestResult[]> {
  const ids = input.caseIds && input.caseIds.length > 0
    ? input.caseIds.filter(isUtilityTestCaseId)
    : UTILITY_TEST_CASES.map(item => item.id)
  const results: UtilityCaseTestResult[] = []
  for (const caseId of ids)
    results.push(await testUtilityCase({ caseId, ...(input.modelId ? { modelId: input.modelId } : {}) }))
  return results
}
