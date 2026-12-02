Shows the Grok Build plan limit next to your other providers. The row is titled with the email from `grok whoami` when that command returns one.

## What you get

- One Provider usage row for the Grok Build account on the BB server machine.
- The monthly or weekly percent from `grok usage --json`, and the reset time when Grok reports one timestamp.
- The Grok mark on that row.
- Pay-as-you-go cents when Grok reports a limited allowance with both amounts.

## What you need

Grok Build on the computer that runs the BB server, signed in with `grok login` on the daemon route. The plugin stores no credential.

A missing `grok` binary, a signed-out session, a shell-route install, an API-key login, team-managed limits, or a report Grok cannot complete shows as unavailable, not as zero. This plugin does not read session token totals.

Results stay in memory for five minutes. In Provider usage, select the primary machine and refresh.

## Source

[bb-plugin-grok-usage](https://github.com/robertsinke/bb-plugin-grok-usage)
