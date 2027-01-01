# Unslop visit — Source Control Attribution unified card

Scope: Settings → Source Control → Attribution (Electron desktop injected card, `source-control-settings.js`). Unslop treat pass.

## Diagnosis (before)
- Two stacked cards described the same feature: native "Attribution" switches ("Mark Agent commits as co-authored by Grok Build") and a second "BYOK Attribution" card with fields + Save. Users had to scan two sections to understand one setting; brand copy was wrong for BYOK and duplicated.
- Detector: hover-only hit on `.ccsb-btn:hover` (desktop-only, but now guarded with `@media (hover:hover)`).
- Copy was implementation-shaped ("Commit attribution trailer", "Added to every commit created by the Agent (GitHub/GitLab). Leave empty to use the coding model name.").

## Direction
One native-looking "Attribution" section, one card: two purpose-first rows with switch + description, custom text field revealed only when enabled, live "Appends / Adds" preview, single Save footer with status/hint.

## Changes
- Native Attribution card hidden; unified custom card injected in its place (same heading size, card radius/background/borders as Cursor settings).
- Row 1: Commit attribution / "Add a co-author trailer to commits created by the agent." + field placeholder `Co-Authored-By: <model name>`, preview line.
- Row 2: Pull request attribution / "Add a line to pull request and merge request descriptions created by the agent." + field placeholder `Made with <model name>`, preview line.
- Fields hide when their switch is off; switches drive the hidden native switches (requestContext flags unchanged); one Save button disabled until dirty/loaded, status: hint → "Unsaved changes" → "Saving…" → "Saved." / error.
- Fixed renderer freeze: syncPanel is idempotent (setAttr/setText only on change) and the MutationObserver ignores records whose target is inside the injected panel.
- Hover style guarded with `@media (hover:hover)`, focus-visible rings on switch/input/button, reduced-motion respected.

## Rewritten
| Before | After |
|---|---|
| BYOK Attribution (second card heading) | removed (merged into Attribution) |
| Commit Attribution / Mark Agent commits as co-authored by Grok Build | Commit attribution / Add a co-author trailer to commits created by the agent. |
| PR Attribution / Mark pull requests as made with Grok Build | Pull request attribution / Add a line to pull request and merge request descriptions created by the agent. |
| Commit attribution trailer / Added to every commit created by the Agent (GitHub/GitLab). Leave empty to use the coding model name. | field placeholder `Co-Authored-By: <model name>` + preview `Appends: Co-Authored-By: <model name>` |
| Pull request attribution line / Added to PR/MR descriptions created by the Agent. Leave empty to use the model name. | field placeholder `Made with <model name>` + preview `Adds: Made with <model name>` |
| (blank footer) | Applies to commits and pull requests created by the agent. / Unsaved changes / Saved. |

## Verification
- Live rev37 screenshot: one Attribution card, both rows with switches/fields/previews, footer hint + disabled Save; page responsive (CPU 0.2%).
- Tests: source-control-settings 6 pass; installer fail 0; Cursor++ 662 pass / 9 skip; typecheck + lint clean; detector findings 0; DMG 292M rebuilt.
- Not checked: light theme screenshot; wiring record check (existing wiring.json predates this redesign).

## Follow-up (rev38)
- Default commit trailer now includes a provider no-reply email, Claude Code style: `Co-Authored-By: <model name> <noreply@provider>`. Mapping: Claude/Anthropic → noreply@anthropic.com; Ollama Cloud → noreply@ollama.com; ChatGPT/GPT → noreply@openai.com; Gemini → noreply@google.com; GitHub Copilot → noreply@github.com; other custom providers → noreply@<baseUrl domain>; fallback noreply@localhost.
- Commit description updated to mention model name + provider no-reply email; input placeholder + preview default now show `<noreply@provider>`.
