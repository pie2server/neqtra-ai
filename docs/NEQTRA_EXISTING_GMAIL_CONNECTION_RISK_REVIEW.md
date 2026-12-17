# Existing Gmail connection: risk review

- **Date:** 2026-12-17.
- **Decision recorded:** Q-1, **keep** the existing connection (your decision, 2026-12-17).
- **Method:** source reading and read-only `SELECT` queries on the dev database (`neqtra_ai`, localhost:5433).
- **What was not printed:** message bodies, subjects, contact addresses, attachment data or token values. Only counts, statuses, column names, IDs and timestamps.
- **What was not changed:** the integration, its tokens, its sync, its messages and contacts are untouched. Nothing was written to the database.

Labels used: **Verified** (seen in code or data), **Assumption** (inferred), **Unverified** (not established).

## 1. Facts about the connection

| # | Question | Answer | Status |
|---|---|---|---|
| 1 | Owner | Organization **"guna"** (`2f7e863f-…`, status ACTIVE). Its only workspace is "Primary Sales Workspace" (`f4b6c1ad-…`). Integration `2775f274-…`, connected 2026-12-15 10:16. | Verified |
| 2 | Who in the tenant can read it | The org has **one member, its ORG_OWNER**, who is also the platform's only Super Admin. Inbox routes need login, tenant context (`inbox.routes.ts:23`) and `inbox:read`, which every role has (ORG_OWNER through VIEWER, `packages/types`). Any member added later would see the synced mail. | Verified |
| 3 | Other tenants | 5 orgs exist. Inbox, contact and integration queries filter by the caller's org and workspace. Sync writes only into the integration's own workspace (`sync.service.ts:~95-115`). The QA run showed cross-tenant reads returning 404 and a spoofed org header returning 403. **Not yet tested against this specific integration's data.** | Verified in code, and by QA for other data; this integration unverified |
| 4 | Super Admin | (a) Admin dashboards read **counts** and failed-delivery metadata only (`admin.routes.ts:194-380`; `admin-operations.routes.ts:1219-1236` selects IDs, provider, status, `metadata`), not bodies. (b) **Impersonation** lets a Super Admin read any tenant's inbox, bodies included. It is recorded in `ImpersonationSession` with a reason; writes are deny-by-default and sends are blocked (`middleware/impersonation-policy.ts`). 0 impersonation sessions exist. Here the Super Admin and the guna owner are the same account, so today nobody extra gains access. | Verified |
| 5 | What is stored | **53 inbound messages** with plain-text bodies (`Message.bodyText`; `bodyHtml` empty), **27 contacts** created from sender addresses, **46 threads**, **0 attachments** (`MessageAttachment` has file-name and storage-key columns; none stored). 1 knowledge document in the workspace. Bodies are stored **unencrypted** in Postgres. | Verified |
| 6 | Tokens at rest | Access and refresh tokens use AES-256-GCM (`iv:tag:ciphertext` format confirmed on the row). The key is `ENCRYPTION_KEY` in `apps/api/.env`, on the same machine as the DB, so encryption protects DB dumps but not the host. | Verified |
| 7 | Leaks through API or logs | **API:** integration responses go through `stripIntegrationSecrets`. **Logs:** pino redacts `authorization`, cookies, and `*.token`, `*.accessToken`, `*.refreshToken`, `*.password`, `*.secret` (`lib/logger.ts:6-20`). There is no HTTP request logger, so the callback's `?code=` isn't logged by one. Log level in development is `debug`. **Not checked:** the global error handler's output, and whether any `debug` line includes message bodies. | Partly verified |
| 8 | Could the outbox send from it | **Yes.** It holds `gmail.send`. Channel adapters pick the newest `CONNECTED` integration in the workspace (`lib/adapters.ts:80-88`). **Two real sends already went out through it on 2026-12-15:** one with sender type `AI_AGENT` at 11:07:20 and one `HUMAN_AGENT` at 15:56:08, both `SENT` via `GMAIL` with Gmail message IDs. Who triggered them and why wasn't established. | Verified (the sends); unverified (the cause) |
| 9 | AI agents | One agent, type **MEETING_BOOKING**, status **ACTIVE**, execution mode **APPROVAL_REQUIRED**, channel `email`, daily budget $10. 2 completed executions on 2026-12-15 (local Ollama `llama3.2`). 3 AI reply drafts in `DRAFT`. One **ACTIVE workflow**: trigger `email.received` with one `ai_classify` step and **no send step**, run twice (last 2026-12-15 11:10). Reply policy caps automatic replies at approval for agents in TESTING, and `APPROVAL_REQUIRED` means a human approves before sending (`modules/ai/reply-policy.ts:31-69`). | Verified (config); **assumption:** no path sends without approval while the mode stays APPROVAL_REQUIRED |
| 10 | Test-data isolation | QA test data lives in separate `@example.test` orgs ("QA Org", "QA Member Org"). Nothing in guna was created by the QA runs. The mailbox's content does feed the guna workspace's AI classification and drafts, which runs on local Ollama, so nothing leaves the machine through AI. | Verified for orgs; assumption for no external AI calls (only Ollama executions recorded) |
| 11 | Activity | Auto-sync every 60 s for all `CONNECTED` Gmail and Outlook integrations (`sync.service.ts:10-11, 269-271`). 671 jobs completed, 225 failed (DNS and network), 7 stuck in `RUNNING` since 2026-12-15. Token refreshed today. | Verified |

## 2. Risks

| ID | Risk | Likelihood / impact | Existing safeguard |
|---|---|---|---|
| R-1 | **Real email can be sent as this person** from a dev environment. Any bug in human-send, an approval, or a workflow change could mail real contacts. It has already happened twice (cause unknown). | Medium / High | Execution mode APPROVAL_REQUIRED; impersonation can't send; the outbox has idempotency (G10 work) |
| R-2 | **Personal mail in a dev database:** 53 plain-text bodies and 27 contact records, with no field encryption, in a DB used for testing and QA. Backups, dumps and copies (for example `neqtra-backups/…dump`) now contain personal mail. | High (already present) / Medium | Local-only DB on 127.0.0.1 |
| R-3 | **Anyone added to guna sees everything.** `inbox:read` is granted to every role, VIEWER included. | Low now (one member) / Medium | Invitations are currently broken (D2), which accidentally prevents this |
| R-4 | **Super Admin can read it through impersonation.** | Low (same person today) / Medium | Impersonation is audited, needs a reason, and blocks sends |
| R-5 | **Live token on a dev host.** Anyone with this machine's `.env` and DB can read the mailbox and send as its owner until the grant is revoked. | Low / High | AES-GCM at rest; `.env` git-ignored |
| R-6 | **Dev-scale bugs touch real data.** M2/M4 fixes (scopes, reconnect de-duplication, pagination, sync reaping) run against this live integration. A pagination change would import much more personal mail; reconnect logic could alter or duplicate it. | Medium / Medium | None yet |
| R-7 | **Test runs could mix tenants:** a test that uses "first connected Gmail" or global queries could pick this integration. | Low / Medium | Adapters filter by workspace |
| R-8 | **Mail content in local AI prompts:** classification and drafts send bodies to the local Ollama model. They stay on the machine, but are stored as drafts and execution records. | Low / Low | Local model only |

## 3. Recommended future controls

None are applied. Each needs approval.

1. **Mark the integration as protected.** Add a dev-only flag or an allowlist so tests, migrations, reapers and bulk scripts skip it. A cheap alternative is test code that refuses to act on org "guna".
2. **Send kill-switch for non-test tenants in development.** For example `OUTBOUND_SEND_ALLOWLIST=<test tenant ids>` (env change plus code). Until then, a written rule: no one approves sends in guna.
3. **Keep the agent in APPROVAL_REQUIRED.** Add a test proving that no path sends from an `APPROVAL_REQUIRED` agent without an approval record.
4. **Investigate the two 2026-12-15 sends.** Use the audit and outbox records to establish who approved them (read-only).
5. **Data hygiene.** Treat DB dumps as containing personal data: keep them out of the repo and shared folders. Decide later whether sync depth should stay small for this mailbox.
6. **Scope.** When Phase B logic exists, consider reconnecting this account with read-only scopes. That requires your decision, because it changes the connection.
7. **Field encryption for message bodies** (later hardening, platform-wide).
8. **Tighten `inbox:read`** for the VIEWER role, if viewers shouldn't read mail (product decision).

## 4. Rules while the connection stays

- **No changes to the guna org:** no implementation or test step modifies its records, integration, agent or workflow.
- **No approvals of sends or drafts in guna.**
- **Before deploying any M2 or M4 sync change,** check its effect on this integration in a review and note the expected import size.
- **Test data never uses guna,** and the test tenant for your designated account is a separate `@example.test` org.
