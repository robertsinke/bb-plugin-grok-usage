# Grok Build

A BB usage source for the Grok Build plan limit. It runs `grok usage --json` on the computer where the BB server runs. That command reads the plan limit from Grok's background service. It does not read session token totals, and it does not call a billing page.

Sign in with `grok login` on that computer. The plugin stores no credential. A missing `grok` binary, a signed-out session, a shell-route install, an API-key login, or a deployment that meters its own usage is reported as unavailable, not as zero usage.

`grok usage --json` is the supported report. These fields are read: `status`, `plan`, `period` (`weekly` or `monthly`), `usedPercent`, `resetsAt`, and a limited pay-as-you-go block when it includes both cent amounts. Any other shape is unavailable. A non-null `partialFailure` is unavailable. The percent can be above 100. The reset time is kept only when it is one unambiguous timestamp.

In Provider usage, select the primary BB server machine and refresh. The row title is the email from `grok whoami` when that command returns one. Grok Build uses provider id `acp-grok`. The row icon is the Grok mark, drawn the same way as the Ollama Cloud Usage icon. Results stay in memory for five minutes.
