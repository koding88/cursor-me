# Unslop visit — hide Sync Skills, BYOK Default Model, BYOK runtime parity for Run Mode / MCP auth

Scope: `agents-settings.js` (Opus 5.6 isolated scratch session + main follow-up CSS fix), `defaultModelStore.ts`, agent `mcp_auth` handling.

## Changes
- Agents page: native "Sync Skills for Cloud Agents" row is hidden by the enhancer (data-ccas-hidden + re-hide on React mutations); sibling rows untouched.
- Default Model: native dropdown ("Grok Build Default"/"Last Used") hidden and replaced with a custom dropdown listing only BYOK provider models from `/ccursor/state.defaultModel`; selection POSTs `/ccursor/default-model` and updates immediately; Automatic option resets to first enabled BYOK model. Server stores override in `~/.ccursor/default-model.json`; `GetDefaultModel` and `"default"`/`"auto"` placeholder resolution share the same choice.
- Wait for MCP Authentication: server now routes dynamic `mcp_auth` calls to `mcpAuthToolCall`, emits `interactionQuery.mcpAuthRequestQuery` (`serverIdentifier`, `toolCallId`) and waits with no server timeout so the client's setting decides wait-forever vs 30s auto-skip; returns success/rejected/error results. Covers dynamic namespace and flat `mcp__server__mcp_auth` names.
- Run Mode: verified client-side native control (Run Everything / Allowlist / sandbox variants) drives approvals on exec messages the BYOK server sends to the client; server passes exec through and handles rejected/permissionDenied results. No server-side override added.

## Checks
- Live rev27: Sync Skills row gone while Context and Tools ends at Wait for MCP Authentication; Default Model shows "Automatic Opus 5.6 (Claude Agent …)"; dropdown options are BYOK models only; picking Fable 5.2 saved `claude-agent-fable`, cleared back to automatic (server + UI refresh). Run Mode dropdown shows Allowlist / Allowlist (with Sandbox) / Run Everything (Unsandboxed).
- Installer tests 209 pass / 1 skip; Cursor++ 643 pass / 9 skip; typecheck + lint clean.
- Not checked live: full MCP OAuth sign-in against a real MCP server (unit tests cover approved/rejected/no-session), agent run approval bubble in Ask/Allowlist mode.
