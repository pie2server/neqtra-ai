# Neqtra: next implementation milestones

- **Date:** 2026-12-18 (revision 3).
- **Status:** M1b (A-16), M1 and M2 are implemented and **accepted, subject to production validation** (2026-12-18). Nothing is committed. Remaining milestones are plan only. Open items found during M1 and M2 are in [Open items after M1 and M2](#open-items-after-m1-and-m2).
- **Inputs:**
  - `docs/reports/PLAYWRIGHT_BROWSER_QA_REPORT.md`
  - `docs/PLAYWRIGHT_QA_REMEDIATION_PLAN.md`
  - `docs/GMAIL_OAUTH_SECURITY_REVIEW.md` (revision 3)
  - `docs/GMAIL_OAUTH_TEST_SETUP.md` (revision 3)
  - `docs/NEQTRA_E2E_TEST_PLAN.md`
  - `docs/NEQTRA_EXISTING_GMAIL_CONNECTION_RISK_REVIEW.md`

**The agreed priority order is kept:**

1. Auth and security, including OAuth security.
2. Core function: invitations, inbox, message retrieval.
3. Billing.
4. Agent experience.
5. UI and accessibility.

The Gmail work is split across priorities 1 and 2. Its security fixes belong to priority 1. Paging and threading belong to priority 2, so test cases A-9 and A-10 run after M4.

## Boundaries for every milestone

- **Where:** work only inside this repository, on top of the existing uncommitted work. Nothing is reset, stashed or discarded.
- **No Git:** no staging, commits or pushes unless you ask.
- **Schema, env and live data:** each needs its own approval, named in the milestone.
  - Database schema changes and migrations.
  - `.env` changes.
  - Any Google Cloud change, which you make yourself.
  - Connecting a Gmail account.
  - Any email draft or send through Gmail.
  - Agent activation.
- **No deployment** or infrastructure.
- **Test data:** `@example.test` tenants only; never the "guna" tenant or real contacts.
- **The guna connection stays untouched (Q-1).**
  - No milestone disconnects, revokes, pauses or edits it.
  - Every milestone that changes sync or OAuth code states its effect on it beforehand. For example, M4 pagination would import more of that mailbox on the next sync cycle.
  - Every such milestone runs E2E cases G-1 to G-4.
- **What "done" means:** a milestone is done when its tests pass and the original QA steps no longer reproduce. Nothing is reported fixed before that.

## Milestones

### M0: configuration checks

You do this; no code.

| | |
|---|---|
| **Work** | Answer the Google Cloud Console checklist (`GMAIL_OAUTH_TEST_SETUP.md` §3). Decide Q-1 to Q-4 below. |
| **Depends on** | Nothing |
| **Done when** | Client found, Gmail API enabled, publishing status and user type known, test account listed, callback URI listed, scopes noted |
| **Approval** | None to start. The answers unblock M3. |

### M1: account security (priority 1)

**Status: implemented and accepted (2026-12-18), subject to production validation.** Tests: `apps/api/src/account-security.test.ts` (23). Q-3 decided as option C. Open: production reset email delivery (B-1).

| | |
|---|---|
| **Findings** | D5 logout revocation; D7 password strength; D8 forgot, reset and change password; D9 API-key revoke confirmation |
| **Files** | `apps/api/src/modules/auth/auth.routes.ts`, `apps/api/src/middleware/auth.ts`, `apps/api/src/lib/jwt.ts`, `apps/api/src/lib/redis.ts` (denylist), `apps/web/src/pages/public/LoginPage.tsx`, `RegisterPage.tsx`, new `ForgotPassword` and `ResetPassword` pages, `pages/app/SettingsPage.tsx` (change password), `pages/app/ApiKeysPage.tsx`, `apps/web/src/App.tsx` |
| **Depends on** | Q-3 (the Redis-down policy). D8 reset email needs a mail path: build it against a local dev mail catcher only; no real sends. |
| **Done when** | A logged-out access token gets 401 on API and SSE. Common passwords are refused on register, change and reset. Reset tokens are single-use and expire, with no email enumeration. Change and reset end other sessions. API key revoke asks for confirmation. All new tests pass and the existing suites stay green. |
| **Approvals** | **A-1:** source changes for M1. **A-2:** schema change and migration for a password-reset token table (dev DB backed up first, as before). |

### M2: Gmail OAuth hardening before the first connection (priority 1)

**Status: implemented and accepted (2026-12-18), subject to production validation.** Tests: `apps/api/src/gmail-oauth-hardening.test.ts` (21), `packages/integrations/src/gmail-oauth.test.ts` (7). No real Google request was made. S-10 was **deferred** (DF-1) and the catalog capability mismatch is open (DF-2).

| | |
|---|---|
| **Findings** | S-1 bind to the browser session; S-2 atomic state; S-3 read-only scopes; S-4 redirect into the app with safe error codes; S-5 revoke on disconnect; S-7 no duplicate connections; S-8 no tokens kept on a failed identity check; S-11 `APP_URL` → 5173 |
| **Files** | `apps/api/src/modules/integrations/integrations.routes.ts`, `packages/integrations/src/core/catalog.ts`, `packages/integrations/src/providers/gmail.ts`, `apps/api/src/lib/oauth-refresh.ts` (S-10 `invalid_grant`), `apps/web/src/pages/app/MailboxesPage.tsx` (show `?gmail=` results), `apps/api/.env` and the root `.env` (`APP_URL` only) |
| **Depends on** | Nothing in M1, so M1 and M2 can run in either order, but both are priority 1. No schema change is expected; S-1 uses a cookie, not a column. |
| **Done when** | Every S-test in the security review passes with mocked Google endpoints, and no real Google request is made during M2. |
| **Approvals** | **A-3:** source changes for M2. **A-4:** `.env` edit setting `APP_URL` to `http://localhost:5173` in both files. **A-5:** restarting the API so it picks up the env change. The API process (port 4000) wasn't started by me; it was started 2026-12-15. |

### M3: Gmail Phase A, live and read-only

| | |
|---|---|
| **Work** | Cases A-1 to A-8 and A-11 to A-15 from the E2E plan, on an `@example.test` tenant, with your test account. A-9 and A-10 (threading and pagination) wait for M4. |
| **Depends on** | M0 answers, M2 done, and the QA tenant password rotated |
| **Done when** | A-1 to A-4 pass in a real run, after which Gmail counts as "connected". Isolation and redaction cases pass; disconnect revokes at Google. |
| **Approvals** | **A-6:** start the Google authorization in a browser; you sign in and consent yourself. **A-7:** test DB edits for A-7 (forcing token expiry on the test row), or skip it and wait an hour. **A-8:** rotate the QA tenant owner's password. |

### M4: core function (priority 2)

| | |
|---|---|
| **Findings** | D2 invitation accept (register with invite, accept page, revoke button, no `tokenHash` in responses); D1 and D18 responsive inbox; Gmail paging and sent-mail sync for threading; S-9 stale sync jobs |
| **Files** | `apps/api/src/modules/auth/auth.routes.ts` (register with invite), `apps/api/src/modules/team/team.routes.ts`, `apps/web/src/pages/app/TeamPage.tsx`, new invite-accept page, `apps/web/src/pages/app/InboxPage.tsx`, `packages/integrations/src/providers/gmail.ts`, `apps/api/src/modules/integrations/sync.service.ts` |
| **Depends on** | M1, because register is changed in both milestones; do M1 first to avoid conflicts. Phase A cases A-9 and A-10 run after this milestone. |
| **Done when** | An invitee joins only the inviting org with the invited role. The inbox opens threads at 390, 768, 1024 and 1440. Sync pages through more than 10 messages with no duplicates, and a thread shows both sides. Stale jobs are reaped. |
| **Approvals** | **A-9:** source changes for M4. **A-10:** live Gmail re-sync of your test account for A-9 and A-10 (read-only). |

### M5: billing (priority 3)

| | |
|---|---|
| **Findings** | D4 one price source; D6 and RC-1 plan limits on workspaces, agents, seats and workflows |
| **Files** | `apps/web/src/pages/public/HomePage.tsx`, `MarketingPages.tsx`, `pages/app/BillingPage.tsx`, `apps/api/src/modules/billing/billing.routes.ts`, `usage.routes.ts`, the create paths in `workspaces`, `ai`, `team` and `workflows` routes |
| **Depends on** | Q-2 (which prices are correct) and Q-4 (orgs already over a limit) |
| **Done when** | The public page and in-app billing show the same plans. No create path can exceed a limit, including concurrent creates. The UI explains refusals. |
| **Approvals** | **A-11:** source changes. **A-12:** `Plan` table data changes, if Q-2 changes prices. |

### M6: agent experience (priority 4)

| | |
|---|---|
| **Findings** | D11 AI draft availability and errors; D12 wizard answers kept in the agent editor |
| **Files** | `apps/web/src/pages/app/InboxPage.tsx`, `apps/api/src/modules/ai/ai.routes.ts`, `pages/app/SetupWizardPage.tsx`, `pages/app/AgentSetupPage.tsx` |
| **Depends on** | Nothing technical. Live AI drafting (Phase C) also needs a provider key, which is your decision, and M3. |
| **Done when** | Drafting is disabled with a reason when no provider is set; failures show a lasting inline error; wizard answers appear in the editor; an unchanged save changes nothing. |
| **Approvals** | **A-13:** source changes. **A-14:** Phase C live AI drafting. Drafts only, no sends. |

### M7: UI and accessibility (priority 5)

| | |
|---|---|
| **Findings** | D3, D10, D13–D17, D19–D24, and the accessibility list |
| **Files** | The shared `Modal` and the six pages with hand-built overlays, `App.tsx` (404s and routes), `PublicLayout.tsx`, `LeadsPage.tsx`, `MeetingsPage.tsx`, `TeamPage.tsx`, `index.html` (favicon) |
| **Depends on** | M4, because `InboxPage.tsx` overlaps |
| **Done when** | axe shows no serious or critical issues on key pages and dialogs; every in-app link lands on a page; Escape closes every dialog |
| **Approvals** | **A-15:** source changes. |

### Later: Phases B and D

- **Phase B (outbound Gmail):** each message is shown to you in full (recipient, subject, body, feature) and needs its own approval. It needs the `gmail.send` scope added back by incremental consent.
- **Phase D (follow-up and meeting agents):** simulated events first; a calendar connection is a separate approval.

## Proposed addition to priority 1 (not yet in the agreed order)

The risk review found that the kept guna connection has already sent **2 real emails** (2026-12-15) and can still send. I recommend adding a small control to priority 1, alongside M1 and M2, without reordering anything else:

| | |
|---|---|
| **M1b: development send guard** | In non-production, outbound sends go out only for tenants on an explicit allowlist (an env variable). Everything else fails with a clear "sending disabled in development" error. This doesn't touch the guna connection or its sync; it only stops sends. |
| **Also** | A read-only investigation of who triggered the 2 sends (audit and outbox records). |
| **Approval** | **A-16** (code plus one env variable). The investigation is read-only, but **A-17** is listed so you choose whether I look into those records. |

This is a proposal; the order stays as agreed unless you approve it.

## Decisions

### Q-1: keep the existing Gmail connection (decided 2026-12-17)

**Keep.** No disconnect, revocation, token deletion, data deletion, pause, permission change or record change. See the risk review for exposure and proposed controls.

### Q-2: which prices are authoritative

The facts (verified):

- Checkout charges the **in-app `Plan` table** prices: Stripe `price_data.unit_amount = plan.monthlyPriceCents` (`billing.routes.ts:553`); Razorpay uses the same field (`:588`).
- The public site's prices are hard-coded text in `HomePage.tsx` and `MarketingPages.tsx`.
- The dev DB has **0 paid invoices**, so no customer has paid either price here.

| Option | What it means | Consequences | Migration |
|---|---|---|---|
| **A. In-app plans are the source (recommended as the mechanism)** | The public page reads plans from the API. You then set the values you want in the `Plan` table. | One source; checkout and marketing can't drift again. Prices become data, editable from the admin Plans page that already exists. | Code change (public pricing reads the API) plus, if values change, `Plan` row updates (approval A-12). Existing subscriptions keep their plan row's terms unless you decide otherwise. |
| B. Public site values are correct | Change the `Plan` rows to $60 / $150 / $250 / $500 and the credits shown publicly; keep the public text hard-coded. | Quick, but the two can drift again. Plan names differ too (Professional / Business vs Starter / Enterprise), which needs a renaming decision. | `Plan` data update; possibly plan renames; the credit-ledger allowance changes for new periods. |
| C. In-app values are correct | Change the public text to $49 / $149 / $399 / $999. | Quick; same drift risk as B. | Front-end text only. |

**The actual price values are a business decision. I don't recommend specific prices.** I recommend option A's mechanism with whichever values you choose.

### Q-3: Redis unavailable during the logout check

**Decided 2026-12-18: option C.** Production fails closed: authenticated requests get **HTTP 503** `AUTH_CHECK_UNAVAILABLE` when the logout check can't reach Redis. Development fails open, allows the request and logs `auth.denylist_check_skipped_non_production`. Implemented in `apps/api/src/lib/session-denylist.ts` (`denylistFailsClosed()`); both behaviours are covered by tests in `account-security.test.ts` and must be kept.

| Option | Behaviour | Risk |
|---|---|---|
| **A. Fail closed (recommended for production)** | If the revocation check can't reach Redis, authenticated requests get 503 "temporarily unavailable". | A Redis outage becomes an app outage for signed-in users. Rate limiting already depends on Redis (`lib/redis-rate-limit.ts`), so Redis is already critical. |
| B. Fail open | Skip the check and allow the request; log a warning. | A logged-out or stolen token works again during any Redis outage, which an attacker can sometimes cause. |
| **C. Fail closed in production, open in development (recommended overall)** | One flag, defaulting to fail-closed when `NODE_ENV=production`. | Development stays usable when the local Redis container is down. Production keeps the security guarantee. |

**Consequences of A and C:** the access-token lifetime (about 15 min) bounds the damage either way. Monitoring Redis availability matters more once it's on the auth path. No data migration.

### Q-4: organizations already over a plan limit

The facts (verified): 1 of 5 orgs is over a limit, the QA test org (2 workspaces on a 1-workspace plan). No org is over its agent limit, counting all non-deleted agents.

| Option | Behaviour | Consequences |
|---|---|---|
| **A. Block new creates only (recommended)** | Existing resources keep working; creating another one beyond the limit is refused with an upgrade prompt; the UI shows an "over limit" notice. | Nothing breaks for anyone; no data changes; the limit is honoured from now on. |
| B. Grace period, then disable extras | After N days, the newest resources over the limit become read-only or paused. | Needs a rule for which resources to disable, and a scheduler job. Risk of disrupting customers. |
| C. Hard enforcement | Over-limit orgs are blocked until they reduce or upgrade. | Disruptive; not recommended. |

**Migration with option A:** none. For downgrades later, the same rule applies: never delete, only block new creates.

## Open items after M1 and M2

### B-1: production password-reset email delivery (blocker for production)

| | |
|---|---|
| **State** | Reset emails are written to `apps/api/.dev-mailbox/` (git-ignored) outside production. In production, `deliverSystemEmail` (`apps/api/src/lib/dev-mailbox.ts`) sends nothing and logs `system_email.transport_not_configured`. |
| **Effect** | In production, forgot password answers normally but no email arrives, so users can't reset. Change password (signed in) works. |
| **Needs** | A transactional mail provider and sender domain (SPF, DKIM, DMARC), its secret in production config, and an implementation behind `deliverSystemEmail`. Sending real email is Phase B territory and needs its own approval. |
| **Blocks** | Production launch of D8 reset. |

### DF-1: S-10 deferred; read-only investigation proposal

`resolveFreshOAuthAccessToken` (`apps/api/src/lib/oauth-refresh.ts`) doesn't handle `invalid_grant`; the Google refresh error propagates to the caller. Callers: sync (`sync.service.ts:68`, which already sets `REQUIRES_REAUTH`), the send adapter (`lib/adapters.ts:280`) and two routes in `integrations.routes.ts` (`:806`, `:1017`). It was deferred because changing the helper changes how guna's refresh failures are recorded.

**Proposed read-only investigation (A-18, not granted):**

1. Trace each of the four callers: what error the user sees and what is written to `Integration.status`/`lastError` and to `IntegrationSyncJob` on a refresh failure. Code reading only.
2. Read guna's integration and sync-job history (status, error codes, timestamps; no tokens, no message data) to see whether any refresh has ever failed.
3. Write a mocked test, on the disposable test DB only, showing the current behaviour per caller for `invalid_grant`, `invalid_client` and a network error.
4. Propose the fix (typed `OAUTH_REAUTH_REQUIRED` error, `REQUIRES_REAUTH` set once in the helper) with a statement of exactly what would change for guna.

No Google call, token change, refresh or record change.

### DF-2: Gmail catalog capability mismatch

`packages/integrations/src/core/catalog.ts` still declares `capabilities.sendMessages: true` for GMAIL, while new connections request read-only scopes (S-3) and sends without `gmail.send` fail with `SEND_SCOPE_NOT_GRANTED` (403). The UI may still offer sending on Gmail. Resolve together with Phase B: make the capability depend on the granted scope (per connection), not on the provider. Changing the static flag now could change what the app shows for guna, so it's left as is.

## Approvals at a glance

A-1 to A-5 and A-16 are granted (2026-12-17/18). The others are given separately.

| ID | Approval | Milestone |
|---|---|---|
| A-1 | Source changes: account security | M1 |
| A-2 | Schema change and migration: password-reset tokens | M1 |
| A-3 | Source changes: Gmail OAuth hardening | M2 |
| A-4 | `.env`: `APP_URL` → `http://localhost:5173` | M2 |
| A-5 | Restart the running API (not started by me) | M2 |
| A-6 | Start Google authorization for the test account (you consent) | M3 |
| A-7 | Test-row DB edit to force token expiry (optional) | M3 |
| A-8 | Rotate the QA tenant owner's password | M3 |
| A-9 | Source changes: invitations, inbox, Gmail paging | M4 |
| A-10 | Live read-only re-sync for threading and paging | M4 |
| A-11 | Source changes: billing and limits | M5 |
| A-12 | `Plan` table data changes | M5 |
| A-13 | Source changes: agent experience | M6 |
| A-14 | Live AI drafting (no sends) | M6 |
| A-15 | Source changes: UI and accessibility | M7 |
| A-16 | Development send guard: code plus `OUTBOUND_SEND_ALLOWLIST` env variable (proposed) | M1b |
| A-17 | Read-only investigation of the 2 sends from the guna mailbox on 2026-12-15 | M1b |
| A-18 | Read-only investigation of S-10 refresh failures (DF-1) | after M2 |
