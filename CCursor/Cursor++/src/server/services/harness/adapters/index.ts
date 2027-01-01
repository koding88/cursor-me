import type { ExternalHarnessMode } from '../harnessBinary'
import type { HarnessAdapter } from './types'
import { claudeCodeAdapter } from './claudeCode'
import { codexAdapter } from './codex'
import { deepseekAdapter } from './deepseek'
import { opencodeAdapter } from './opencode'
import { zcodeAdapter } from './zcode'

export const HARNESS_ADAPTERS: Record<ExternalHarnessMode, HarnessAdapter> = {
  'claude-code': claudeCodeAdapter,
  'opencode': opencodeAdapter,
  'codex': codexAdapter,
  'deepseek': deepseekAdapter,
  'zcode': zcodeAdapter,
}
