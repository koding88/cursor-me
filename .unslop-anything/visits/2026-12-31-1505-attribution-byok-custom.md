# Unslop visit — BYOK attribution (commit + PR/MR) with custom text

Scope: attributionStore, agent prompt attribution, /ccursor/attribution endpoints, Source Control BYOK Attribution card.

## Changes
- Native Commit Attribution / PR Attribution switches are visible again; client already sends commitAttributionMessage / prAttributionMessage in requestContext, now parsed and honored by BYOK server.
- New `attribution.json` (`~/.ccursor/attribution.json`) stores optional custom commitText / prText; empty uses coding model display name (`Co-Authored-By: <model name>` / `Made with <model name>`).
- Agent system prompts (Anthropic and OpenAI profiles) get an `<attribution>` section when switches are on: commits must end with the exact trailer (suggests `--trailer`, covers GitHub/GitLab pushes); PR/MR descriptions from gh/glab include the exact line.
- Custom commit text: if it already starts with `Co-Authored-By:` it is used as-is, otherwise the prefix is added. PR text is used verbatim when set.
- Source Control page: restored Attribution section; injected "BYOK Attribution" card after it with Commit attribution trailer + Pull request attribution line inputs, Save button, status/error, retries initial load while the local server starts.

## Checks
- Live: Source Control shows Attribution switches + BYOK Attribution card with inputs (loaded after server starts); POST /ccursor/attribution saves/clears custom text.
- Tests: attribution store/prompt tests pass; installer source-control tests 5 pass; full suites + DMG rebuild in final gate.
- Not checked live: actual agent commit/PR turn producing the trailer (prompt instruction covered by unit tests).
