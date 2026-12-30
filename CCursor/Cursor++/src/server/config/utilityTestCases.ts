/** Scenario cards shown in the Utility Model dialog and exercised by its tests. */
export type UtilityTestCaseId = 'commitMessage' | 'branchName' | 'tabTitle' | 'promptHook' | 'transcriptOverview'

export interface UtilityTestCaseMeta {
  id: UtilityTestCaseId
  title: string
  description: string
}

export const UTILITY_TEST_CASES: readonly UtilityTestCaseMeta[] = [
  {
    id: 'commitMessage',
    title: 'Commit message',
    description: 'Write a Conventional Commit message from a small diff.',
  },
  {
    id: 'branchName',
    title: 'Branch name',
    description: 'Turn a diff into a lowercase kebab-case branch name.',
  },
  {
    id: 'tabTitle',
    title: 'Tab title',
    description: 'Name a chat tab from its first user message.',
  },
  {
    id: 'promptHook',
    title: 'Prompt hook',
    description: 'Return strict JSON with a boolean ok for a hook check.',
  },
  {
    id: 'transcriptOverview',
    title: 'Transcript overview',
    description: 'Summarize a short transcript into a plain-text overview.',
  },
]

export function isUtilityTestCaseId(value: unknown): value is UtilityTestCaseId {
  return typeof value === 'string' && UTILITY_TEST_CASES.some(item => item.id === value)
}
