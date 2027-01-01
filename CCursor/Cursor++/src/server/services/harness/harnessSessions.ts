/**
 * Maps a Cursor conversation to the session id of each external harness, so the next turn resumes it.
 *
 * Losing this file only means the harness starts a fresh session, so IO errors are swallowed.
 */
import type { ExternalHarnessMode } from './harnessBinary'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { harnessRuntimeRoot } from './harnessBinary'

interface StoredSession {
  sessionId: string
  updatedAt: number
}

let fileOverride: string | null = null
let cache: { file: string, sessions: Map<string, StoredSession> } | null = null

export function setHarnessSessionsFileForTests(path: string | null): void {
  fileOverride = path
  cache = null
}

function sessionsFile(): string {
  return fileOverride ?? join(harnessRuntimeRoot(), 'sessions.json')
}

function load(): Map<string, StoredSession> {
  const file = sessionsFile()
  if (cache?.file === file)
    return cache.sessions
  const sessions = new Map<string, StoredSession>()
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { sessions?: Record<string, Partial<StoredSession> | null> } | null
    for (const [key, value] of Object.entries(parsed?.sessions ?? {})) {
      if (typeof value?.sessionId === 'string' && value.sessionId)
        sessions.set(key, { sessionId: value.sessionId, updatedAt: Number(value.updatedAt) || 0 })
    }
  }
  catch { /* missing or malformed */ }
  cache = { file, sessions }
  return sessions
}

function save(sessions: Map<string, StoredSession>): void {
  const file = sessionsFile()
  const temp = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temp, `${JSON.stringify({ version: 1, sessions: Object.fromEntries(sessions) }, null, 2)}\n`, { mode: 0o600 })
    renameSync(temp, file)
  }
  catch {
    try {
      rmSync(temp, { force: true })
    }
    catch { /* nothing left to clean up */ }
  }
}

const keyOf = (mode: ExternalHarnessMode, conversationId: string): string => `${mode}:${conversationId}`

export function getHarnessSession(mode: ExternalHarnessMode, conversationId: string): string | undefined {
  return load().get(keyOf(mode, conversationId))?.sessionId
}

export function setHarnessSession(mode: ExternalHarnessMode, conversationId: string, sessionId: string): void {
  if (!conversationId || !sessionId)
    return
  const sessions = load()
  sessions.set(keyOf(mode, conversationId), { sessionId, updatedAt: Date.now() })
  save(sessions)
}

export function clearHarnessSession(mode: ExternalHarnessMode, conversationId: string): void {
  const sessions = load()
  if (sessions.delete(keyOf(mode, conversationId)))
    save(sessions)
}
