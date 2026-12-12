# Hosted AI cost measurement

The optional `/api/internal/cost-sample` route measures fixed synthetic profiles
through the deployed adviser and its existing provider connections. It is disabled
when either `GOPLAN_COST_SAMPLE_TOKEN` or `GOPLAN_COST_SAMPLE_EXPIRES` is absent.
Use a random server-side secret and an ISO expiry less than 24 hours away. Keep the
token out of source, files and shell arguments. Redeploy after changing bindings.

Run these from the matching checkout. Each paid command reads the temporary token
without terminal echo:

```text
node scripts/measure-hosted-costs.mjs
node scripts/measure-hosted-costs.mjs --saved-roadmap
node scripts/measure-hosted-costs.mjs --research
node scripts/summarize-cost-measurement.mjs
node scripts/measure-hosted-costs.mjs --settle
```

The base run measures two incoming students, five initial stages, one edit in each
stage and a broad global change. The saved-roadmap run reuses the initial roadmap
and measured router decision, then replays the real `editRoadmap` transaction to
capture its specialist requests, including updated questionnaire answers, section
instructions, protected study and plan snapshots. The package summary uses these
specialist results in place of the earlier direct-stage global probes. Research
refreshes are reported separately so zero-search default flows are not represented
as measurements of web research. An `updated` transaction verification confirms
that the saved-roadmap change could be assembled.

There are at most 40 adviser samples across all commands for one expiry/run. Each
uses the existing request deadline, $0.25 request guard and monthly production
guard. Some deterministic responses need no provider call. Durable, ordered D1
receipts prevent a repeated HTTP request from buying another generation. The
sampling route never reads or changes a student account, workspace or allowance.

Reports are written under ignored `.sites-runtime/` paths. `GOPLAN_COST_REPORT`
selects a different report file. Resume the same report with the same expiry;
do not create another run to recover a disconnected request. The summary includes
provider usage, cache reads and writes, reasoning output, search fees, latency,
fallbacks, errors, unsettled transports and a calculation without cache discounts.
These are provider-usage-based cost calculations, not invoice reconciliation.

Settlement changes only this run's synthetic reservation amounts to the rounded-up
known cost. Any transport with missing billable usage keeps its full reservation.
Receipts and request counts remain intact, as do all customer reservations and
entitlements. After settlement, remove both temporary bindings and redeploy the
same verified version. Confirm the route returns 404.

Rates were checked on December 12, 2026 against the [Sol model page](https://developers.openai.com/api/docs/models/gpt-6.1-sol),
[Luna model page](https://developers.openai.com/api/docs/models/gpt-6-luna),
[OpenAI tool pricing](https://developers.openai.com/api/docs/pricing) and
[TypeSafe pricing](https://typesafe.ai/pricing). Recheck rates before a future run.
The current package comparison uses $0.44 revenue and the offer's 25% cost buffer;
hosting, support, data preparation, payment fees and taxes are excluded.
