# Unslop visit — Settings → Quota & Usage hub

Scope: `CCursor/installer/src/quota-settings-page.js` (renderer Settings → Quota & Usage hub), `CCursor/installer/src/model-groups.js`, `CCursor/Cursor++/src/server/index.ts` hub API, `CCursor/Cursor++/src/ui/components/layout.tsx`.

## Tasks checked
- Read provider quotas and cloud subscription state in Settings without opening the sidebar panel.
- Connect / disconnect a cloud subscription and see its sign-in state.
- Add / edit / delete a custom provider and its models.
- Configure Utility Model and Web Tools inline.

## Findings fixed
- Two-column cloud grid stretched short cards and wrapped descriptions in the 660px settings column → switched to full-width cards with actions in the header, quota rows spanning the column.
- Default white browser checkboxes clashed with Cursor dark settings → accent-colored checkboxes and radios.
- Removed `outline: none` from text inputs and header textarea so keyboard focus remains visible.
- Full view rebuild on every DOM mutation swallowed clicks and reset context → render only when hub state or local UI state changes; observer mutations no longer bump the render key.
- Utility Model select showed a stale model → selection now re-syncs from server state until the user edits it and marks the matching option selected.
- Provider model inputs shared a loop closure variable → scoped per model row.
- Sidebar panel duplicate controls removed; panel now points to Settings → Quota & Usage and Settings → Models refresh.

## Checks
- Detector: focus-removed fixed in quota-settings-page.js; tracked-caps-label accepted (matches Cursor native CURRENT PLAN / QUOTA OVERVIEW style); hover-only (30) waived for desktop pointer UI; pre-existing quota-statusbar hover-only/glow-shadow untouched.
- Live app: /ccursor/state, /ccursor/providers/save roundtrip (add + restore), /ccursor/web-tools save + DuckDuckGo test, /ccursor/cloud/refresh-models all returned ok.
- Screenshots at Cursor settings width in dark theme: top overview + cloud cards, scrolled providers/utility/web cards, expanded Utility Model, expanded Web Tools, Models page with Refresh models / Enable all / Disable all.
- Cursor++ tests: 632 passed / 9 skipped; installer tests: 57 passed / 1 skipped.
- Not run: light theme screenshot, screen-reader pass, real browser OAuth sign-in flow end-to-end.
