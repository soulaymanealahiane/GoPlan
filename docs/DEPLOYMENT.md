# Deployment

1. Provision a SQLite/D1-compatible database and apply the ordered `drizzle/` migrations.
2. Configure the server variables in `.env.example`. Never put credentials in frontend files.
3. For email sign-in, create a Supabase project, enable email authentication, configure production SMTP and use an OTP email template containing `{{ .Token }}`. Set `SUPABASE_URL` and its publishable key. Do not use a service-role key for this flow.
4. Set `ADMIN_EMAILS` to the verified owner email(s). An empty allowlist grants no browser admin access.
5. Run the offline test suite and build. Deploy the generated Worker bundle using your chosen Workers-compatible host. GoPlan's original Sites hosting manifest is private deployment configuration and is not part of the public export.
6. Verify real email delivery, code rejection, password setup, password sign-in, recovery, cloud save/restore, sign-out and non-owner dashboard denial before announcing availability.

Do not switch a live site to email sign-in before SMTP and auth configuration work. Existing profile IDs and roadmaps are retained; a confirmed matching email reconnects an unambiguous legacy profile. Back up the production database using the hosting provider's supported workflow before migration.

The Node development server listens only on loopback. It is not a hardened internet-facing production server. The public repository is source for review and development, not an unattended one-command production deployment.

## OpenAI inference

Set `OPENAI_API_KEY` as a server-only secret, `OPENAI_MODEL=gpt-6.1-sol`, `OPENAI_REASONING_EFFORT=medium`, `OPENAI_RESEARCH_MODEL=gpt-6-luna` and `OPENAI_RESEARCH_REASONING_EFFORT=none`. The Responses API uses strict schemas and standard processing for advice, including target ranking. The shared US$0.25 request guard covers discovery, generation and bounded repair. `OPENAI_WEB_RESEARCH=off` disables live research. Initial academic direction uses reviewed market evidence; `OPENAI_DIRECTION_RESEARCH=on` optionally enables a bounded market refresh. Keep provider credentials out of frontend configuration.

Run the fixture suite and build before publishing. `scripts/verify-openai-live.mjs` provides a small synthetic paid smoke check; the broader live-agent and intelligence scripts are explicit paid evaluations and may exceed a small test balance. OpenAI model access, token charges (including reasoning), search charges and rate limits apply. Consult the [model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-sol) and [web search documentation](https://developers.openai.com/api/docs/guides/tools-web-search). An account balance is a testing budget, not a forecast of cohort costs.

The server shares a 180-second deadline across every model call, source read and repair; the browser stops at 195 seconds. Advice output ceilings range from 1,400 to 6,000 tokens, including reasoning. Search uses at most four tool calls and checks at most eight source pages within 60 seconds. Exact prompt-token preflight and conservative search/output reserves bound planned spending to $0.25 per request at the documented rates for the selected processing tier. Search content is reserved conservatively; this is an application guard, not an OpenAI billing cap or a guarantee against provider billing changes. Failed or canceled work may still be billed. There is no automatic transport retry, token-budget escalation or model downgrade. D1 leases prevent overlapping paid requests across Workers; duplicate requests in one browser share a promise and completed proposals are cached for ten minutes per server instance. The lease table is created automatically and stores only opaque hashes, random tokens and expiry, never answers. If the lock store fails, paid work does not start. Test synthetic scenarios before a pitch; measure actual cost and quality for each funded cohort.

Course-selection prompts deduplicate option lists and omit empty prerequisite defaults while preserving every eligible course and academic constraint. If a completed course proposal cannot be repaired within the guard, independently validated choices are retained and unresolved requirements remain visible for manual review. Budget, size, incomplete-response and timeout failures block the unchanged request for ten minutes across Workers; changing the student's inputs permits a fresh request. The automatically created `adviser_failures` table stores only request hashes, failure codes and expiry. The browser replaces an immediate blocked retry with saved-choice guidance and a manual course-review action. `verify-course-budget.mjs` covers these paths offline without provider calls.

## AI allowance and roster configuration

Each recommendation that contacts a provider reserves 25 US cents against a shared UTC calendar-month ceiling. The default ceiling is $10. Set GOPLAN_MONTHLY_AI_CENTS to a nonnegative integer in cents or set it to zero to stop paid work. Demo users receive ten funded recommendations per account by default. GOPLAN_DEMO_AI_REQUESTS changes that limit. Reviewed results and manual planning remain available. Billing estimates for proposed university packages are independent of these limits.

Before enabling roster access, provision GOPLAN_ROSTER_HMAC_KEY with a random secret of at least 32 characters. Existing roster deployments must replace the roster from the approved email list when introducing or rotating this key. Historical digests cannot be converted without the source addresses.

Configure a Turnstile widget for each live sign-in hostname and set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY together. Configuring only one disables verification-code delivery until the pair is complete.

Confirm applicable CNDP formalities, processing locations and transfer basis with the university privacy officer before enabling a roster pilot. Preserve historical feedback under the existing retention policy. Remove retired feedback tables only after the data owner confirms retention has expired and the reviewed-corrections reader has been retired.

The academic build starts from `data/academic/catalogue.json` and applies reviewed corrections before calculating its content version. Use `pnpm build:opportunities` to regenerate the evidence module from `data/guidance/opportunities.json`. The older opportunity inputs preserve provenance and regression fixtures.

The Worker build uses `src/` for authored browser files and emits `dist/server/index.js` plus hosting metadata. The standalone browser bundle keeps structured planning rules and requests source excerpts page by page. Excel export loads its own hashed chunk when requested. Keep the deployment workbook extracts and AUI logo at their existing private paths in `dist/`.
