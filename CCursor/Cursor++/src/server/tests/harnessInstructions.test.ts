import type { ParsedAgentSkill, ParsedCursorRule, ParsedRunRequest } from '../handlers/agent/protocol/types'
import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { encodeBlob } from '../handlers/agent/blob'
import { cacheBlob } from '../handlers/agent/blobStore'
import { normalizeAgentSkill, normalizeCursorRule } from '../handlers/agent/contextCatalog'
import { buildMessages } from '../handlers/agent/protocol'
import { emptyParsed } from '../handlers/agent/protocol/shared'
import { buildHarnessInstructions, MAX_INSTRUCTIONS_BYTES } from '../services/harness/harnessInstructions'
import { cacheMessage, useTempAgentDatabase } from './helpers'

let dir: string
let ruleFile: string

useTempAgentDatabase()
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ccursor-instructions-'))
  ruleFile = join(dir, 'tests.mdc')
  writeFileSync(ruleFile, 'on disk')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function build(overrides: Partial<ParsedRunRequest>, hasStoredSession = false): string {
  return buildHarnessInstructions({ ...emptyParsed(), userText: 'current question', ...overrides }, { hasStoredSession })
}
const rule = (fields: Partial<ParsedCursorRule>): ParsedCursorRule => ({ ...normalizeCursorRule({}), ...fields })
function skill(name: string, fields: Partial<ParsedAgentSkill> = {}): ParsedAgentSkill {
  return { ...normalizeAgentSkill({}), fullPath: `/w/.cursor/skills/${name}/SKILL.md`, description: `${name} things`, disableModelInvocation: false, ...fields }
}
const size = (text: string): number => Buffer.byteLength(text)

describe('rules', () => {
  it('is empty when there is nothing to tell', () => {
    expect(build({})).toBe('')
  })

  it('includes rules in full and points to the ones that apply on demand', () => {
    const text = build({
      userRules: ['Answer in Vietnamese'],
      alwaysRules: [rule({ fullPath: '/w/.cursor/rules/style.mdc', content: 'Use tabs' })],
      selectedCursorRules: [rule({ fullPath: '/w/.cursor/rules/picked.mdc', content: 'Picked rule' })],
      projectRules: [
        rule({ fullPath: ruleFile, content: 'body to read later', globs: ['*.test.ts'], description: 'For tests' }),
        rule({ fullPath: '/nowhere/remote.mdc', content: 'Remote rule body', globs: ['*.go'] }),
      ],
      cloudRule: 'From AGENTS',
    })
    for (const part of ['# Cursor++ context', '## Rules', 'Answer in Vietnamese', 'style.mdc', 'Use tabs', 'Picked rule', 'From AGENTS', `${ruleFile} — applies to *.test.ts — For tests`, 'Remote rule body', '*.go'])
      expect(text).toContain(part)
    expect(text).not.toContain('body to read later')
  })

  it('leaves out Cursor++\'s own prompt and tool instructions', () => {
    const parsed = { ...emptyParsed(), userText: 'x', userRules: ['r'], mcpBasePath: '/mcp', mcpInstructions: [{ serverName: 's', instructions: 'call the tool', serverIdentifier: 's' }] }
    const text = buildHarnessInstructions(parsed, { hasStoredSession: false })
    expect(text).not.toMatch(/mcp|GetDynamicTools|CallDynamicTool|Read tool|user_info/i)
    expect(text).not.toContain(String(buildMessages(parsed)[0].content).slice(0, 80))
  })
})

describe('skills', () => {
  it('lists the skills the model may use and inlines attached ones', () => {
    const text = build({
      agentSkills: [skill('pdf'), skill('hidden', { disableModelInvocation: true }), skill('broken', { parseError: 'bad' })],
      selectedSkills: [skill('deploy', { content: 'Step one: build' })],
    })
    expect(text).toContain('- pdf: pdf things (/w/.cursor/skills/pdf/SKILL.md)')
    expect(text).not.toMatch(/hidden|broken/)
    expect(text).toContain('Step one: build')
  })

  it('shortens descriptions before it drops a skill, and says so when it has to', () => {
    const many = (count: number): string => build({ agentSkills: Array.from({ length: count }, (_, index) => skill(`skill-${index}`, { description: 'd'.repeat(2000) })) })
    for (const count of [20, 100, 300])
      expect(many(count).match(/^- skill-/gm)).toHaveLength(count)
    expect(many(5000)).toMatch(/\d+ more not listed; they are under: \/w\/\.cursor\/skills\]/)
  })
})

describe('context of the message', () => {
  it('describes the workspace and what the user attached', () => {
    const text = build({
      env: { workspacePaths: ['/w'] },
      gitRepos: [{ path: '/w', status: '', branchName: 'main' }],
      ideState: { visibleFiles: [{ path: '/w/open.ts', totalLines: 9, cursorLine: 4 }], recentlyViewedFiles: [] },
      cursorCommands: [{ name: 'review', content: 'Review it' }],
      codeSelections: [{ content: 'const a = 1', path: '/w/a.ts', range: { startLine: 0, startCol: 0, endLine: 2, endCol: 0 } }],
      terminalSelections: [{ content: 'npm ERR!' }],
      fileContents: { '/w/b.md': 'has ``` fences' },
      projectLayouts: [{ absPath: '/w/src', numFiles: 3 }],
      externalLinks: [{ url: 'https://example.com', uuid: '1', isPdf: false }],
      extraContextEntries: [{ data: 'extra' }, { blobId: 'gone' }],
    })
    for (const part of ['Workspace: /w', 'branch main', '/w/open.ts (cursor at line 4)', '/review', 'Review it', '/w/a.ts lines 1-3', 'const a = 1', 'npm ERR!', '````\nhas ``` fences\n````', '/w/src', 'https://example.com', 'extra', '1 more attachment(s) could not be loaded'])
      expect(text).toContain(part)
  })
})

describe('previous conversation', () => {
  const history = (): string[] => {
    const blocks = encodeBlob({ role: 'assistant', content: [
      { type: 'reasoning', text: 'secret thought' },
      { type: 'text', text: 'First answer' },
      { type: 'tool-call', toolCallId: 't', toolName: 'Read', args: { path: 'tool-arg' } },
    ] })
    const result = encodeBlob({ role: 'tool', toolCallId: 't', content: 'tool output' })
    for (const blob of [blocks, result])
      cacheBlob(blob.blobId, blob.blobData)
    return [
      cacheMessage('system', 'system prompt'),
      cacheMessage('user', '<user_info>\nOS\n</user_info>'),
      cacheMessage('user', '<system_reminder>plan mode</system_reminder>\n<user_query>\nFirst question\n</user_query>'),
      blocks.blobId,
      result.blobId,
      'missing-blob',
    ]
  }

  it('replays only what was said, and only to a harness without its own session', () => {
    const parsed = { historyBlobIds: history(), prependUserMessages: [{ text: 'Unsent question' }] }
    const text = build(parsed)
    expect(text).toContain('**User:**\nFirst question')
    expect(text).toContain('**Assistant:**\nFirst answer')
    expect(text).toContain('Unsent question')
    expect(text).not.toMatch(/system prompt|user_info|plan mode|secret thought|tool-arg|tool output|current question/)
    expect(build(parsed, true)).toBe('')
  })

  it('keeps the summary and the latest messages when it is too long', () => {
    const summary = encodeBlob({ role: 'user', content: '[Previous conversation summary]: we chose Rust', providerOptions: { cursor: { isSummary: true } } })
    cacheBlob(summary.blobId, summary.blobData)
    const text = build({ historyBlobIds: [summary.blobId, ...Array.from({ length: 60 }, (_, index) => cacheMessage(index % 2 ? 'assistant' : 'user', `message ${index} ${'x'.repeat(4000)}`))] })
    expect(text).toContain('we chose Rust')
    expect(text).toContain('message 59')
    expect(text).not.toContain('message 0 ')
    expect(text).toMatch(/\[\d+ earlier message\(s\) left out\]/)
    expect(size(text)).toBeLessThanOrEqual(MAX_INSTRUCTIONS_BYTES)
  })
})

it('stays within its limit and says what was cut, also for multi-byte text', () => {
  const huge = 'ế'.repeat(60_000)
  const text = build({
    userRules: [`first ${huge}`, `second ${huge}`, `third ${huge}`, `fourth ${huge}`],
    agentSkills: Array.from({ length: 900 }, (_, index) => skill(`s${index}`)),
    selectedSkills: [skill('big', { content: huge })],
    fileContents: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`/w/f${index}`, huge])),
    historyBlobIds: [cacheMessage('user', `old ${huge}`)],
  })
  expect(size(text)).toBeLessThanOrEqual(MAX_INSTRUCTIONS_BYTES)
  expect(text).not.toContain('\uFFFD')
  for (const part of ['first ', 'second ', '[truncated: ', 'Left out because of their size', 'User rule 4', '/w/f8', '**User:**\nold '])
    expect(text).toContain(part)
})
