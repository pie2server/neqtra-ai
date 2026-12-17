# Neqtra end-to-end test plan

- **Status:** plan only. No tests in this document have been written or run yet.

## 1. Strategy

| Layer | Tool | What it proves |
|---|---|---|
| Unit | Vitest (existing) | Validators, policy functions, pure helpers |
| API integration | Vitest against a local Postgres test database (existing pattern in `apps/api/src/*.test.ts`) | Auth, tenancy, limits, invites, OAuth state handling, outbox idempotency |
| Browser E2E | Playwright (new suite under `e2e/`, run against the local stack) | Real user flows at four widths, accessibility (axe), console and network health |
| Live Gmail | Manual plus Playwright, after your approval, on the test tenant only | Real OAuth, sync, threading and (Phase B) delivery |

**Ground rules for every run:**

- **Data:** only `@example.test` accounts and orgs; the Gmail work uses only the designated test tenant.
- **Infrastructure:** no shared production services, no paid providers, no real customer contacts.
- **Outbound mail:** nothing is sent in Phases A, C and D. Phase B sends only after per-message approval.
- **Secrets in output:** test output must not print tokens, secrets or authorization codes.
- **Tests:** don't weaken assertions or add retries to hide flakiness.

## 2. Playwright coverage

Run at 1440×900, 1024×768, 768×1024 and 390×844 unless marked.

| Suite | Cases | Findings covered |
|---|---|---|
| `auth` | Register (validation, weak or common password refused, duplicate); login (wrong password, valid, `?next=` honoured, same-origin only); logout followed by an API call with the old token returning 401; forgot and reset password (after D8); change password | D5, D7, D8, D20 |
| `invite` | Owner invites an `@example.test` address. Invitee registers through the link and joins the same org with the invited role, and no new org is created. An existing user accepts after login. Revoke works. Wrong email, expired and reused tokens are refused. | D2 |
| `inbox` | Open a conversation at every width; back to the list; composer visible; folders reachable at 390; Escape closes each dialog; Draft AI Reply disabled with a reason when no provider is set | D1, D3, D11, D18 |
| `navigation` | Every sidebar and footer link lands on a page with an `h1`; unknown `/app/x` shows the in-app 404; tabs deep-link | D10, D16, D21 |
| `billing` | Public pricing equals in-app plans; creating past the workspace limit is refused with an upgrade message (also agents, seats and workflows) | D4, D6 |
| `agents` | Setup wizard, then the agent editor shows the wizard answers; an unchanged save is a no-op | D12 |
| `leads` | Invalid input shows inline errors with no request sent; empty search shows "no matches" | D13, D14 |
| `api-keys` | Revoke needs confirmation; cancel keeps the key | D9 |
| `team` | Sole owner can't remove or demote themselves in the UI; the server refuses too | D24 |
| `a11y` | axe on each key page and open dialog: no serious or critical violations; keyboard-only pass; skip link | Accessibility list |
| `health` | Each page: no console errors and no unexpected 4xx/5xx; favicon present; per-route title | D19 |
| `isolation` (API) | User B gets 404 for user A's lead, conversation, agent and integration; spoofed org header gets 403; admin routes 403 for normal users | Already passing in QA; keep as regression |

## 3. Gmail and OAuth test cases

### Phase A: read-only

Runs after the pre-Phase-A changes, the preparation requirements P-1 to P-7 in `docs/GMAIL_OAUTH_TEST_SETUP.md` §6, and your consent in the browser.

**Strategy for each area**

Areas use mocked Google endpoints (Vitest) before any live run, then live runs on the test tenant only.

| Area | Mocked tests | Live cases |
|---|---|---|
| OAuth connection | Authorization URL contents; state, PKCE and cookie binding; atomic consume | A-1, A-2, A-5, A-6 |
| Account identity | Profile call failure leaves no tokens (S-8) | A-3 |
| Token encryption | Ciphertext format; decrypt round-trip | A-4 |
| Token refresh | Expiry within 120 s triggers a refresh; `invalid_grant` gives `REQUIRES_REAUTH` | A-7, A-11 |
| Inbox sync and message retrieval | Mapping of Gmail payloads to messages and contacts; de-duplication | A-8 |
| Thread grouping | Messages with the same `threadId` go to one conversation, in order | A-9 |
| Pagination | `nextPageToken` loop, stop condition, no duplicates | A-10 |
| Sync errors and recovery | Network errors are retried; stale `RUNNING` jobs reaped (S-9) | A-11 |
| Tenant isolation | Cross-tenant 404; permission 403 | A-12, A-13 |
| Disconnect and revocation | Revoke endpoint called; local delete still happens on revoke failure; audit written | A-15 |

**Rules for live runs:**

- Read-only scopes only.
- No send or draft calls.
- No agents activated in the test tenant.
- The guna connection must be unchanged afterwards (cases G-1 to G-4).

| ID | Case | Pass criteria |
|---|---|---|
| A-1 | Start the connect from Mailboxes on the test tenant | Browser reaches Google with `code_challenge_method=S256`, the expected scopes only (read-only plus identity), and a `state` |
| A-2 | Callback after your consent | Integration status `CONNECTED` in the test tenant's workspace; the app (not JSON) shows success |
| A-3 | Account identity | Connected account email equals the test Gmail account; `externalAccountId` set |
| A-4 | Encrypted storage | DB shows token columns in the `iv:tag:ciphertext` hex format, not the raw token; `scope` matches the granted scopes; checked by a query that prints the format only |
| A-5 | Replayed or forged state | Reusing the same callback URL gives `INVALID_OAUTH_STATE`; a random state gives the same; an expired state (over 10 minutes) gives the same |
| A-6 | Callback from a different browser session (after S-1) | Refused |
| A-7 | Access-token refresh | Set `expiresAt` to the past on the test row (needs approval: a DB change) or wait about 1 h; the next sync refreshes, re-encrypts and succeeds |
| A-8 | Inbox sync | Messages appear as conversations; contacts are created in the same workspace only |
| A-9 | Threading | A Gmail thread with several messages becomes one conversation, in order (needs sent-mail sync for both sides) |
| A-10 | Pagination | Sync pulls more than one page (needs the pagination change); no duplicates on re-sync |
| A-11 | Failure and recovery | Revoke access in your Google account, then sync gives `REQUIRES_REAUTH` with a clear UI state; reconnect restores it with no duplicate integration (S-7, S-10) |
| A-12 | Tenant isolation | A second `@example.test` tenant can't see the integration, its conversations or its contacts (404) |
| A-13 | Permissions | A member without `integrations:manage` can't connect or disconnect (403) |
| A-14 | Log redaction | API logs during the flow contain no access or refresh token, client secret or authorization code |
| A-15 | Disconnect | The integration is removed; the grant is revoked at Google (after S-5) and disappears from your Google account's third-party access list; the audit entry is written |

### Existing "guna" connection: non-interference (Q-1, keep untouched)

Every M2, M3 and M4 run must leave the existing connection as it was. Checks are read-only queries that print counts, statuses and timestamps only.

| ID | Case | Pass criteria |
|---|---|---|
| G-1 | Integration unchanged | Same ID, status `CONNECTED`, same scope string, same org and workspace before and after the run |
| G-2 | No test writes to guna | Message, contact, conversation, draft and outbound-delivery counts in the guna workspace change only through its normal sync; no rows with the test run's IDs or markers |
| G-3 | Test sends can't pick it | Unit or integration test: the send path for the test tenant can't resolve the guna integration |
| G-4 | Disconnect scoped | A disconnect or revoke in the test tenant leaves guna's token rows untouched |

### Phase B: outbound

Each send needs your approval, given separately for each message. Before each send I show:

- the recipient (an address you approve);
- the full subject and body;
- the feature sending it (human reply through the outbox).

| ID | Case | Pass criteria |
|---|---|---|
| B-1 | Draft creation | Draft stored; nothing sent |
| B-2 | Approval workflow | Unapproved draft can't be sent; approval is recorded with the user and time |
| B-3 | Delivery | One message arrives at the approved recipient; status `SENT`; the Gmail message and thread IDs are stored |
| B-4 | Idempotency and duplicates | Double-clicking send, or retrying the request, results in exactly one email |
| B-5 | Retry | A forced transient provider error (simulated; no real send) leads to a retry with backoff, then success or a final failure, with no duplicate |
| B-6 | Errors | Invalid recipient or revoked token gives a clear failure, nothing sent, an audit entry |
| B-7 | Audit | Every draft, approve, send and failure has an audit row |
| B-8 | Autonomy off | No agent path sends without human approval |

### Phase C: AI Reply Agent

Needs your approval. Nothing is sent automatically.

| ID | Case | Pass criteria |
|---|---|---|
| C-1 | Draft generation | A draft is produced for a synced conversation |
| C-2 | Context | Knowledge base and conversation history are used; no other tenant's data appears |
| C-3 | Human approval | The draft needs approval before it enters the Phase B send path |
| C-4 | Provider failure | A forced provider error shows a visible error; no fake draft appears |
| C-5 | Missing key | The button is disabled with a reason (D11); production never falls back silently |
| C-6 | Isolation | The tenant's provider keys and credits are used and metered for that tenant only |

### Phase D: Follow-up and Meeting agents

Uses simulated events and `@example.test` contacts only.

| ID | Case | Pass criteria |
|---|---|---|
| D-1 | Follow-up scheduling | Follow-up created at the right time in the contact's time zone |
| D-2 | Duplicate prevention | Re-running the trigger creates no second follow-up |
| D-3 | Workflow triggers | The workflow fires on the simulated inbound event |
| D-4 | Calendar | Availability shown as not calendar-backed until a calendar is connected (D23); with a test calendar, slots match free/busy |
| D-5 | Booking states | Proposed, then confirmed, cancelled or failed; transitions audited |
| D-6 | Approval | No invite or message sent without approval |
| D-7 | Cancellation and failure | Cancel releases the slot; a provider failure leaves a clear state |

## 4. Regression and acceptance

**Regression gate for any change:**

1. The existing Vitest suites pass.
2. Typecheck and lint pass.
3. The Playwright suites above pass at all four widths.
4. axe shows no serious or critical violations.
5. The original QA reproduction steps for the touched finding no longer reproduce, with new screenshots stored in a dated `qa/` folder.

**When a finding counts as fixed:** its acceptance criteria in `docs/PLAYWRIGHT_QA_REMEDIATION_PLAN.md` are met by a test that would fail without the fix. Where cheap, check this by reverting the fix and watching the test fail.

**When Gmail counts as connected:** A-1 to A-4 pass in a real run with your consent. Until then the status is "not connected".
