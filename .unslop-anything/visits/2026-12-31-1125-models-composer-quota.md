# Unslop visit — Models groups/show more, provider action buttons, composer quota line

Scope: `model-groups.js`, `quota-settings-page.js`, new `composer-quota.js` (Claude Opus 5.6 in isolated scratch folders).

## Changes
- Models: all provider headers (Claude Agent + Ollama Cloud) always visible; host list auto-expanded once and native Show more replaced by custom control that reveals only disabled models (enabled models always visible; groups persist collapse); right inset/padding increased so refresh icon + switch no longer touch bar edges; top toolbar/headers aligned.
- Provider editor: Fetch models and Add model buttons now disabled + dimmed with a clear hint until required fields for each action are valid (and proxy tested when proxy is set); no click/no-op while disabled.
- Composer usage line: new `composer-quota.js` maps selected composer model (`.vscode-model-picker__trigger`) to its provider from `/ccursor/state`, reads `/ccursor/quota`, and replaces the native mock line inside `[data-composer-react-lifecycle-host="usage-status-bar"]` with that provider's live quota windows (e.g. "Ollama Cloud · Session: 2% used · Weekly: 16% used"); custom providers show "… · custom provider"; no fake SpaceX/Other Models data.

## Checks
- Live: Models page shows both provider headers while collapsed with custom "Show 39 more"; refresh/switch have right padding; Add provider shows Fetch models/Add model dimmed + hint; composer line shows Ollama Cloud quota for selected deepseek model.
- Detector: no new findings (only pre-existing quota-statusbar focus-removed/glow-shadow; hover-only waived).
- Tests: installer 169 pass / 1 skip; Cursor++ 632 pass / 9 skipped; typecheck + lint clean.
- Not checked: switching composer model to Claude/ChatGPT live (mapping covered by composer-quota tests), light theme.
