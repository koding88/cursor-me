# Unslop visit — provider auth icons, proxy test, full save gating

Scope: `CCursor/installer/src/quota-settings-page.js` (Claude Opus 5.6 in isolated scratch folder) and server test-proxy endpoint.

## Changes
- Auth value input now has inline eye (show/hide) and copy icon buttons inside the field, matching native Cursor key fields; copy gives check feedback, empty value disables actions.
- Proxy URL row adds Test proxy button calling `POST /ccursor/providers/test-proxy {proxyUrl, baseUrl}`; shows testing, then OK with latency/status or error; state resets when proxy URL/base URL changes; empty proxy skips test.
- Add/Save provider is disabled until every check passes: required fields valid (name, type, base URL/headers if set, auth value, at least one model with valid fields), proxy test passed when proxy URL is set, manual model test passed before adding; inline hint near button lists blockers.
- Server test-proxy validates URL, probes through `createProxiedFetch`, treats HTTP 407 as failure, timeout 8s.

## Checks
- Live: Auth value field renders eye + copy icons inside input; Add provider disabled with "To add this provider: complete or fix Name, Auth value; add at least one model."; test-proxy returns 400 for empty/bad/unreachable proxy and 200 path uses real proxy fetch.
- Tests: installer 140 pass / 1 skip; Cursor++ 632 pass / 9 skipped; typecheck + lint clean.
- Not checked: full proxy success through a real external proxy in live UI.
