---
name: grok-build-usage
description: Configure or troubleshoot the Grok Build usage source in BB.
---

The plugin provides the Grok Build plan limit via BB Provider usage. It runs `grok usage --json` on the BB server machine. It uses the local Grok login. It has no secret setting. Never ask the user to paste a token into chat or a shell command.

Select the primary BB server machine in the Provider usage machine selector. Grok Build appears with provider id `acp-grok`. The command must be the daemon route and the user must be signed in with `grok login`. A shell-route Grok, an API-key login, a team-metered deployment, or a Grok build that cannot report the plan limit shows as unavailable. Reset time is shown only when the report has one unambiguous timestamp. See the plugin README for details.
