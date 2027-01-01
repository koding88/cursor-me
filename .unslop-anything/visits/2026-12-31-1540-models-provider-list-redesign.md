# Unslop visit — Models provider list redesign (Opus 5.6) + hide Voice

Scope: Settings → Models enhancer (`model-groups.js`), Settings sidebar cleanup (`remove-cloud-agents.js`). UI analysis + redesign done by Claude Opus 5.6 in an isolated scratch copy following the unslop-anything skill (treat workflow on models-before.png); main agent integrated, added Voice removal, verified live.

## Diagnosis (before)
- Provider bars were flat gray 36px strips with brand icon + name + tiny count, refresh icon and switch squeezed together; no hierarchy between providers and their model rows.
- No story for custom providers (unknown type → generic cube icon only, no monogram/identity).
- "Claude Agent (Claude Code)" duplicated the provider name in parentheses; "Show 39 more" was plain text.
- Toolbar had native search input with our refresh + All models switch crammed at the right.

## Direction
Native-settings surface, card-like list: provider header as a comfortable 52px row with tinted icon tile (brand glyph or monogram for custom providers), provider name (shortened) + live meta count ("5 of 14 on" / "No models"), caret, subtle hover, refresh + switch aligned right; host rows visually belong to the card via shared borders/surface; custom providers are first-class (monogram, "No models" empty note, zero-row footer); footer/action "Show N disabled models" as a soft button; toolbar spacing fixed so search shrinks instead of pushing controls.

## Changes
- model-groups.js: new CSS token set (--ccm-*) using Cursor vars with dark/light fallbacks; provider display names strip trailing parenthetical ("Claude Agent (Claude Code)" → "Claude Agent") while matching still uses the original name; monogram tile for unknown/custom types; per-group footer with notes (all off, no models, not listed yet) and action to reveal disabled models; custom Show more shows "Show N disabled models" / "Hide disabled models"; hover guarded with @media (hover:hover), reduced motion respected, focus rings kept.
- Toolbar: search input flex-shrinks, refresh/switch spacing and hit areas fixed; all-models bulk controls styled consistently.
- Voice settings: removed from Cursor Settings sidebar and page (hidden with Cloud Agents; if Voice page is active it navigates to General).
- Tests: model-groups 59 pass (including custom provider monogram/0 models/long names/short provider label/static contract); remove-cloud-agents updated; installer fail 0; detector on model-groups.js 0 findings.

## Checks
- Live rev40: Models page shows "Claude Agent" and "Ollama Cloud" cards with icon tiles, "14 models"/"30 models" meta, refresh + switch per provider, All models toolbar; "Voice" no longer in Settings sidebar.
- Full gates: Cursor++ 663 pass / 9 skip; installer fail 0; typecheck + lint clean; DMG 292M rebuilt.
- Not checked live: expanded custom provider group (covered by unit tests), light theme screenshot.

## Bugfix (rev41)
- Bug: provider switch showed off / "These models are not in the list yet." while All models was on, then flipped on after Show more. Cause: switch state read only rendered host rows; when the native list had not expanded all rows yet (raced/failed native Show N more click), Ollama had 0 rendered rows -> allOn([]) = false, and its switch click did nothing.
- Fix: `/ccursor/model-groups` includes per-model `enabled`; provider header switch falls back to provider default-on state when rows are not rendered; clicking a provider switch with no rendered rows records the intent, forces native expansion, and applies once rows appear; native Show N more expansion waits for React instead of restoring the button immediately, never auto-clicks a dead node repeatedly (up to 6 remounts), and leaves the native control usable when it does nothing.
- Live rev41: Models page renders all rows with Ollama "30 of 30 on", both provider switches on matching All models, no fake-off state; tests model-groups 59 pass, installer fail 0, Cursor++ 663 pass / 9 skip, DMG 292M rebuilt.
