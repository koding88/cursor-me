/**
 * Shows tools a harness ran by itself as Cursor tool cards.
 *
 * Args and results go through the builders of Cursor++'s own tools, so a card looks the same whichever
 * loop ran the tool. Nothing is sent to the client for execution.
 */
import type { ToolResultEnvelope } from '../../handlers/agent/toolResults'
import type { HarnessToolEvent } from './harnessStream'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { buildToolArgs } from '../../handlers/agent/toolBuilders'
import { buildShellToolResult, normalizeToolResult } from '../../handlers/agent/toolResults'
import { computeDiffFromContents } from '../../handlers/agent/toolkit/definitions/ApplyPatch'
import { isUncPath } from '../../handlers/agent/toolkit/pathUtils'
import { num, obj, str } from '../../handlers/agent/toolkit/results/shared'

export interface ToolCard {
  toolType: string
  args: Record<string, unknown>
  result: ToolResultEnvelope
}

type Input = Record<string, unknown>

interface CardKind {
  toolType: string
  /** Cursor++ tool whose arg builder is used. */
  tool: string
  /** Harness input → that tool's input. */
  input: (input: Input) => Input
  success: (input: Input, event: HarnessToolEvent, cwd: string) => Record<string, unknown>
  /** Error value; Cursor's tools do not agree on the field. */
  error?: (input: Input, message: string) => Record<string, unknown>
}

const MAX_EDITED_FILE_BYTES = 1024 * 1024
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm

function first(input: Input, ...names: string[]): string {
  for (const name of names) {
    const value = input[name]
    if (typeof value === 'string' && value)
      return value
    if (Array.isArray(value) && typeof value[0] === 'string')
      return value.filter(item => typeof item === 'string').join(', ')
  }
  return ''
}

// ── Edits ──

function patchText(input: Input): string {
  const text = first(input, 'input', 'patch', 'patchText', 'patch_text')
  return text.includes('*** Begin Patch') ? text : ''
}

function editedPaths(input: Input): string[] {
  const path = first(input, 'file_path', 'path', 'filePath', 'notebook_path')
  if (path)
    return [path]
  if (Array.isArray(input.paths))
    return input.paths.filter((item): item is string => typeof item === 'string')
  return [...patchText(input).matchAll(PATCH_FILE)].map(match => match[1].trim())
}

function readEditedFile(path: string, cwd: string): string | undefined {
  if (!path || isUncPath(path))
    return undefined
  try {
    const file = isAbsolute(path) ? path : join(cwd, path)
    const stat = statSync(file)
    return stat.isFile() && stat.size <= MAX_EDITED_FILE_BYTES ? readFileSync(file, 'utf8') : undefined
  }
  catch {
    return undefined
  }
}

function countDiff(text: string): { diffString: string, linesAdded: number, linesRemoved: number } {
  const start = text.search(/^(?:--- |@@|\*\*\* (?:Add|Update|Delete) File)/m)
  const diffString = start > 0 ? text.slice(start) : text
  const lines = diffString.split('\n')
  return {
    diffString,
    linesAdded: lines.filter(line => line.startsWith('+') && !line.startsWith('+++ ')).length,
    linesRemoved: lines.filter(line => line.startsWith('-') && !line.startsWith('--- ')).length,
  }
}

function editSuccess(input: Input, event: HarnessToolEvent, cwd: string): Record<string, unknown> {
  const paths = editedPaths(input)
  const after = readEditedFile(paths[0] ?? '', cwd)
  const patch = event.diff ?? patchText(input)
  let diff: ReturnType<typeof countDiff> | undefined
  if (event.before !== undefined && after !== undefined)
    diff = computeDiffFromContents(event.before, after)
  else if (patch)
    diff = countDiff(patch)
  else if (!Array.isArray(input.paths))
    diff = computeDiffFromContents(first(input, 'old_string', 'oldString'), first(input, 'new_string', 'newString', 'content', 'contents'))
  return {
    path: paths[0] ?? '',
    afterFullFileContent: after ?? '',
    ...(event.before && after !== undefined ? { beforeFullFileContent: event.before } : {}),
    ...(event.output ? { message: event.output } : {}),
    ...diff,
  }
}

// ── Searches ──

const SEARCH_SUMMARY = /^(?:Found \d+|No (?:files|matches)|\((?:Results|Showing|\d+)|<)/

function outputLines(event: HarnessToolEvent): string[] {
  return (event.output ?? '').split('\n').map(line => line.trimEnd()).filter(line => line && !SEARCH_SUMMARY.test(line))
}

function grepSuccess(input: Input, event: HarnessToolEvent, cwd: string): Record<string, unknown> {
  const matches = new Map<string, Array<{ lineNumber: number, content: string }>>()
  const files: string[] = []
  let current = ''
  const add = (file: string, lineNumber: number, content: string): void => {
    matches.set(file, [...(matches.get(file) ?? []), { lineNumber, content }])
  }
  for (const line of outputLines(event)) {
    const grouped = /^\s*(?:Line )?(\d+): ?(.*)$/.exec(line)
    const inline = /^(.+?):(\d+):(.*)$/.exec(line)
    if (grouped && current) {
      add(current, Number(grouped[1]), grouped[2])
    }
    else if (inline) {
      add(inline[1], Number(inline[2]), inline[3])
    }
    else {
      current = line.replace(/:$/, '').trim()
      files.push(current)
    }
  }
  const total = [...matches.values()].reduce((sum, lines) => sum + lines.length, 0)
  const union = total > 0
    ? { content: { matches: [...matches].map(([file, lines]) => ({ file, matches: lines })), totalLines: total, totalMatchedLines: total } }
    : { files: { files, totalFiles: files.length } }
  return {
    pattern: first(input, 'pattern', 'query'),
    path: str(input.path),
    outputMode: total > 0 ? 'content' : 'files_with_matches',
    workspaceResults: { [cwd]: union },
  }
}

// ── Kinds ──

const SHELL: CardKind = {
  toolType: 'shellToolCall',
  tool: 'Shell',
  input: input => ({
    command: first(input, 'command', 'cmd'),
    working_directory: first(input, 'workdir', 'working_directory', 'workingDirectory', 'cwd'),
    ...(str(input.description) ? { description: input.description } : {}),
    ...(num(input.timeout ?? input.timeoutMs) > 0 ? { timeout: input.timeout ?? input.timeoutMs } : {}),
  }),
  // Built by buildShellToolResult.
  success: () => ({}),
}

const READ: CardKind = {
  toolType: 'readToolCall',
  tool: 'Read',
  input: input => ({ path: first(input, 'file_path', 'path', 'filePath') }),
  success: (input, event) => {
    const content = event.output ?? ''
    return { path: first(input, 'file_path', 'path', 'filePath'), content, totalLines: content ? content.split('\n').length : 0, fileSize: content.length }
  },
  error: (_input, message) => ({ errorMessage: message }),
}

const EDIT: CardKind = {
  toolType: 'editToolCall',
  tool: 'Edit',
  input: input => ({ path: editedPaths(input)[0] ?? '' }),
  success: editSuccess,
  error: (input, message) => ({ path: editedPaths(input)[0] ?? '', error: message }),
}

const GLOB: CardKind = {
  toolType: 'globToolCall',
  tool: 'Glob',
  input: input => ({ pattern: first(input, 'pattern', 'glob_pattern'), path: str(input.path) }),
  success: (input, event) => ({ pattern: first(input, 'pattern', 'glob_pattern'), path: str(input.path), files: outputLines(event) }),
}

const GREP: CardKind = {
  toolType: 'grepToolCall',
  tool: 'Grep',
  input: input => ({ ...input, pattern: first(input, 'pattern', 'query'), ...(str(input.include) ? { glob: input.include } : {}) }),
  success: grepSuccess,
}

const WEB_FETCH: CardKind = {
  toolType: 'webFetchToolCall',
  tool: 'WebFetch',
  input: input => ({ url: str(input.url) }),
  success: (input, event) => ({ url: str(input.url), markdown: event.output ?? '' }),
  error: (input, message) => ({ url: str(input.url), error: message }),
}

const WEB_SEARCH: CardKind = {
  toolType: 'webSearchToolCall',
  tool: 'WebSearch',
  input: input => ({ search_term: first(input, 'query', 'queries', 'search_term') }),
  success: (input, event) => ({
    references: event.output ? [{ title: first(input, 'query', 'queries', 'search_term'), url: '', chunk: event.output }] : [],
  }),
}

const TASK: CardKind = {
  toolType: 'taskToolCall',
  tool: 'Task',
  input: input => ({
    description: first(input, 'description', 'name'),
    prompt: str(input.prompt),
    subagent_type: first(input, 'subagent_type', 'agent') || 'generalPurpose',
  }),
  success: (_input, event) => ({
    conversationSteps: event.output ? [{ assistantMessage: { text: event.output } }] : [],
  }),
}

// ── Todo lists and questions ──

const TODO_STATUS: Record<string, number> = { pending: 1, todo: 1, in_progress: 2, inprogress: 2, active: 2, completed: 3, complete: 3, done: 3, cancelled: 4, canceled: 4, deleted: 4 }

/** The list in any of the shapes harnesses use, or null when it is not one Cursor can show. */
function todoItems(input: Input): Array<Record<string, unknown>> | null {
  const list = [input.todos, input.plan, input.items].find(Array.isArray) as unknown[] | undefined
  const todos = list?.map((value, index) => {
    const item = obj(value)
    return {
      id: str(item.id) || String(index + 1),
      content: first(item, 'content', 'step', 'title', 'text', 'subject'),
      status: TODO_STATUS[str(item.status).toLowerCase().replace(/[\s-]/g, '_')] ?? (item.completed === true ? 3 : 1),
    }
  })
  return todos?.every(todo => todo.content) ? todos : null
}

const TODO: CardKind = {
  toolType: 'updateTodosToolCall',
  tool: 'TodoWrite',
  input: input => ({ todos: todoItems(input) ?? [], merge: input.merge === true }),
  success: (input) => {
    const todos = todoItems(input) ?? []
    return { todos, totalCount: todos.length, wasMerge: input.merge === true }
  },
}

function questionItems(input: Input): Array<Record<string, unknown>> | null {
  const list = Array.isArray(input.questions) ? input.questions : [input]
  const questions = list.map((value: unknown, index) => {
    const item = obj(value)
    return {
      id: str(item.id) || `question-${index + 1}`,
      prompt: first(item, 'question', 'prompt', 'header'),
      options: (Array.isArray(item.options) ? item.options : []).map((option: unknown, at) => ({
        id: str(obj(option).id) || `option-${at + 1}`,
        label: str(option) || first(obj(option), 'label', 'title', 'value'),
      })),
      allow_multiple: item.multiple === true || item.multiSelect === true || item.allow_multiple === true,
    }
  })
  return questions.length > 0 && questions.every(question => question.prompt) ? questions : null
}

/** A question the harness settled by itself; those put to the user go through harnessInteraction. */
const QUESTION: CardKind = {
  toolType: 'askQuestionToolCall',
  tool: 'AskQuestion',
  input: input => ({ title: str(input.title), questions: questionItems(input) ?? [] }),
  success: (input, event) => ({
    // The harness reports one text for all of its questions.
    answers: (questionItems(input) ?? []).slice(0, 1).map(question => ({ questionId: question.id, selectedOptionIds: [], freeformText: event.output ?? '' })),
  }),
  error: (_input, message) => ({ errorMessage: message }),
}

/** Cards that can only be drawn when the input has the expected shape. */
const SHAPED_KINDS: Array<{ names: Set<string>, kind: CardKind, fits: (input: Input) => boolean }> = [
  {
    names: new Set(['todowrite', 'todo_write', 'todo', 'update_plan', 'updateplan', 'update_todos', 'updatetodos']),
    kind: TODO,
    fits: input => todoItems(input) !== null,
  },
  {
    names: new Set(['question', 'askquestion', 'ask_question', 'askuserquestion', 'ask_user_question', 'ask_user', 'askuser', 'request_user_input', 'requestuserinput']),
    kind: QUESTION,
    fits: input => questionItems(input) !== null,
  },
]

/**
 * MCP tools, and the nearest honest card for any tool Cursor has no equivalent of (skills, memory, ...):
 * it shows the harness, the tool's own name and its input.
 */
function mcpKind(name: string, harness: string): CardKind {
  const [, server = harness, tool = name || 'tool'] = /^mcp__(.+?)__(.+)$/.exec(name) ?? []
  return {
    toolType: 'mcpToolCall',
    tool: 'CallDynamicTool',
    input: input => ({ name: tool, toolName: tool, providerIdentifier: server, serverIdentifier: server, args: input }),
    success: (_input, event) => ({ content: [{ text: { text: event.output ?? '' } }], isError: false }),
  }
}

const KINDS: Record<string, CardKind> = {
  bash: SHELL,
  shell: SHELL,
  exec_command: SHELL,
  local_shell: SHELL,
  read: READ,
  read_image: READ,
  view_image: READ,
  edit: EDIT,
  multiedit: EDIT,
  write: EDIT,
  notebookedit: EDIT,
  apply_patch: EDIT,
  applypatch: EDIT,
  patch: EDIT,
  file_change: EDIT,
  glob: GLOB,
  grep: GREP,
  webfetch: WEB_FETCH,
  web_fetch: WEB_FETCH,
  websearch: WEB_SEARCH,
  web_search: WEB_SEARCH,
  task: TASK,
  agent: TASK,
  subagent: TASK,
}

function resolveKind(name: string, input: Input, harness: string): CardKind {
  const key = name.toLowerCase()
  if (Object.hasOwn(KINDS, key))
    return KINDS[key]
  return SHAPED_KINDS.find(({ names, fits }) => names.has(key) && fits(input))?.kind ?? mcpKind(name, harness)
}

/** Harness output is not validated anywhere else; make it what the types promise. */
function sanitize(event: HarnessToolEvent): HarnessToolEvent & { input: Input } {
  const { name, input, output } = event as { name: unknown, input: unknown, output: unknown }
  return {
    ...event,
    name: str(name),
    input: input && typeof input === 'object' && !Array.isArray(input) ? input as Input : {},
    output: output === undefined || output === null || typeof output === 'string' ? output ?? undefined : JSON.stringify(output),
  }
}

export function buildToolCard(reported: HarnessToolEvent, harness: string, cwd: string): ToolCard {
  const event = sanitize(reported)
  const { input } = event
  const kind = resolveKind(event.name, input, harness)
  const toolInput = kind.input(input)
  if (kind === SHELL && !toolInput.working_directory)
    toolInput.working_directory = cwd
  const args = buildToolArgs(kind.tool, toolInput, event.id)

  let raw: ToolResultEnvelope
  if (kind === SHELL) {
    const exitCode = event.exitCode || (event.isError ? 1 : 0)
    raw = buildShellToolResult(toolInput, { stdout: event.output ?? '', stderr: '', exitCode })
  }
  else if (event.isError) {
    const message = event.output || 'Tool failed'
    raw = { result: { case: 'error', value: kind.error?.(input, message) ?? { error: message } } }
  }
  else {
    raw = { result: { case: 'success', value: kind.success(input, event, cwd) } }
  }
  return { toolType: kind.toolType, args, result: normalizeToolResult(kind.toolType, raw, toolInput) }
}
