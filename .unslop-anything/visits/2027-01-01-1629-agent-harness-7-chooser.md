# Agent Harness chooser, seven harnesses

Command: `treat`, from the approved findings in `unslop-review.md`.

```text
Dr. Unslopovich's diagnosis
Verdict: Seven agents now fit in one quiet list; the finest print left is a "stable" channel on a "-pre" version.
Stack: Script injected into Cursor's Electron settings page; plain DOM, adopted stylesheet. Desktop web rules.
Reviewed: Settings > Agents > Agent Harness. Tasks: see and switch the active agent; update it. Real script on a stand-in page in headless Chrome, server mocked.
Score: 19/24 Outpatient  Task path 4 · Truth 3 · Native fit ~3 · States 3 · Access ~3 · Specificity 3
Performance: Not profiled. Static: a poll that changes nothing no longer rebuilds the section.
```

- Task path 3 -> 4: arrows reach every row without switching.
- Truth 2 -> 3: an old answer cannot overwrite a switch. Left: "up to date" beside "Restart Cursor to finish.", and the channel wording.
- Native fit ~3 -> ~3: Update is out of the label; the real app was not checked.
- States ~2 -> 3: missing, incompatible, unavailable, unknown and failed states each say what is wrong.
- Access ~1 -> ~3: focus is kept and descriptions are complete; no screen reader was run.
- Specificity 3 -> 3: fewer boxes and pills; the five external descriptions depend on the server.

## Fixed (`CCursor/installer/src/agents-settings.js`)

Critical
- Focus lost on switch: radios are never natively disabled, and arrows only move focus. Space chooses.
- "Not installed" dead end: reason and install hint on the row, which stays reachable. If it is the active harness, the row label and status line say so in the error color.

Noticeable
- Stale refresh: a GET that started before a POST is dropped and read again.
- Refresh, switch and update errors are kept apart. A good refresh no longer clears a switch error, unless the active mode changed elsewhere.
- Radio description now holds the description, status, reason and version.
- Version text and Update are outside the label. Clicking a version switches nothing.
- `ccas-faint` without a CSS rule is gone.
- Update shows only when there is, or may be, an update.
- An incompatible harness is explained in words and blocked.
- Bordered boxes replaced by one divided list: 485 px for seven rows in the rig, against 268 px for two before.
- Rows come from per-harness data. Without `harnesses`, the two known rows are used.

Minor
- "Current" and compatibility pills removed. Only Default and Legacy remain.
- The empty status line takes no height, and stays one node whose text changes.
- Unavailable rows dim only the radio circle.

## Self-check

1. Cover the logo: agent names, versions and install commands are this product's own.
2. Neighbor test: each row reports what was found on this machine in the same place.
3. Containers: down from a card with two bordered boxes to one card.
4. Colors: blue is selected or focused, red is a problem. The green pill is gone.
5. Pills: two, both fixed facts in words.
6. Task: same place, one click, one Tab.
7. Detector: 0 findings. Wiring: nothing missing (the recorder tracks only 1 id and 1 file here, so this proves little).
8. Fresh look: one subagent saw only the screenshots. Acted on: error color when the selected harness is missing, and a wrong tool name in the rig's sample error. The two changed screenshots were then checked by the author, not by a second reviewer. Its other points are under Ask first.

## Ask first (raised by the fresh look, not changed)

- "Channel: stable" beside "3.37.0-pre.25" reads as a contradiction. Check the server's channel value, or hide it.
- After an update the row says "up to date" while the status line says to restart.
- "Not installed" followed by a server detail starting "Not found." says it twice. Shorten `detail` on the server.
- "Cursor's own agent" and "Built-in agent loop" are hard to tell apart.
- "3.37.0-pre.25" beside "Needs Cursor 3.23.0-pre.17 or later" can be misread, because the first is the harness version.
- At about 320 px wide, Update sits above the version lines.

## Not checked

- The running Cursor app, its real theme colors, high contrast themes, and contrast ratios.
- VoiceOver or any other screen reader. Only Chrome's accessibility tree was read.
- The real server: payloads, 409 replies, and updating.
- Real browser zoom and large text. 200% was approximated with a 640 px wide page.
- Performance was not profiled.

## Rewritten

All in `CCursor/installer/src/agents-settings.js`.

- "Cursor's official agent harness, driving your BYOK models through Cursor's own agent." -> "Cursor's own agent, running your BYOK models." (repeats the name; fallback, the server's text wins)
- "CCursor's built-in agent loop. Works with any BYOK model you have configured." -> "Built-in agent loop. Works with any BYOK model." (same)
- "Requires Cursor >=X" and "Incompatible with Cursor Y" -> "Needs Cursor X or later. You have Y."
- "Compatible with Cursor Y", "Compatibility unknown", "Current" -> removed
- "stable" (pill) -> "Channel: stable"
- "Version X" and "Up to date" -> "Version X, up to date"
- "Could not switch: E" -> "Could not switch to N: E. Still using C."
- Raw refresh error -> "Could not refresh harness status. Showing the last known state."
- New: "N is selected but not installed. Install it or choose another harness."
- New: "N is selected but unavailable. Choose another harness."
- New: "Active harness: M, not supported by this version."
- New: "Does not work with this version of Cursor.", "Unavailable", "Status unknown", "Default", "Legacy"
- New, not visible: "Press Space to switch.", "Switching to N…", "Updating N…"
