# Unslop visit — Agents regroup, removed Legacy Terminal, Auto-Review endpoint+test, quota page race

Scope: agents-settings.js (Opus 5.6 scratch F1), autoReviewModelStore / autoReview / decisionModel server, quota-settings-page.js, composer quota click path.

## Changes
- Hidden native rows: Legacy Terminal Tool, Sync Skills for Cloud Agents, Web Search Tool, Auto-Accept Web Search, Web Fetch Tool.
- Web Tools section now owns the Web Search / Auto-Accept / Web Fetch switches (native switches stay the source of truth, clicked by our switches); provider config/test/save stay in the same section.
- Utility Model redesign: provider/source pills in collapsed summary, compact scenario rows with status pills, progress + Run all/Save footer.
- Model labels drop trailing provider parentheses: "Claude Agent (Claude Code)" -> "Claude Agent" (all model dropdowns).
- Auto-Review: Classifier model + Endpoint input (empty = provider default) + Test button + Save gated on a successful Test for the exact model+endpoint pair; mode hint (Decision model · System One / Chat model); Automatic saves without Test. Server `/ccursor/auto-review-model/test` probes the pair; `/ccursor/auto-review-model` rejects saving unverified pairs.
- Classifier auto-detects transport: decision model names (clef/clef-2/clef-flash/jev/tev/nimble/kev/laya) or /systemone endpoint -> System One; otherwise chat completion (custom endpoint supported).
- Providers & Quota race: MutationObserver renders immediately for new/re-rendered page roots so the old native Plan & Usage UI is hidden before paint (no 35ms flash).
- Source Control audit written separately.

## Checks
- Live rev29: Default Model label "Opus 5.6 (Claude Agent)"; Utility Model summary shows model + Ollama Cloud + Configured; Providers & Quota immediate screenshot after click shows Providers & Quota overview (no native plan UI); classifier test+save gating verified via HTTP (400 before test, test ok ALLOW, save 200, clear back to automatic picks clef:27b).
- Tests: Cursor++ 658 pass / 9 skip; installer 233 pass / 1 skip; typecheck + lint clean; DMG rebuilt 291M.
- Not checked live: scrolling to Auto-Review/Web Tools switches in UI (covered by unit tests); clicking composer usage line to confirm popup replacement (same Plan & Usage page path).
