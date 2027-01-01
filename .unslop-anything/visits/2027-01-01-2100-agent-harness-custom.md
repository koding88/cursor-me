# Agent Harness, custom layout

Command: `treat`. The user asked for a custom look and supplied the layout, so the direction did not wait for an answer.

```text
Dr. Unslopovich's diagnosis
Verdict: Seven agents no longer queue in single file; five of them still introduce themselves with the same sentence.
Stack: Script injected into Cursor's Electron settings page; plain DOM, adopted stylesheet. Desktop web rules. Profile: web app with source.
Reviewed: Settings > Agents > Agent Harness. Tasks: choose, install and update an agent. Real script on a stand-in page in headless Chrome, server mocked.
Score: 19/24 Outpatient (before: 19/24)  Task path 4 · Truth 3 · Native fit ~3 · States 3 · Access ~3 · Specificity 3
Performance: Not profiled. Static: same number of rebuilds as before, seven small inline SVGs added.
```

- Task path 4 -> 4: every action is still one click or key. All seven agents fit in less height.
- Truth 3 -> 3: the count is real. Update without a known newer version still looks like a real update.
- Native fit ~3 -> ~3: native card, tokens and type. The real app was not checked.
- States 3 -> 3: all states kept. The running button is now readable. A failed install still shows only the server's message.
- Access ~3 -> ~3: keyboard, focus and descriptions unchanged. No screen reader was run.
- Specificity 3 -> 3: marks, plate and count are specific. The server's repeated descriptions hold it back.

## Direction

- **Product.** Picks which coding agent runs your own-key models inside Cursor, and keeps those agents installed.
- **Use.** At a desk, a few times a month, to switch or update. Scan quickly, act once, leave.
- **Character.** Exact, compact, a little technical.
- **The bright spot.** The plate around the agent in use. After it, the Install button of a missing agent.
- **Signature.** A ruled roster sheet: hairlines instead of boxes, one hand-drawn mark per agent, and one inset plate that moves to the chosen one.

## Before and after

| | Before | After |
|---|---|---|
| Layout | one column, 7 rows | default across the top, then 2 or 3 columns by card width, 1 when narrow |
| Height at 660px card, same data | 467px | 430px |
| Height at 920px card, same data | 467px | 351px |
| Row buttons | 92 x 28 px minimum, all outlined | 64 x 24 px minimum, Install filled, Update outlined |
| Selected | fill across the row | inset plate with fill and a blue-tinted line |

## Changed (`CCursor/installer/src/agents-settings.js`)

- Header strip with "N of M installed", counted from the loaded list. If the server does not say for one agent, it reads "N harnesses".
- Cursor Agent Harness takes the full first row when it is first in the list, version and button at the right.
- The grid follows the card's width: two columns from 540px, three from 820px. 540 instead of the requested ~560, so that a 544px card, the size of the previous review page, also gets two.
- Cells are divided by hairlines, not boxed, so no cards inside the card.
- Seven own line marks in the text color, plus a plain one for an unknown harness. No vendor logos.
- Version or status sits beside the name. Details, "X available" and the button share a footer. All of it is outside the radio label.
- The running button keeps full contrast while the blocked ones fade.
- Red text on the selected plate is mixed slightly toward the text color (it was 4.31:1 in dark with the fallback colors).
- No thick left accent on the default, although the brief allowed one: it is the `edge-stripe` tell.
- No server call, action, message, focus key or aria label changed.

## Waived

- One accent color does several jobs (chosen, focus, Install): these are Cursor's own colors, and Install as primary was requested.

## Self-check

1. Cover the logo: agent names, versions and PATH hints belong here.
2. Neighbor test: a competitor would get boxed cards. This is a ruled sheet with one plate.
3. Containers: still one card. New: hairlines between columns, and one plate instead of one fill.
4. Colors: blue is chosen, focused or Install. Red is a problem.
5. Dots and pills: Default and Legacy only.
6. Task: same place, one click. Tab goes from a cell to its button.
7. Detector: 0 findings. Wiring: nothing missing, but it tracks only 1 id and 1 file here, so this proves little.
8. Fresh look: one subagent saw only 10 screenshots. Nothing clipped or misaligned; selection and missing agents "instantly clear". Acted on: hover was invisible in the shot, so its line is stronger and the rig keeps the pointer in place; an install hint on an installed Codex came from the rig's data, which is fixed. The final shots were checked by the author, not by a second reviewer.

## Ask first

- Update with no known newer version (DeepSeek Harness) does not say that it only checks. The label was fixed by the request.
- Five descriptions follow one pattern, "..., with its own tools and ...", and do not help people choose. They come from the server.
- On an incompatible Cursor row, the harness version and the needed Cursor version are easy to confuse.
- Up and Down move in list order, so in the grid Down goes to the cell at the right. Kept as it was, because the behavior was fixed by the request.
- Cells stretch to the tallest in their row, so Claude Code or CCursor can have empty space below the text.
- CCursor's loop mark can be read as a refresh button. It was requested.
- Progress and errors stay in the one status line at the bottom, away from the cell on narrow cards.

## Checks run

- `node --test src/agents-settings.test.js`, split into two parallel runs: 127 pass (120 before, 7 new).
- All other `src/*.test.js`: 194 pass, 0 fail, 1 skipped. It was skipped before too.
- `ui-review/rig.mjs`, real mouse and keyboard input: 65 checks pass. Includes columns, even rows, button alignment and overlap at card widths 920, 660, 608, 544, 343 and 288, and clipping at pages of 640, 375 and 320.
- Contrast, calculated from the fallback and stand-in colors: body text 5.3:1 or more, white on Install 4.7:1.
- Detector and `record.js --check`: exit 0.

## Not checked

- The running Cursor app, its theme colors and high contrast themes.
- The real width of the settings column. 660px comes from the 2026-12-31 quota visit. The 920px column in the `wide-column` shots is made up, to reach three columns.
- VoiceOver or any other screen reader. Only Chrome's accessibility tree was read.
- The real server, real installs and real browser zoom. 200% was approximated with a 640px page.
- Widths 768 and 1920. Performance was not profiled.

## Rewritten

- `CCursor/installer/src/agents-settings.js` new: "N of M installed", or "N harnesses" when the server leaves one unknown. Nothing else changed.

Screenshots: `ui-review/after-custom-*.png`, and the old layout with the same data in `ui-review/before-custom-*.png`.
