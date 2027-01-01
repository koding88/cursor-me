# Unslop visit — BYOK Auto-review with decision models (Clef / Jev)

Scope: `autoReviewModelStore.ts`, `handlers/llm/autoReview.ts`, `handlers/llm/decisionModel.ts`, `AiService.ClassifyAgentAutoReview`, AvailableModels classifier flag, Agents Auto-Review section.

## Changes
- New Auto-Review classifier endpoint (aiserver.v1.AiService/ClassifyAgentAutoReview) + redirect entry in both defaults lists.
- Decision models (Ollama System One): clef / clef-2 / clef-flash / jev / tev / nimble / kev / laya call `<base>/v1/systemone` with state + typed choice question (allow/block); chat models use the existing unary completion with a JSON decision prompt. Errors return SmartModeClassifierResult error (client fails closed).
- Classifier model config `~/.ccursor/auto-review-model.json` + GET/POST `/ccursor/auto-review-model` + state.autoReviewModel; automatic prefers decision models then flash/mini models, then default model. Currently picks `ollama-cloud-clef:27b`.
- AvailableModels flags the classifier model with supportsSmartModeClassifier so Run Mode enables Auto-Review (with Sandbox).
- Agents page: new Auto-Review section after Web Tools with Classifier model dropdown (Automatic + BYOK models, save/error states). Hook rev28.

## Checks
- Live: Run Mode dropdown Auto-Review (with Sandbox) enabled; direct RPC with clef:27b returned ALLOW (decision 1) for `npm test` and BLOCK (decision 2, blockReason) for `rm -rf ~/Library`; Ollama Cloud `/v1/systemone` returned 200 for clef:27b.
- Tests: Cursor++ 654 pass / 9 skip; installer 215 pass / 1 skip; typecheck + lint clean; DMG rebuilt 292M.
- Not checked live: end-to-end approval bubble inside an agent turn using Auto-Review mode.
