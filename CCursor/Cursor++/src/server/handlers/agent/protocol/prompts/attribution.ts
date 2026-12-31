import type { ParsedRunRequest } from '../types'
import { lookupModel } from '../../../../config/providersStore'
import { defaultAttributionEmail, getAttributionConfig, resolveCommitTrailer, resolvePrAttribution } from '../../../../config/attributionStore'
import { resolveRequestedModelId } from '../../../models/requestedModelId'

/**
 * Attribution instructions appended to the agent system prompt when the
 * client's Commit Attribution / PR Attribution switches are on.
 */
export function buildAttributionSection(parsed: ParsedRunRequest): string | null {
  const commitEnabled = typeof parsed.env.commitAttributionMessage === 'string' && parsed.env.commitAttributionMessage.trim().length > 0
  const prEnabled = typeof parsed.env.prAttributionMessage === 'string' && parsed.env.prAttributionMessage.trim().length > 0
  if (!commitEnabled && !prEnabled)
    return null
  const requestedId = resolveRequestedModelId(parsed.modelId)
  const entry = lookupModel(parsed.modelId) || lookupModel(requestedId)
  const modelName = entry?.model.displayName || parsed.modelId || 'AI'
  const modelEmail = defaultAttributionEmail(entry?.provider.type, entry?.model.apiModel, entry?.provider.baseUrl)
  const config = getAttributionConfig()
  const parts: string[] = []
  if (commitEnabled) {
    const line = resolveCommitTrailer(config, modelName, modelEmail)
    parts.push(`- Whenever you create a git commit (for example with \`git commit -m "..."\`), end the commit message with a blank line followed by this exact trailer line:
${line}
  Include it in every commit you create, including commits later pushed to GitHub or GitLab. Use the trailer option when helpful (e.g. \`git commit -m "..." --trailer "${line}"\`). Never add it to commits you did not create.`)
  }
  if (prEnabled) {
    const line = resolvePrAttribution(config, modelName)
    parts.push(`- Whenever you create a GitHub pull request or GitLab merge request (for example with \`gh pr create\` or \`glab mr create\`), include this exact line in the description/body:
${line}`)
  }
  return `<attribution>\n${parts.join('\n')}\n</attribution>`
}
