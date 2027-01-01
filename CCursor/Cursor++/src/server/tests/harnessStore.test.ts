import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readHarnessState, readIdeVersion, updateHarness } from '../services/harness/harnessStore'

/**
 * Harness runtime state + CDN update. Paths, origin and fetch are injectable so the test uses a
 * temp runtime dir and a fake CDN — never the real downloads.cursor.com.
 */

function makeRuntime(root: string, generation: string, engines: string, files: Record<string, string>, mainVersion?: string) {
  const genDir = join(root, 'versions', generation)
  mkdirSync(genDir, { recursive: true })
  const manifestFiles: Record<string, { bytes: number, sha256: string }> = {}
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(genDir, name), content)
    manifestFiles[name] = { bytes: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex') }
  }
  const manifest = { generation, ...(mainVersion ? { mainVersion } : {}), engines: { cursor: engines }, files: manifestFiles }
  writeFileSync(join(genDir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(root, 'current'), generation)
  writeFileSync(join(root, 'channel'), 'stable')
  return manifest
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ccursor-harness-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('readIdeVersion', () => {
  it('finds the enclosing app product.json from the extension helper path without CURSOR_APP_ROOT', () => {
    const appRoot = join(root, 'Fake.app', 'Contents', 'Resources', 'app')
    mkdirSync(appRoot, { recursive: true })
    writeFileSync(join(appRoot, 'product.json'), JSON.stringify({ version: '3.36.19' }))
    const helper = join(root, 'Fake.app', 'Contents', 'Frameworks', 'Helper.app', 'Contents', 'MacOS', 'Helper')
    const previous = process.env.CURSOR_APP_ROOT
    delete process.env.CURSOR_APP_ROOT
    try {
      expect(readIdeVersion(helper)).toBe('3.36.19')
    }
    finally {
      if (previous === undefined)
        delete process.env.CURSOR_APP_ROOT
      else
        process.env.CURSOR_APP_ROOT = previous
    }
  })
})

describe('readHarnessState', () => {
  it('reports installed with version/generation/channel and compatibility vs the IDE version', () => {
    makeRuntime(root, 'gen-aaa', '>=3.23.0-pre.17', { 'agent-harness.cjs': 'x' })
    const state = readHarnessState({ root, ideVersion: '3.36.19' })
    expect(state.installed).toBe(true)
    expect(state.available).toBe(true)
    expect(state.generation).toBe('gen-aaa')
    expect(state.channel).toBe('stable')
    expect(state.ideVersion).toBe('3.36.19')
    expect(state.requiredCursor).toBe('>=3.23.0-pre.17')
    expect(state.compatible).toBe(true)
    expect(state.compatibility).toBe('compatible')
    expect(state.updateSupported).toBe(true)
  })

  it('reports the manifest mainVersion as the displayed harness version', () => {
    makeRuntime(root, 'gen-versioned', '>=3.23.0-pre.17', { 'agent-harness.cjs': 'x' }, '3.37.0-pre.25')
    const state = readHarnessState({ root, ideVersion: '3.36.19' })
    expect(state.version).toBe('3.37.0-pre.25')
    expect(state.generation).toBe('gen-versioned')
  })

  it('reports not installed when the runtime dir is absent', () => {
    const state = readHarnessState({ root: join(root, 'missing'), ideVersion: '3.36.19' })
    expect(state.installed).toBe(false)
    expect(state.generation).toBeNull()
    expect(state.compatibility).toBe('unknown')
  })

  it('reports incompatible when the IDE is below the harness floor', () => {
    makeRuntime(root, 'gen-bbb', '>=3.40.0', { 'agent-harness.cjs': 'x' })
    const state = readHarnessState({ root, ideVersion: '3.36.19' })
    expect(state.compatible).toBe(false)
    expect(state.compatibility).toBe('incompatible')
  })
})

describe('updateHarness', () => {
  it('downloads the latest generation, verifies sha256, writes it, and updates current', async () => {
    makeRuntime(root, 'gen-old', '>=3.23.0', { 'agent-harness.cjs': 'old' }, '3.37.0-pre.25')

    const newGen = 'gen-new'
    const newFiles: Record<string, string> = { 'agent-harness.cjs': 'brand new bytes', 'worker.js': 'w' }
    const manifestFiles: Record<string, { bytes: number, sha256: string }> = {}
    for (const [name, content] of Object.entries(newFiles))
      manifestFiles[name] = { bytes: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex') }
    const newManifest = { generation: newGen, mainVersion: '3.38.0-pre.16', label: 'v2', engines: { cursor: '>=3.23.0' }, files: manifestFiles }

    const fakeFetch = async (url: string): Promise<{ ok: boolean, status: number, text: () => Promise<string>, arrayBuffer: () => Promise<ArrayBuffer> }> => {
      if (url.endsWith('/channels/stable/latest.json'))
        return resp(JSON.stringify({ generation: newGen, label: 'v2', publishedAt: '', sequence: 2 }))
      if (url.endsWith(`/generations/${newGen}/manifest.json`))
        return resp(JSON.stringify(newManifest))
      const fileName = url.split('/').pop()!
      if (newFiles[fileName] !== undefined)
        return resp(newFiles[fileName])
      return { ok: false, status: 404, text: async () => 'not found', arrayBuffer: async () => new ArrayBuffer(0) }
    }
    function resp(body: string) {
      return { ok: true, status: 200, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer }
    }

    const result = await updateHarness({ root, ideVersion: '3.36.19', origin: 'https://cdn.test', fetch: fakeFetch as any })
    expect(result.ok).toBe(true)
    expect(result.updated).toBe(true)
    expect(result.fromVersion).toBe('3.37.0-pre.25')
    expect(result.toVersion).toBe('3.38.0-pre.16')
    expect(result.version).toBe('3.38.0-pre.16')
    expect(result.restartRequired).toBe(true)
    expect(readFileSync(join(root, 'current'), 'utf8').trim()).toBe(newGen)
    expect(readFileSync(join(root, 'versions', newGen, 'agent-harness.cjs'), 'utf8')).toBe('brand new bytes')
    expect(result.state.generation).toBe(newGen)
    expect(result.state.version).toBe('3.38.0-pre.16')
  })

  it('does nothing when already on the latest generation', async () => {
    makeRuntime(root, 'gen-cur', '>=3.23.0', { 'agent-harness.cjs': 'x' })
    const fakeFetch = async (url: string) => {
      if (url.endsWith('/channels/stable/latest.json'))
        return { ok: true, status: 200, text: async () => JSON.stringify({ generation: 'gen-cur' }), arrayBuffer: async () => new ArrayBuffer(0) }
      throw new Error(`unexpected fetch ${url}`)
    }
    const result = await updateHarness({ root, ideVersion: '3.36.19', origin: 'https://cdn.test', fetch: fakeFetch as any })
    expect(result.ok).toBe(true)
    expect(result.updated).toBe(false)
  })

  it('fails without corrupting current when a downloaded file sha256 mismatches', async () => {
    makeRuntime(root, 'gen-old', '>=3.23.0', { 'agent-harness.cjs': 'old' })
    const newGen = 'gen-bad'
    const manifest = { generation: newGen, files: { 'agent-harness.cjs': { bytes: 3, sha256: 'deadbeef' } } }
    const fakeFetch = async (url: string) => {
      if (url.endsWith('/channels/stable/latest.json'))
        return { ok: true, status: 200, text: async () => JSON.stringify({ generation: newGen }), arrayBuffer: async () => new ArrayBuffer(0) }
      if (url.endsWith('/manifest.json'))
        return { ok: true, status: 200, text: async () => JSON.stringify(manifest), arrayBuffer: async () => new ArrayBuffer(0) }
      return { ok: true, status: 200, text: async () => 'xxx', arrayBuffer: async () => new TextEncoder().encode('xxx').buffer }
    }
    const result = await updateHarness({ root, ideVersion: '3.36.19', origin: 'https://cdn.test', fetch: fakeFetch as any })
    expect(result.ok).toBe(false)
    expect(result.updated).toBe(false)
    // current pointer untouched
    expect(readFileSync(join(root, 'current'), 'utf8').trim()).toBe('gen-old')
  })
})
