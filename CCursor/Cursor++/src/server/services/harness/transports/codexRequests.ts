/** Requests Codex sends to its client (approvals, questions) ↔ Cursor interactions. */
import type { HarnessInteraction, HarnessPermissionRequest, HarnessQuestion } from '../transport'
import type { JsonObject } from '../adapters/types'
import type { CodexItemMapper } from './codexItems'
import { list, obj, str } from '../adapters/shared'
import { fileChanges, unwrapShellCommand } from './codexItems'

type PermissionOption = NonNullable<HarnessPermissionRequest['options']>[number]

interface Deps {
  interaction: HarnessInteraction
  items: CodexItemMapper
  runId: string
}

const ALLOW: PermissionOption = { id: 'accept', label: 'Allow once' }
const DENY: PermissionOption = { id: 'decline', label: 'Deny' }
const MAX_LABEL_CHARS = 80

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === 'string' && item !== '')
}

/** The "always allow" decision Codex offers for a command, if any, in the order it is most useful. */
function alwaysAllow(params: JsonObject): { option: PermissionOption, decision: unknown } | undefined {
  const offered: unknown[] = Array.isArray(params.availableDecisions) ? params.availableDecisions : []
  for (const decision of offered) {
    const prefix = strings(obj(obj(decision).acceptWithExecpolicyAmendment).execpolicy_amendment)
    if (prefix.length === 0)
      continue
    // A script Codex cannot split into plain commands is remembered as a whole.
    const wholeScript = /(?:^|\/)(?:ba|z|da)?sh$/.test(prefix[0])
    const shown = prefix.join(' ')
    return {
      option: {
        id: 'always',
        label: wholeScript ? 'Always allow this exact command' : `Always allow commands starting with: ${shown.length > MAX_LABEL_CHARS ? `${shown.slice(0, MAX_LABEL_CHARS)}…` : shown}`,
      },
      decision,
    }
  }
  for (const decision of offered) {
    const amendment = obj(obj(obj(decision).applyNetworkPolicyAmendment).network_policy_amendment)
    if (amendment.action === 'allow')
      return { option: { id: 'always', label: `Always allow network access to ${str(amendment.host)}` }, decision }
  }
  return offered.includes('acceptForSession') ? { option: { id: 'acceptForSession', label: 'Allow for the rest of this turn' }, decision: 'acceptForSession' } : undefined
}

export function createRequestHandler({ interaction, items, runId }: Deps): (method: string, params: JsonObject) => Promise<JsonObject | undefined> {
  let requests = 0
  const nextId = (): string => `codex_${runId}_request_${++requests}`
  const ask = async (request: Omit<HarnessPermissionRequest, 'requestId'>): Promise<{ allow: boolean, remember: boolean }> => {
    const answer = await interaction.requestPermission({ requestId: nextId(), ...request })
    return { allow: answer.decision === 'allow', remember: answer.decision === 'allow' && answer.remember === true }
  }

  const approveCommand = async (params: JsonObject): Promise<JsonObject> => {
    const always = alwaysAllow(params)
    const network = obj(params.networkApprovalContext)
    const command = unwrapShellCommand(str(params.command) || str(items.item(str(params.itemId)).command))
    const { allow, remember } = await ask({
      toolName: 'exec_command',
      input: { ...(command ? { command } : {}), ...(str(params.cwd) ? { cwd: params.cwd } : {}) },
      reason: str(params.reason) || (network.host ? `Network access to ${str(network.host)}` : params.kind === 'writeStdin' ? 'Send input to a running command' : undefined),
      options: [ALLOW, ...(always ? [always.option] : []), DENY],
    })
    return { decision: !allow ? 'decline' : remember && always ? always.decision : 'accept' }
  }

  const approveFileChange = async (params: JsonObject): Promise<JsonObject> => {
    const changes = fileChanges(items.item(str(params.itemId)))
    const { allow, remember } = await ask({
      toolName: 'file_change',
      input: { paths: changes.map(change => change.path), diff: changes.map(change => change.diff).join('\n') },
      reason: str(params.reason) || (str(params.grantRoot) ? `Write access to ${str(params.grantRoot)}` : undefined),
      // Codex keeps this for the life of its process, which is one turn here.
      options: [ALLOW, { id: 'acceptForSession', label: 'Allow changes to these files for the rest of this turn' }, DENY],
    })
    return { decision: !allow ? 'decline' : remember ? 'acceptForSession' : 'accept' }
  }

  const grantPermissions = async (params: JsonObject): Promise<JsonObject> => {
    const wanted = Object.fromEntries(Object.entries(obj(params.permissions)).filter(([, value]) => value !== null))
    const { allow } = await ask({
      toolName: 'request_permissions',
      input: { ...wanted, cwd: params.cwd },
      reason: str(params.reason) || undefined,
      options: [{ ...ALLOW, label: 'Allow for this turn' }, DENY],
    })
    return { permissions: allow ? wanted : {}, scope: 'turn' }
  }

  const askUser = async (params: JsonObject): Promise<JsonObject> => {
    const questions = list(params.questions).map((question): HarnessQuestion => {
      const options = list(question.options).map(option => ({ label: str(option.label), ...(str(option.description) ? { description: str(option.description) } : {}) }))
      return {
        id: str(question.id),
        question: str(question.question),
        ...(str(question.header) ? { header: str(question.header) } : {}),
        ...(options.length > 0 ? { options } : {}),
        allowCustom: question.isOther === true || options.length === 0,
        secret: question.isSecret === true,
      }
    })
    const { answers, cancelled } = await interaction.askQuestion({
      requestId: nextId(),
      questions,
      toolCallId: items.callId(str(params.itemId)),
      toolName: 'request_user_input',
    })
    // No answers is how Codex's own clients report a dismissed question.
    return { answers: cancelled ? {} : Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answers: strings(answer) }])) }
  }

  /** MCP servers ask for approval with an empty form, and for data with a flat JSON schema. */
  const answerElicitation = async (params: JsonObject): Promise<JsonObject> => {
    const reply = (action: string, content: JsonObject | null = null, meta: JsonObject | null = null): JsonObject => ({ action, content, _meta: meta })
    const server = str(params.serverName)
    const meta = obj(params._meta)
    const fields = Object.entries(obj(obj(params.requestedSchema).properties)).map(([id, schema]) => ({ id, schema: obj(schema) }))

    if (fields.length === 0) {
      const persist = ['always', 'session'].find(scope => strings(meta.persist).includes(scope))
      const { allow, remember } = await ask({
        toolName: `mcp__${server}${str(meta.tool_name) ? `__${str(meta.tool_name)}` : ''}`,
        input: { ...obj(meta.tool_params), ...(str(params.url) ? { url: params.url } : {}) },
        reason: str(params.message) || undefined,
        options: [ALLOW, ...(persist ? [{ id: persist, label: persist === 'always' ? 'Always allow this tool' : 'Allow for the rest of this turn (session)' }] : []), DENY],
      })
      return allow ? reply('accept', {}, remember && persist ? { persist } : null) : reply('decline')
    }

    /** Option label → value the server expects. */
    const choices = new Map(fields.map(({ id, schema }) => {
      const values = schema.type === 'array' ? obj(schema.items) : schema
      const titled = [...list(values.oneOf), ...list(values.anyOf)].map((entry): [string, unknown] => [str(entry.title) || str(entry.const), entry.const])
      const names = strings(values.enumNames)
      const plain = strings(values.enum).map((value, index): [string, unknown] => [names[index] ?? value, value])
      return [id, new Map<string, unknown>(schema.type === 'boolean' ? [['Yes', true], ['No', false]] : titled.length > 0 ? titled : plain)]
    }))
    const { answers, cancelled } = await interaction.askQuestion({
      requestId: nextId(),
      title: str(params.message) || server,
      questions: fields.map(({ id, schema }) => {
        const options = [...choices.get(id)!.keys()].map(label => ({ label }))
        return {
          id,
          question: str(schema.description) || str(schema.title) || id,
          ...(str(schema.title) ? { header: str(schema.title) } : {}),
          ...(options.length > 0 ? { options } : { allowCustom: true }),
          ...(schema.type === 'array' ? { multiple: true } : {}),
        }
      }),
    })
    if (cancelled)
      return reply('cancel')
    return reply('accept', Object.fromEntries(fields.flatMap(({ id, schema }) => {
      const values = strings(answers[id]).map(label => choices.get(id)!.get(label) ?? label)
      if (values.length === 0)
        return []
      const numeric = schema.type === 'number' || schema.type === 'integer'
      return [[id, schema.type === 'array' ? values : numeric ? Number(values[0]) : values[0]]]
    })))
  }

  return async (method, params) => {
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return approveCommand(params)
      case 'item/fileChange/requestApproval':
        return approveFileChange(params)
      case 'item/permissions/requestApproval':
        return grantPermissions(params)
      case 'item/tool/requestUserInput':
        return askUser(params)
      case 'mcpServer/elicitation/request':
        return answerElicitation(params)
      default:
        return undefined
    }
  }
}
