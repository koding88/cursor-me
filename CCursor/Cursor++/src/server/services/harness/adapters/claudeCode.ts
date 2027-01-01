/**
 * Claude Code over the gateway's Anthropic Messages wire. `run` is the real transport (Agent SDK); `launch`
 * is the older one-shot `claude -p --output-format stream-json`, which can neither ask nor be answered.
 */
import type { HarnessAdapter } from './types'
import { join } from 'node:path'
import { runClaudeCode } from '../transports/claudeCode'
import { createClaudeParser } from '../transports/claudeCodeEvents'

export const claudeCodeAdapter: HarnessAdapter = {
  name: 'Claude Code',
  requiresResult: false,

  launch: ({ root, prompt, imagePaths, resumeId, gatewayUrl, token }) => ({
    args: [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      'byok',
      '--permission-mode',
      'bypassPermissions',
      '--setting-sources',
      '',
      ...(resumeId ? ['--resume', resumeId] : []),
      '--',
      imagePaths.length > 0
        ? `${prompt}\n\nAttached images (use the Read tool if you need to view them):\n${imagePaths.join('\n')}`
        : prompt,
    ],
    env: {
      ANTHROPIC_BASE_URL: `${gatewayUrl}/anthropic`,
      ANTHROPIC_AUTH_TOKEN: token,
      ANTHROPIC_API_KEY: token,
      CLAUDE_CONFIG_DIR: join(root, 'claude-config'),
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      // The default of 10 retries even a rejected API key for minutes before reporting it.
      CLAUDE_CODE_MAX_RETRIES: '3',
    },
  }),

  createParser: stream => createClaudeParser(stream),

  run: runClaudeCode,
}
