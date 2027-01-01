# Agent Harness, install and update

Command: `treat`, for the install and update flows requested after the 16:29 visit.

```text
Dr. Unslopovich's diagnosis
Verdict: "Not installed" finally comes with a button that does something; one Update button still cannot say what it would update to.
Stack: Script injected into Cursor's Electron settings page; plain DOM, adopted stylesheet. Desktop web rules.
Reviewed: Settings > Agents > Agent Harness. Tasks: choose, install and update an agent. Real script on a stand-in page in headless Chrome, server mocked.
Score: 19/24 Outpatient (before: 19/24)  Task path 4 · Truth 3 · Native fit ~3 · States 3 · Access ~3 · Specificity 3
Performance: Not profiled. Static: a refresh or version check that changes nothing does not rebuild the rows.
```

- Task path 4 -> 4: install, update and choose are each one click or key on the row.
- Truth 3 -> 3: the channel and "up to date" before a restart are gone. New: Update without a known newer version looks like a real update.
- Native fit ~3 -> ~3: same native buttons; the real app was not checked.
- States 3 -> 3: installing, updating, failed and already running elsewhere are covered. A failed install shows only the server's message.
- Access ~3 -> ~3: focus is kept through every action; no screen reader was run.
- Specificity 3 -> 3: no new containers, colors or pills.

## Fixed (`CCursor/installer/src/agents-settings.js`)

- Missing CLI harnesses have an Install button. The row can be chosen once the install succeeds; nothing switches by itself.
- Update works for every CLI harness, on selected and unselected rows.
- Newest versions are looked up after the first load, on window focus, and after an install or update. A lookup overtaken by a switch or install is dropped.
- While something runs, other actions are ignored, radios stay focusable and the status line names the operation.
- An install the page did not start is followed every 3 seconds until it ends.
- Channel removed. "Up to date" is held back after a Cursor update until the page is reopened.
- `aria-disabled` moved from the row to its radio. On the row it would also apply to the Install button.
- A server error without a final period no longer runs into the next sentence.

## Self-check

1. Cover the logo: agent names, versions and PATH hints belong to this product.
2. Neighbor test: each row still reports what was found on this machine, now with the action beside it.
3. Containers: unchanged, one card.
4. Colors: unchanged. Blue is selected or focused, red is a problem.
5. Pills: Default and Legacy only.
6. Task: same place, one click. Tab goes from a row to its button.
7. Detector: 0 findings. Wiring: nothing missing (it tracks only 1 id and 1 file here, so this proves little).
8. Fresh look: one subagent saw only 12 screenshots. Acted on: "Install it here" no longer shows while installing. Before that, the author pinned the buttons to the right at narrow widths. The final change was checked by the author, not by a second reviewer.

## Ask first (raised by the fresh look, not changed)

- Update with no known newer version looks like a real update. "Check for update" would be clearer, but the requested label is Update.
- "Updated to X. Restart Cursor to finish." does not name the harness. The wording was fixed by the request.
- The note and its restart reminder disappear on the next action, as before. Should the reminder stay?
- "npm install failed (exit 1)" gives no next step. Better text has to come from the server.
- On an incompatible row, the harness version and the needed Cursor version can be confused.
- "DeepSeek Harness, with its own tools and sessions." repeats the name, and the "with its own ..." descriptions do not help people choose. They come from the server.
- At narrow widths the button sits between the description and the detail line.
- "Not installed" sits about 5 px lower than the name, because it is centered on the button.

## Not checked

- The running Cursor app, its theme colors, high contrast themes and contrast ratios.
- VoiceOver or any other screen reader. Only Chrome's accessibility tree was read.
- The real server: real installs, their duration, and real 409 and 502 replies.
- Real browser zoom and large text. 200% was approximated with a 640 px wide page.
- Performance was not profiled.

## Rewritten

All in `CCursor/installer/src/agents-settings.js`.

- "Channel: stable" -> removed (contradicts a pre-release version)
- "Could not update: E" -> "Could not update Cursor Agent Harness: E" (several rows can now be updated)
- "X available" moved from under the description to beside the button, on every row
- Visible install command -> tooltip "To install it yourself: C" where there is an Install button
- Code quotes in the server's detail are not shown: "put codex on your PATH"
- New: "Install", "Installing…", "Installing N…", "Installed N V.", "Updated N to V.", "N is already up to date."
- New: "Could not install N: E", "Could not update N: E"
- New, fallback: "The install did not complete."
