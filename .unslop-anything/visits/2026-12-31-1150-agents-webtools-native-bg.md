# Unslop visit — native backgrounds, Ollama email/switch, compact Web Tools

Scope: `quota-settings-page.js`, `model-groups.js`, `agents-settings.js` (Claude Opus 5.6 isolated scratch sessions) + Ollama account profile in server quota.

## Changes
- Providers & Quota: cards use native settings card surface (4% foreground / --cursor-bg-quaternary, rgb(34,34,34) over #191919 pane) with native radius/border/spacing; Ollama Cloud email is parsed from `/api/me` (persisted plus included in quota snapshot) and rendered as `ollama@seanli.fyi · Max`.
- Models: Ollama Cloud provider header switch no longer disabled — robust row→provider matching, provider scope presence derived from provider model count, toggles all mapped switches; keeps always-show groups and disabled-only Show more.
- Agents: Web Search/Fetch setup moved out of inline row panels into a separate compact "Web Tools" section (Search/Fetch tabs, 3-column provider tiles with platform icons, per-provider switch, key inputs with eye/copy, test/save); native Web Search Tool / Web Fetch Tool rows untouched. Utility Model + Web Tools surfaces share native card background/border/radius; no inline panels under native rows.

## Checks
- Live: Ollama card shows email + plan; card background sampled rgb(34,34,34) matching native Agents cards; Agents Web Tools section renders compact tiles with icons; Models Ollama Cloud switch active/equal opacity to Claude.
- Tests: installer 196 pass / 1 skip; Cursor++ quota tests added for Ollama profile; full suites run.
- Not checked: light theme pass, switching Web Tools to Fetch tab live.
