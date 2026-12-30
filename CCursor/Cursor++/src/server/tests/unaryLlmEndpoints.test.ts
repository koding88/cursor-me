import type { Value } from '@bufbuild/protobuf/wkt'
import type { LLMStreamEvent, LLMStreamRequest } from '../handlers/llm/types'
import { create } from '@bufbuild/protobuf'
import { StructSchema, ValueSchema } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError, createClient, createRouterTransport } from '@connectrpc/connect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentService } from '../gen/agent_v1_pb'
import { AiService, ConversationMessage_MessageType } from '../gen/aiserver_v1_pb'
import { ErrorDetailsSchema } from '../gen/aiserver_v1_shared_pb'
import { resolveProviderRuntime } from '../handlers/llm'
import { testAllUtilityCases, testUtilityCase } from '../handlers/llm/unary'
import routes from '../services'

const DEFAULT_MODEL = 'gpt-5.4-medium'
const transport = createRouterTransport(routes)
const ai = createClient(AiService, transport)
const agent = createClient(AgentService, transport)

afterEach(() => {
  vi.restoreAllMocks()
})

function stubModelStream(modelId: string, chunks: string[], requests: LLMStreamRequest[] = []) {
  const runtime = resolveProviderRuntime(modelId)
  const spy = vi.spyOn(runtime.provider, 'stream').mockImplementation((request) => {
    requests.push(request)
    return (async function* (): AsyncGenerator<LLMStreamEvent> {
      for (const text of chunks)
        yield { type: 'text_delta', text }
      yield { type: 'done', stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } }
    })()
  })
  return { spy, requests }
}

function promptText(request: LLMStreamRequest | undefined): string {
  return (request?.messages ?? [])
    .map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content))
    .join('\n')
}

function hookJson(): Value {
  return create(ValueSchema, {
    kind: {
      case: 'structValue',
      value: create(StructSchema, {
        fields: {
          file_path: create(ValueSchema, { kind: { case: 'stringValue', value: 'src/app.ts' } }),
          command: create(ValueSchema, { kind: { case: 'stringValue', value: 'npm test' } }),
        },
      }),
    },
  })
}

describe('unary LLM endpoints through Connect router', () => {
  describe('writeGitCommitMessage', () => {
    it('returns a cleaned message and sends diffs, previous messages and explicit context', async () => {
      const { requests } = stubModelStream(DEFAULT_MODEL, ['```\n', 'feat(unary): route', ' commit message\n```'])
      const res = await ai.writeGitCommitMessage({
        diffs: ['diff --git a/src/app.ts b/src/app.ts\n+const answer = 42'],
        previousCommitMessages: ['feat(api): add endpoint', 'fix(api): handle timeout'],
        explicitContext: {
          context: 'Repository policy: use Conventional Commits',
          repoContext: 'cursor-me repo',
          rules: [{ name: 'commit-style', description: 'style', body: 'feat: ...' }],
        },
      })

      expect(res.commitMessage).toBe('feat(unary): route commit message')
      expect(requests).toHaveLength(1)
      const req = requests[0]
      expect(req.model).toBe(DEFAULT_MODEL)
      expect(req.thinking).toBe(false)
      expect(req.maxTokens).toBeGreaterThanOrEqual(1024)
      expect(req.maxTokens).toBeLessThanOrEqual(8192)
      expect(req.tools ?? []).toHaveLength(0)

      const prompt = promptText(req)
      expect(prompt).toContain('+const answer = 42')
      expect(prompt).toContain('feat(api): add endpoint')
      expect(prompt).toContain('fix(api): handle timeout')
      expect(prompt).toContain('Repository policy: use Conventional Commits')
      expect(prompt).toContain('cursor-me repo')
      expect(prompt).toContain('commit-style')
    })

    it('strips surrounding quotes from model output', async () => {
      stubModelStream(DEFAULT_MODEL, ['"fix: strip quotes"'])
      const res = await ai.writeGitCommitMessage({ diffs: ['+x'], previousCommitMessages: [] })
      expect(res.commitMessage).toBe('fix: strip quotes')
    })

    it('reports the selected model when the model returns empty content', async () => {
      stubModelStream(DEFAULT_MODEL, [])
      const error = await ai.writeGitCommitMessage({ diffs: ['+x'], previousCommitMessages: [] }).catch(e => e)
      expect(error).toBeInstanceOf(ConnectError)
      expect(error.message).toContain('Empty model response')
      expect(error.message).toContain(DEFAULT_MODEL)
      const detail = error.findDetails(ErrorDetailsSchema)[0]
      expect(detail.details?.detail ?? '').toContain(DEFAULT_MODEL)
    })

    it('wraps provider failures in a ConnectError with ErrorDetails', async () => {
      const runtime = resolveProviderRuntime(DEFAULT_MODEL)
      vi.spyOn(runtime.provider, 'stream').mockImplementation(() => (async function* (): AsyncGenerator<LLMStreamEvent> {
        throw new Error('upstream returned 500')
      })())

      const error = await ai.writeGitCommitMessage({ diffs: ['+x'], previousCommitMessages: [] }).catch(e => e)
      expect(error).toBeInstanceOf(ConnectError)
      expect(error.code).toBe(Code.Unavailable)
      expect(error.findDetails(ErrorDetailsSchema)).toHaveLength(1)
      expect(error.message).toContain(DEFAULT_MODEL)
    })
  })

  describe('writeGitBranchName', () => {
    it('returns a lowercase kebab-case branch name and includes diffs and context', async () => {
      const { requests } = stubModelStream(DEFAULT_MODEL, ['```\n', 'Fix Login Timeout!\n```'])
      const res = await ai.writeGitBranchName({
        diffs: 'diff --git a/login.ts b/login.ts\n+retry login',
        context: 'Branch naming style: feat/, fix/ prefixes',
        conversationId: 'conv-branch',
      })

      expect(res.branchName).toBe('fix-login-timeout')
      const req = requests[0]
      expect(req.conversationId).toBe('conv-branch')
      expect(req.thinking).toBe(false)
      const prompt = promptText(req)
      expect(prompt).toContain('diff --git a/login.ts b/login.ts')
      expect(prompt).toContain('Branch naming style: feat/, fix/ prefixes')
    })

    it('keeps an optional type/ prefix and caps the name at 50 characters', async () => {
      stubModelStream(DEFAULT_MODEL, ['`feat/Add Very Long Branch Name That Exceeds Fifty Characters Total`'])
      const res = await ai.writeGitBranchName({ diffs: '+x' })
      expect(res.branchName).toBe('feat/add-very-long-branch-name-that-exceeds-fifty')
      expect(res.branchName.length).toBeLessThanOrEqual(50)
    })
  })

  describe('nameTab', () => {
    it('names the tab from the first human message and returns empty reason/icon', async () => {
      const { requests } = stubModelStream(DEFAULT_MODEL, ['"', 'Fix unary gRPC timeout\n', '"'])
      const res = await ai.nameTab({
        messages: [
          { text: 'ignore me', type: ConversationMessage_MessageType.AI },
          { text: 'How do I fix the unary gRPC timeout?', type: ConversationMessage_MessageType.HUMAN },
        ],
        isProject: false,
        conversationId: 'conv-tab',
        isSideChat: false,
      })

      expect(res.name).toBe('Fix unary gRPC timeout')
      expect(res.reason).toBe('')
      expect(res.icon).toBe('')
      const prompt = promptText(requests[0])
      expect(prompt).toContain('How do I fix the unary gRPC timeout?')
      expect(prompt).not.toContain('ignore me')
    })

    it('falls back to New Chat when the model output is only quotes', async () => {
      stubModelStream(DEFAULT_MODEL, ['""'])
      const res = await ai.nameTab({
        messages: [{ text: 'Hello there', type: ConversationMessage_MessageType.HUMAN }],
        isProject: false,
        conversationId: '',
        isSideChat: false,
      })
      expect(res.name).toBe('New Chat')
    })

    it('falls back to New Chat without calling the model when there is no user text', async () => {
      const { spy } = stubModelStream(DEFAULT_MODEL, ['should not be used'])
      const res = await ai.nameTab({
        messages: [{ text: 'assistant only', type: ConversationMessage_MessageType.AI }],
        isProject: false,
        conversationId: '',
        isSideChat: false,
      })
      expect(res.name).toBe('New Chat')
      expect(spy).not.toHaveBeenCalled()
    })
  })

  describe('evaluatePromptHook', () => {
    it('returns ok true with reason and includes the hook instruction and input JSON in the prompt', async () => {
      const { requests } = stubModelStream(DEFAULT_MODEL, ['```json\n{"ok":true,"reason":"read-only command"}\n```'])
      const res = await ai.evaluatePromptHook({
        prompt: 'Allow only read-only commands',
        hookInputJson: hookJson(),
      })

      expect(res.ok).toBe(true)
      expect(res.reason).toBe('read-only command')
      const prompt = promptText(requests[0])
      expect(prompt).toContain('Allow only read-only commands')
      expect(prompt).toContain('src/app.ts')
      expect(prompt).toContain('npm test')
      expect(requests[0].thinking).toBe(false)
      expect(requests[0].tools ?? []).toHaveLength(0)
    })

    it('returns ok false with the block reason', async () => {
      stubModelStream(DEFAULT_MODEL, ['{"ok":false,"reason":"runs a destructive command"}'])
      const res = await ai.evaluatePromptHook({
        prompt: 'Block destructive commands',
        hookInputJson: hookJson(),
      })

      expect(res.ok).toBe(false)
      expect(res.reason).toBe('runs a destructive command')
    })

    it('uses modelName when it resolves to a configured model and falls back to default otherwise', async () => {
      const gemini = stubModelStream('gemini-3.1-pro-preview', ['{"ok":true,"reason":"gemini"}'])
      const defaultStream = stubModelStream(DEFAULT_MODEL, ['{"ok":true,"reason":"default"}'])

      const res = await ai.evaluatePromptHook({
        prompt: 'Allow',
        hookInputJson: hookJson(),
        modelName: 'gemini-3.1-pro-preview',
      })
      expect(res.reason).toBe('gemini')
      expect(gemini.requests[0].model).toBe('gemini-3.1-pro-preview')
      expect(defaultStream.spy).not.toHaveBeenCalled()

      const fallback = await ai.evaluatePromptHook({
        prompt: 'Allow',
        hookInputJson: hookJson(),
        modelName: 'not-configured-model',
      })
      expect(fallback.reason).toBe('default')
      expect(defaultStream.requests[0].model).toBe(DEFAULT_MODEL)
    })

    it('throws a ConnectError when model output is not parseable JSON', async () => {
      stubModelStream(DEFAULT_MODEL, ['I think this is safe.'])
      const error = await ai.evaluatePromptHook({
        prompt: 'Allow',
        hookInputJson: hookJson(),
      }).catch(e => e)

      expect(error).toBeInstanceOf(ConnectError)
      expect(error.findDetails(ErrorDetailsSchema)).toHaveLength(1)
      const detail = error.findDetails(ErrorDetailsSchema)[0]
      expect(detail.details?.detail ?? '').toContain('JSON')
    })

    it('throws a ConnectError when ok is not a boolean', async () => {
      stubModelStream(DEFAULT_MODEL, ['{"ok":"yes","reason":"string instead of bool"}'])
      const error = await ai.evaluatePromptHook({
        prompt: 'Allow',
        hookInputJson: hookJson(),
      }).catch(e => e)

      expect(error).toBeInstanceOf(ConnectError)
      expect(error.findDetails(ErrorDetailsSchema)).toHaveLength(1)
    })
  })

  describe('utility model scenario tests', () => {
    it('passes commitMessage for a Conventional Commit and fails a malformed subject', async () => {
      stubModelStream(DEFAULT_MODEL, ['feat(auth): validate user before login'])
      const good = await testUtilityCase({ caseId: 'commitMessage' })
      expect(good.ok).toBe(true)
      expect(good.modelId).toBe(DEFAULT_MODEL)
      expect(good.output).toBe('feat(auth): validate user before login')
      expect(good.durationMs).toBeGreaterThanOrEqual(0)

      vi.restoreAllMocks()
      stubModelStream(DEFAULT_MODEL, ['updated the login code'])
      const bad = await testUtilityCase({ caseId: 'commitMessage' })
      expect(bad.ok).toBe(false)
      expect(bad.error).toContain('Conventional Commit')
    })

    it('passes branchName for a lowercase branch name', async () => {
      stubModelStream(DEFAULT_MODEL, ['Fix Login Timeout!'])
      const result = await testUtilityCase({ caseId: 'branchName' })
      expect(result.ok).toBe(true)
      expect(result.output).toBe('fix-login-timeout')
    })

    it('passes tabTitle for a short title and fails an empty fallback title', async () => {
      stubModelStream(DEFAULT_MODEL, ['Payment Webhook Retry'])
      const good = await testUtilityCase({ caseId: 'tabTitle' })
      expect(good.ok).toBe(true)
      expect(good.output).toBe('Payment Webhook Retry')

      vi.restoreAllMocks()
      stubModelStream(DEFAULT_MODEL, ['   '])
      const bad = await testUtilityCase({ caseId: 'tabTitle' })
      expect(bad.ok).toBe(false)
    })

    it('passes promptHook when the model returns strict JSON allowing a read-only prompt', async () => {
      stubModelStream(DEFAULT_MODEL, ['{"ok":true,"reason":"only reads files"}'])
      const result = await testUtilityCase({ caseId: 'promptHook' })
      expect(result.ok).toBe(true)
      expect(result.output).toBe('{"ok":true,"reason":"only reads files"}')

      vi.restoreAllMocks()
      stubModelStream(DEFAULT_MODEL, ['{"ok":false,"reason":"blocked"}'])
      const blocked = await testUtilityCase({ caseId: 'promptHook' })
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toContain('read-only prompt')
    })

    it('passes transcriptOverview for a concise overview', async () => {
      stubModelStream(DEFAULT_MODEL, ['Auth login fixed by adding the Secure cookie flag and a regression test.'])
      const result = await testUtilityCase({ caseId: 'transcriptOverview' })
      expect(result.ok).toBe(true)
      expect(result.output).toContain('Secure cookie')
    })

    it('returns an error result when the provider fails', async () => {
      const runtime = resolveProviderRuntime(DEFAULT_MODEL)
      vi.spyOn(runtime.provider, 'stream').mockImplementation(() => (async function* (): AsyncGenerator<LLMStreamEvent> {
        throw new Error('upstream returned 500')
      })())
      const result = await testUtilityCase({ caseId: 'commitMessage' })
      expect(result.ok).toBe(false)
      expect(result.modelId).toBe(DEFAULT_MODEL)
      expect(result.error).toContain(DEFAULT_MODEL)
    })

    it('runs every scenario in order with testAllUtilityCases', async () => {
      const runtime = resolveProviderRuntime(DEFAULT_MODEL)
      vi.spyOn(runtime.provider, 'stream').mockImplementation((request) => {
        const prompt = promptText(request)
        let output = 'OK'
        if (prompt.includes('git commit messages'))
          output = 'feat(auth): validate user before login'
        else if (prompt.includes('git branch names'))
          output = 'feat/auth-login'
        else if (prompt.includes('short titles for chat tabs'))
          output = 'Payment Webhook Retry'
        else if (prompt.includes('prompt-hook'))
          output = '{"ok":true,"reason":"only reads files"}'
        else if (prompt.includes('coding-assistant transcripts'))
          output = 'Auth login fixed by adding the Secure cookie flag and a regression test.'
        return (async function* (): AsyncGenerator<LLMStreamEvent> {
          yield { type: 'text_delta', text: output }
          yield { type: 'done', stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } }
        })()
      })
      const results = await testAllUtilityCases({ modelId: DEFAULT_MODEL })
      expect(results.map(r => r.caseId)).toEqual(['commitMessage', 'branchName', 'tabTitle', 'promptHook', 'transcriptOverview'])
      expect(results.every(r => r.ok)).toBe(true)
    })
  })

  describe('createTranscriptOverview', () => {
    it('returns a cleaned transcript overview through AgentService and includes the transcript', async () => {
      const { requests } = stubModelStream(DEFAULT_MODEL, ['```\n', '- Discussed migration\n- Open: deploy\n', '```'])
      const res = await agent.createTranscriptOverview({
        formattedConversation: 'User: migrate database\nAssistant: started migration',
      })

      expect(res.overview).toBe('- Discussed migration\n- Open: deploy')
      const req = requests[0]
      expect(req.model).toBe(DEFAULT_MODEL)
      expect(req.thinking).toBe(false)
      const prompt = promptText(req)
      expect(prompt).toContain('User: migrate database')
      expect(prompt).toContain('Assistant: started migration')
    })
  })
})
