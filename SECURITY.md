# Security Policy

## Supported versions

Cursor++ is developed on the `main` branch. Security fixes are applied to `main` and included in the latest GitHub release. Please test against the latest commit before reporting.

## Reporting a vulnerability

**Do not open a public issue for security problems.**

Report privately through GitHub's [Security Advisories](https://github.com/koding88/cursor-me/security/advisories/new) for this repository. Include:

- a short description of the issue and impact;
- steps to reproduce, affected files/versions, and any proof-of-concept;
- whether the issue is in this repository's code, an upstream patch, or an external harness integration.

We aim to acknowledge reports within a few days and coordinate a fix and disclosure with you.

## Security model and scope

- Cursor++ runs a local server on `127.0.0.1` inside Cursor's extension host and routes model requests to providers configured by the user.
- Harness gateway URLs carry per-run random tokens; tokens are never logged and are unregistered at turn end.
- External harnesses are user-installed CLIs launched in an isolated HOME/config with a minimal environment. They execute their own tools in the selected workspace according to their own permission prompts.
- Do not commit real API keys, OAuth tokens, gateway tokens, or private prompt data to issues, logs, or test fixtures.

Issues in Cursor itself or in external agent harnesses (Claude Code, opencode, Codex, DeepSeek Harness, ZCode) should be reported to their respective maintainers; we can help route them if they affect Cursor++ integration.

## License and upstream

Cursor++ is licensed under AGPL-3.0-or-later and builds on [CometixSpace/CCursor](https://github.com/CometixSpace/CCursor). Please also follow upstream's security guidance where applicable.
