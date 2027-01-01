/**
 * The user's Cursor context as text for an external harness: rules, skills, what is attached to the
 * message, and the earlier conversation when the harness has no session of its own yet.
 *
 * Only what comes from the user is included. Cursor++'s system prompt and tool instructions are not:
 * the harness has its own prompt and tools.
 */
import type { ParsedAgentSkill, ParsedCursorRule, ParsedRunRequest } from '../../handlers/agent/protocol/types'
import type { LLMMessage } from '../../handlers/llm/types'
import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { hydrateHistoryEntries, isPreambleUserMessage, isSummaryBlobMessage, mergePrependUserMessages } from '../../handlers/agent/historyManager'

/**
 * Sizes in UTF-8 bytes. Some harnesses take the text as one process argument, which Linux limits to
 * 128 KiB, so the total stays below that.
 */
export const MAX_INSTRUCTIONS_BYTES = 96 * 1024
const MAX_RULES_BYTES = 40 * 1024
const MAX_SKILLS_BYTES = 20 * 1024
const MAX_WORKSPACE_BYTES = 4 * 1024
const MAX_ATTACHMENTS_BYTES = 40 * 1024
const MIN_HISTORY_BYTES = 12 * 1024
const MAX_ITEM_BYTES = 16 * 1024
const MAX_HISTORY_MESSAGE_BYTES = 6 * 1024
/** Below this a cut-off item is not worth showing. */
const MIN_ITEM_BYTES = 200

const INTRO = `# Cursor++ context
The following rules, skills and context come from the user's Cursor++ workspace. Follow the rules and use skills when relevant.`

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')

function clip(text: string, limit: number, hint = ''): string {
  const size = bytes(text)
  if (size <= limit)
    return text
  const note = `\n[truncated: ${size} bytes in total${hint}]`
  const kept = Buffer.from(text, 'utf8').subarray(0, Math.max(0, limit - bytes(note))).toString('utf8')
  // A character cut in half decodes to U+FFFD.
  return `${kept.replace(/\uFFFD$/, '')}${note}`
}

/** Fenced with more backticks than the content itself uses. */
function fence(content: string): string {
  const longest = Math.max(2, ...[...content.matchAll(/`{3,}/g)].map(match => match[0].length))
  const marks = '`'.repeat(longest + 1)
  return `${marks}\n${content}\n${marks}`
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

function brief(text: string, maxChars: number): string {
  const line = oneLine(text)
  return line.length > maxChars ? `${line.slice(0, maxChars - 1).trimEnd()}…` : line
}

/** As many whole lines as fit, then where to find the files of the others. */
function fitLines(lines: Array<{ text: string, path: string }>, budget: number): string {
  let left = budget - 1024
  const fitting = lines.findIndex(line => (left -= bytes(line.text) + 1) < 0)
  if (fitting < 0)
    return lines.map(line => line.text).join('\n')
  const folders = [...new Set(lines.slice(fitting).map(line => dirname(dirname(line.path))))]
  return [...lines.slice(0, fitting).map(line => line.text), brief(`[${lines.length - fitting} more not listed; they are under: ${folders.join(', ')}]`, 800)].join('\n')
}

interface Item {
  title: string
  content: string
  /** Where the harness can read the whole thing. */
  path?: string
  fenced?: boolean
}

/** Items one after another; what no longer fits is cut or named, never dropped without a word. */
function renderItems(items: Item[], budget: number): string {
  const parts: string[] = []
  const omitted: string[] = []
  let left = budget
  for (const item of items) {
    const onDisk = item.path && existsSync(item.path) ? item.path : undefined
    const heading = `### ${oneLine(item.title)}\n`
    // Room for the fence and for naming the items that did not fit.
    const limit = Math.min(MAX_ITEM_BYTES, left - bytes(heading) - 64)
    if (item.content && limit < Math.min(MIN_ITEM_BYTES, bytes(item.content))) {
      omitted.push(onDisk ?? oneLine(item.title))
      continue
    }
    const body = clip(item.content.trim(), limit, onDisk ? `; read ${onDisk} for the rest` : '')
    const part = body ? `${heading}${item.fenced ? fence(body) : body}` : heading.trimEnd()
    parts.push(part)
    left -= bytes(part) + 2
  }
  if (omitted.length > 0)
    parts.push(clip(`Left out because of their size (read the files if relevant): ${omitted.join(', ')}`, 2048))
  return parts.join('\n\n')
}

const section = (title: string, body: string): string => body ? `## ${title}\n${body}` : ''

// ── Rules ──

function ruleName(rule: ParsedCursorRule): string {
  return rule.fullPath || rule.description || 'Cursor rule'
}

function rulesSection(parsed: ParsedRunRequest): string {
  const full: Item[] = [
    ...parsed.userRules.map((content, index) => ({ title: `User rule ${index + 1}`, content })),
    ...[...parsed.alwaysRules, ...parsed.selectedCursorRules].map(rule => ({ title: ruleName(rule), content: rule.content, path: rule.fullPath })),
    ...(parsed.cloudRule?.trim() ? [{ title: 'AGENTS.md', content: parsed.cloudRule }] : []),
  ]
  const shown = new Set([...parsed.alwaysRules, ...parsed.selectedCursorRules].map(rule => rule.fullPath))
  const listed: Array<{ text: string, path: string }> = []
  for (const rule of parsed.projectRules) {
    if (rule.fullPath && shown.has(rule.fullPath))
      continue
    // Without a file there is nothing the harness could read later.
    if (!rule.fullPath || !existsSync(rule.fullPath)) {
      if (rule.content)
        full.push({ title: [ruleName(rule), rule.globs.length > 0 ? `(applies to ${rule.globs.join(', ')})` : ''].filter(Boolean).join(' '), content: rule.content })
      continue
    }
    const scope = rule.globs.length > 0 ? `applies to ${rule.globs.join(', ')}` : ''
    const notes = [scope, rule.description ?? ''].filter(Boolean).map(text => ` — ${brief(text, 300)}`)
    listed.push({ text: `- ${rule.fullPath}${notes.join('')}`, path: rule.fullPath })
  }
  const list = listed.length > 0
    ? `### Rules to read when they apply\nRead the rule file before working on something it covers.\n${fitLines(listed, MAX_RULES_BYTES / 2)}`
    : ''
  return section('Rules', [renderItems(full, MAX_RULES_BYTES - bytes(list)), list].filter(Boolean).join('\n\n'))
}

// ── Skills ──

function skillName(skill: ParsedAgentSkill): string {
  const segments = skill.fullPath.split(/[\\/]/).filter(Boolean)
  return (/^skill\.md$/i.test(segments.at(-1) ?? '') ? segments.at(-2) : segments.at(-1)) ?? 'skill'
}

function skillsSection(parsed: ParsedRunRequest): string {
  const attached = renderItems(
    parsed.selectedSkills.filter(skill => skill.content.trim()).map(skill => ({ title: `${skillName(skill)} (${skill.fullPath})`, content: skill.content, path: skill.fullPath })),
    MAX_SKILLS_BYTES,
  )
  const skills = parsed.agentSkills.filter(skill => skill.fullPath && !skill.disableModelInvocation && !skill.parseError)
  // Long catalogs lose description text before they lose a skill.
  const catalog = (maxDescription: number): Array<{ text: string, path: string }> => skills.map((skill) => {
    const description = maxDescription > 0 ? brief(skill.description, maxDescription) : ''
    return { text: `- ${skillName(skill)}${description ? `: ${description}` : ''} (${skill.fullPath})`, path: skill.fullPath }
  })
  const fits = (lines: Array<{ text: string }>): boolean => lines.reduce((sum, line) => sum + bytes(line.text) + 1, 0) <= MAX_SKILLS_BYTES - 1024
  const list = fitLines([480, 120].map(catalog).find(fits) ?? catalog(0), MAX_SKILLS_BYTES)
  return [
    section('Skills', list && `Each skill is a file with instructions. When one fits the task, read its file first and follow it.\n${list}`),
    section('Skills attached to this message', attached && `The user wants these followed for this message.\n\n${attached}`),
  ].filter(Boolean).join('\n\n')
}

// ── Workspace ──

function workspaceSection(parsed: ParsedRunRequest): string {
  const { env, ideState } = parsed
  const lines = [
    ...(env.workspacePaths ?? []).map(path => `- Workspace: ${path}`),
    ...(parsed.gitRepos ?? []).map(repo => `- Git repository: ${repo.path}${repo.branchName ? ` (branch ${repo.branchName})` : ''}`),
    ...(ideState?.visibleFiles ?? []).map(file => `- Open in the editor: ${file.path}${file.cursorLine !== undefined ? ` (cursor at line ${file.cursorLine})` : ''}`),
    ...(ideState?.recentlyViewedFiles ?? []).map(file => `- Recently viewed: ${file.path}`),
    ...(env.agentTranscriptsFolder ? [`- Transcripts of the user's earlier chats (JSONL): ${env.agentTranscriptsFolder}`] : []),
    ...parsed.recentAgentsContext.map(agent => `- Recent chat "${oneLine(agent.name)}": ${agent.path}${agent.overview ? ` — ${brief(agent.overview, 300)}` : ''}`),
  ]
  return section('Workspace', clip(lines.join('\n'), MAX_WORKSPACE_BYTES))
}

// ── Attachments ──

function lineRange(range: { startLine: number, endLine: number } | undefined): string {
  // The client counts lines from 0.
  return range ? ` lines ${range.startLine + 1}-${range.endLine + 1}` : ''
}

function attachmentsSection(parsed: ParsedRunRequest, budget: number): string {
  const unresolved = parsed.extraContextEntries.filter(entry => !entry.data && entry.blobId).length
  const items: Item[] = [
    ...parsed.cursorCommands.map(command => ({ title: `Command /${command.name} (follow it for this message)`, content: command.content })),
    ...parsed.codeSelections.map(selection => ({ title: `Selected code: ${selection.path}${lineRange(selection.range)}`, content: selection.content, path: selection.path, fenced: true })),
    ...parsed.terminalSelections.map(selection => ({ title: `Selected terminal output${selection.title ? `: ${selection.title}` : ''}`, content: selection.content, fenced: true })),
    ...Object.entries(parsed.fileContents).map(([path, content]) => ({ title: `Attached file: ${path}`, content, path, fenced: true })),
    ...parsed.projectLayouts.map(layout => ({
      title: `Attached folder: ${typeof layout.path === 'string' ? layout.path : typeof layout.absPath === 'string' ? layout.absPath : ''}`,
      content: JSON.stringify(layout, (_key, value: unknown) => typeof value === 'bigint' ? Number(value) : value),
      fenced: true,
    })),
    ...parsed.externalLinks.map(link => ({ title: `Link: ${link.url}${link.filename ? ` (${link.filename})` : ''}`, content: link.pdfContent ?? '', fenced: true })),
    ...parsed.selectedBrowsers.map(page => ({ title: `Browser page: ${page.url}${page.pageTitle ? ` (${page.pageTitle})` : ''}`, content: '' })),
    ...parsed.documentations.map(doc => ({ title: `Documentation: ${doc.name}`, content: '' })),
    ...parsed.selectedSubagents.map(agent => ({ title: `Requested subagent: ${agent.name}`, content: parsed.customSubagents.find(custom => custom.name === agent.name)?.prompt ?? '' })),
    ...parsed.extraContextEntries.filter(entry => entry.data).map(entry => ({ title: 'Additional context', content: entry.data!, fenced: true })),
    ...(unresolved > 0 ? [{ title: `${unresolved} more attachment(s) could not be loaded`, content: '' }] : []),
  ]
  return section('Attached to this message', renderItems(items, budget))
}

// ── Previous conversation ──

/** What was said in a message, without reminders, tool calls, tool results or thinking. */
function spokenText(message: LLMMessage): string {
  if ((message.role !== 'user' && message.role !== 'assistant') || isPreambleUserMessage(message))
    return ''
  const text = typeof message.content === 'string'
    ? message.content
    : message.content.map(block => block.type === 'text' ? block.text : '').filter(Boolean).join('\n')
  if (message.role === 'assistant')
    return text.trim()
  const queries = [...text.matchAll(/<user_query>([\s\S]*?)<\/user_query>/g)].map(match => match[1].trim())
  return (queries.length > 0 ? queries.join('\n\n') : text.replace(/<(system_reminder|user_info)>[\s\S]*?<\/\1>/g, '')).trim()
}

function historySection(parsed: ParsedRunRequest, budget: number): string {
  const entries = hydrateHistoryEntries(parsed.historyBlobIds)
  const summaries = new Set(entries.filter(entry => isSummaryBlobMessage(entry.raw)).map(entry => entry.message))
  const { messages } = mergePrependUserMessages(entries.map(entry => entry.message), parsed.prependUserMessages)
  const turns = messages.flatMap((message) => {
    const text = spokenText(message)
    if (!text)
      return []
    const isSummary = summaries.has(message)
    const speaker = isSummary ? 'Summary of what came before' : message.role === 'user' ? 'User' : 'Assistant'
    return [{ isSummary, text: `**${speaker}:**\n${clip(text, isSummary ? MAX_ITEM_BYTES : MAX_HISTORY_MESSAGE_BYTES)}` }]
  })
  if (turns.length === 0)
    return ''

  // The latest messages matter most, and a summary stands for everything before it.
  const intro = 'This chat started before you joined it. Continue from here; do not answer these messages again.'
  const kept = new Set<number>()
  let left = budget - bytes(intro) - 128
  for (const index of [...turns.keys()].sort((a, b) => Number(turns[b].isSummary) - Number(turns[a].isSummary) || b - a)) {
    const size = bytes(turns[index].text) + 2
    if (size > left) {
      if (turns[index].isSummary)
        continue
      break
    }
    kept.add(index)
    left -= size
  }
  const skipped = turns.length - kept.size
  return section('Previous conversation', [
    intro,
    ...(skipped > 0 ? [`[${skipped} earlier message(s) left out]`] : []),
    ...turns.filter((_, index) => kept.has(index)).map(turn => turn.text),
  ].join('\n\n'))
}

/** Returns '' when there is nothing to tell. */
export function buildHarnessInstructions(parsed: ParsedRunRequest, options: { hasStoredSession: boolean }): string {
  // A harness with its own session already knows the conversation.
  const hasHistory = !options.hasStoredSession && (parsed.historyBlobIds.length > 0 || parsed.prependUserMessages.length > 0)
  const sections = [rulesSection(parsed), skillsSection(parsed), workspaceSection(parsed)]
  const left = (): number => MAX_INSTRUCTIONS_BYTES - bytes([INTRO, ...sections].join('\n\n')) - 256
  sections.push(attachmentsSection(parsed, Math.min(MAX_ATTACHMENTS_BYTES, left() - (hasHistory ? MIN_HISTORY_BYTES : 0))))
  if (hasHistory)
    sections.push(historySection(parsed, left()))
  const body = sections.filter(Boolean).join('\n\n')
  return body ? clip(`${INTRO}\n\n${body}`, MAX_INSTRUCTIONS_BYTES) : ''
}
