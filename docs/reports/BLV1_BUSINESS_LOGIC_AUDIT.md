# BLV-1 — Business Logic Validation Audit (NEQTRA AI)

| | |
|---|---|
| Phase | BLV-1, read-only validation. No defects were fixed. |
| Repository | `/Users/apple/.gemini/antigravity/scratch/neqtra-ai`, branch `master`, HEAD `98c98d4` |
| Audit date | 2026-12-15 |
| Verdict | **REJECT** (see §12) |
| Result | 83 dynamic scenarios run: **17 passed, 66 failed, 5 blocked** |

This audit covers the code as it stands in the working tree. That includes the 83 modified tracked files that are not yet committed (Stages 1 to G9 work). Earlier reports were not used as evidence. Every "PASS" or "FAIL" below comes from a scenario that actually ran. Statements based only on reading code are labelled **static** and kept apart in §7.3.

---

## 1. Executive summary

NEQTRA AI has broad coverage: 27 route modules, 101 Prisma models, 26 provider adapters, a workflow engine, an AI agent lifecycle and Stripe/Razorpay billing. The core happy paths work:

- leads are created in the right stage;
- tenant reads are isolated by ID;
- overlapping meetings are refused, including under concurrency;
- AI credits are reserved atomically and never go negative under concurrency;
- the credit ledger reconciles;
- identical webhook replays are deduplicated;
- the existing API suite passes 150/150 when run serially.

The business rules that sit between modules are mostly unenforced, though, and several failures reach customers, money or other tenants:

1. **Cross-tenant disclosure (CRITICAL).** Meeting and workflow-execution idempotency keys are looked up globally. If tenant B reuses a key that tenant A used, B receives A's record. Verified: B received A's meeting titled "Tenant A confidential pricing call".
2. **Emails to opted-out contacts (CRITICAL).** Once a contact unsubscribes, a pending AI draft can still be approved and sent, and a user can still email the contact by hand from the inbox. Both sends reached the provider.
3. **Silent loss of customer replies (CRITICAL).** An inbound webhook event is marked processed before the message is stored. If storing fails, the provider's retry is treated as a duplicate and the reply is lost for good. Concurrent first messages in a thread lost 2 of 4 replies in 4 of 5 runs. In the fifth run they created 3 conversations instead.
4. **Lost payments (CRITICAL).** A Stripe `invoice.paid` whose processing fails is recorded as processed anyway. Stripe's retry is ignored, so the paying customer stays on the trial or starter plan.
5. **Duplicate and unsupervised AI sends (HIGH):**
   - concurrent approvals send twice;
   - a duplicate inbound message gets two autonomous replies and two AI charges;
   - the agent keeps auto-replying after a human takes over or the conversation is closed;
   - a DRAFT agent is chosen over the ACTIVE one.
6. **The billing state machine ignores Stripe's status (HIGH):**
   - `past_due` and late `updated` events reactivate cancelled subscriptions;
   - every subscription update resets credits to the plan's monthly amount;
   - one purchase is counted twice as revenue;
   - refunds of real Stripe charges are never applied.
7. **Plans are display-only (HIGH).** Starter tenants created a second workspace, a third agent, six seat invitations and workflows without the `workflowBuilder` feature. A trial that ended 7 days earlier still worked fully.
8. **Workflow governance (HIGH):**
   - PAUSED and ARCHIVED workflows still execute;
   - delayed runs resume after the workflow is paused;
   - resumed CRM steps are skipped silently but marked COMPLETED;
   - event triggers such as `lead.created` never fire;
   - concurrent runners repeat side effects.
9. **Inbound replies never reach the AI agent (HIGH).** The AI agent only runs when something calls `/ai/process-incoming`; provider webhooks don't trigger it. The core "AI SDR answers inbound replies" loop is therefore **partial**.

There are 5 CRITICAL, 15 HIGH, 12 MEDIUM and 4 LOW findings (§7). The product is not ready for production with real customers, mailboxes or payments until at least the CRITICAL and HIGH items are fixed (§11).

---

## 2. Implemented feature inventory

Status key:

- **Implemented:** works end to end through the API.
- **Partial:** exists, but an essential part is missing or not wired up.
- **Missing:** the model or UI exists, but no backend logic does.
- **Not testable:** needs external credentials.

| Area | Feature | Status | Evidence |
|---|---|---|---|
| Tenancy | Org/workspace context, membership, suspended-org block | Implemented | `middleware/auth.ts`, `resolveTenantContext`; A-17, B-10 PASS |
| Tenancy | Per-workspace access control | Partial | Any org member can use any workspace (static) |
| CRM | Leads CRUD, bulk update, CSV import, merge, soft delete | Implemented with defects | `leads.routes.ts`; A-01…A-16 |
| CRM | Duplicate prevention | Partial | CSV import checks for duplicates; manual create does not (A-07, A-08) |
| CRM | Pipelines/stages, move-lead, won/lost | Implemented with defects | `pipelines.routes.ts`; A-16, G-03 |
| CRM | Deals (`Deal` model) | Missing | No `deal.create` anywhere (static) |
| CRM | Follow-ups (`FollowUp` model) | Missing | Nothing creates or processes FollowUp rows (static) |
| Inbox | Conversations, replies, assign, status, unread | Implemented with defects | `inbox.routes.ts`; B-01…B-10 |
| Inbox | Inbound ingestion via signed provider webhooks | Implemented with defects | `integrations.routes.ts:240`; B-04…B-09 |
| Inbox | Threading without a provider thread ID | Missing | B-06 |
| AI agent | Agents CRUD, execution modes, policy allowlist | Implemented | `ai.routes.ts` |
| AI agent | Inbound lifecycle (classify, draft, approve or auto-send) | Partial | Only runs via `/ai/process-incoming`, external API and MCP, never from provider webhooks (X-01) |
| AI agent | Human approvals | Implemented with defects | `ai.routes.ts:1574`; D-01…D-06 |
| AI agent | Human takeover / handoff | Missing | C-04, C-05 |
| AI credits | Atomic reservation, refund on failure, usage records | Implemented | `ai.runtime.ts`; C-07, C-08 PASS |
| AI credits | Unified credit ledger | Partial | Billing webhooks overwrite balances with no ledger entry (H-05) |
| Email | Outbound through provider adapters, idempotency | Implemented with defects | `lib/adapters.ts`; B-02, B-03 |
| Email | Delivery receipts (delivered/bounced) | Implemented with defects | B-09 |
| Email | Sequences (scheduler) | Partial | Sends create no `Message` row, so the idempotency lookup has nothing to match (static) |
| Meetings | Booking, overlap check, cancel, no-show, reschedule | Implemented with defects | `meetings.routes.ts`; E-01…E-12 |
| Meetings | Calendar provider sync | Missing (not testable) | No calendar provider call in the booking path (static) |
| Meetings | Timezone-aware availability | Missing | Hardcoded 09:00–17:00 UTC (E-11) |
| Workflows | Builder, versions/publish, manual/external/MCP execute, delay, approval | Implemented with defects | `workflows.routes.ts`, `engine.ts`; F-01…F-09 |
| Workflows | Event triggers (`lead.created`, `email.received`, …) | Missing | No dispatcher (F-07) |
| Analytics | Dashboard, sales, leads, revenue, AI, automation, team | Implemented with defects | `analytics.routes.ts`; G-01…G-03, H-08 |
| Billing | Stripe/Razorpay signed webhooks, dedupe | Implemented with defects | `billing.routes.ts`; H-01…H-10 |
| Billing | Checkout session creation | Not testable | Needs a Stripe/Razorpay API key |
| Plans | Limits (users, workspaces, agents, workflows, executions) and features | Missing (display only) | H-11…H-13, F-10 |
| Plans | Trial and period expiry | Missing | H-14 |
| Team | Invitations, removal with last-owner guard | Implemented with defects | A-13 |
| Integrations | 26 adapters (Gmail, Outlook, Smartlead, Instantly, Lemlist, …) | Not testable live | Real OAuth and API calls need credentials |
| Admin/Studio | Super-admin, governance, studio | Not in scope of BLV-1 | Covered by earlier security stages |
| Frontend | `apps/web` (45 page files) | Not tested | API-level audit only |

## 3. Feature-to-code map

| Feature | Routes | Core code | Models | Async |
|---|---|---|---|---|
| Leads | `POST/GET/PATCH/DELETE /api/v1/leads`, `/bulk`, `/import`, `/merge` | `modules/leads/leads.routes.ts` (merge at :471) | Lead, Contact, InternalNote, ActivityEvent | none |
| Pipelines | `/api/v1/pipelines`, `/move-lead` (:195) | `modules/pipelines/pipelines.routes.ts` | Pipeline, PipelineStage, Deal (unused) | none |
| Inbox | `/api/v1/conversations`, `/:id/messages` (:359), `/:id/assign` | `modules/inbox/inbox.routes.ts`, `lib/adapters.ts` | Conversation, Message | none |
| Inbound webhooks | `POST /api/v1/integrations/inbound/:provider/:integrationId` | `integrations.routes.ts:240` `handleInboundIntegrationWebhook` | WebhookEvent, Integration, Contact, Conversation, Message | none |
| AI lifecycle | `POST /api/v1/ai/process-incoming`, external API, MCP | `modules/ai/agent-lifecycle.service.ts` | AIAgent, AgentExecution, ApprovalRequest, AIUsageRecord | none |
| Approvals | `/api/v1/ai/approvals/:id/approve` (:1574), `/reject` (:1668) | `modules/ai/ai.routes.ts` | ApprovalRequest, ApprovalDecision, Message | none |
| AI metering | (internal) | `modules/ai/ai.runtime.ts` (`reserveAICreditsAndBudget`, `executeMeteredAICall`, `recordAIUsage`), `lib/credit-ledger.ts` | Subscription, AIUsageRecord, AdminCreditAdjustment | none |
| Sequences | `/api/v1/workflows/sequences…` | `workers/scheduler.ts` `processSingleEnrollmentStep` | Sequence, SequenceEnrollment | BullMQ + scheduler |
| Workflows | `/api/v1/workflows`, `/:id/publish`, `/:id/execute` (:827), `/worker-tick` (:655) | `modules/workflows/engine.ts`, `workers/scheduler.ts:369` | Workflow, WorkflowVersion, WorkflowExecution, WorkflowNodeExecution, WorkflowSchedule, WorkflowApproval | BullMQ `workers/queues.ts` |
| Meetings | `/api/v1/meetings`, `/availability`, `/:id/cancel`, `/no-show`, `/reschedule` | `modules/meetings/meetings.routes.ts` | Meeting, CalendarConnection (unused here) | none |
| Billing | `/api/v1/billing/webhooks/stripe` (:297), `/webhooks/razorpay` (:364), `/checkout` | `billing.routes.ts` `processVerifiedBillingEvent` | Subscription, Plan, BillingWebhookEvent, PaymentTransaction, Invoice | none |
| Plans/usage | `/api/v1/usage`, `/billing/…/usage`, `/auth/me` | `usage.routes.ts`, `billing.routes.ts:616` | Plan, Subscription | none |
| Analytics | `/api/v1/analytics/{dashboard,sales,leads,revenue,ai,automation,team}` | `analytics.routes.ts` (revenue at :426) | Lead, Invoice, PaymentTransaction, … | none |
| Team | `/api/v1/team/invitations`, `/members/:memberId` (:330) | `team.routes.ts` | OrganizationMember, TeamInvitation, ApiKey | none |

## 4. Workflow descriptions

- **Lead lifecycle.** `POST /leads` finds or creates a Contact (`workspaceId+email`, active only) and then creates a Lead in the requested stage or the first one.
  - Status is a free-text copy of the stage name.
  - `move-lead` changes the stage and syncs status. Won/Lost stages update OPEN deals.
  - Merge moves notes and activity, then soft-deletes the duplicate.
  - Delete is a soft delete.
- **Inbound email.** The provider POSTs a signed webhook (`neqtra-v1` HMAC, 300 s window).
  1. The handler dedupes on the idempotency key or body hash.
  2. It **stores the WebhookEvent with `processedAt` first**.
  3. It upserts the Contact, finds the Conversation by `externalThreadId` or creates one, stores the Message, and sets the conversation OPEN.
  4. The AI agent is **not** invoked.
- **AI agent.** `processIncomingMessageLifecycle`:
  1. picks an agent (requested, or the first by status `asc` among ACTIVE/TESTING/DRAFT);
  2. stores the inbound message;
  3. classifies it (metered);
  4. handles opt-out;
  5. generates a reply (metered);
  6. depending on mode and safety, suggests the reply, queues it for approval (`ApprovalRequest`, conversation `AWAITING_APPROVAL`) or auto-sends it (needs `send_email` in the allowlist).
- **Approvals.** Approve reads PENDING, dispatches through the adapter, then marks APPROVED, even if delivery failed. Reject marks REJECTED.
- **Outbound.** Inbox reply and approval dispatch go through `BaseChannelAdapter.sendMessage`. It checks idempotency (SENT/DELIVERED Message with the same key), picks the latest CONNECTED integration and calls the provider. The Message row is written **after** the provider call.
- **Workflows.** `execute` creates a PENDING execution, then the engine walks the graph from the trigger node for up to 40 steps.
  - A delay node parks the run (`WAITING`) with a `WorkflowSchedule` and a delayed BullMQ job.
  - `worker-tick` or the queue later resumes it **without an actor**.
  - Unknown node types are recorded as COMPLETED no-ops.
- **Billing.**
  1. The Stripe webhook is verified with `STRIPE_WEBHOOK_SECRET`.
  2. The event is deduped by event ID or payload hash.
  3. A `BillingWebhookEvent` is **created with `processedAt` before processing**.
  4. Activation-type events set ACTIVE, the plan, credits = the plan's monthly credits and period = now + 30 days, and upsert a PaymentTransaction and Invoice keyed by `obj.id`.
  5. Deleted/cancelled events set CANCELLED. Failed payments set PAST_DUE. Refunds match `obj.id`.
- **Meetings.**
  1. An idempotency lookup (global).
  2. An overlap check across the workspace.
  3. Create. Status is CONFIRMED if the client sent `externalEventId`, otherwise PROPOSED.
  4. Cancel, no-show and reschedule have no state guards.

## 5. Invariant catalogue

Each invariant was checked by the scenarios listed. ✅ means it held; ❌ means it was violated in a run.

| ID | Invariant | Scenarios | Held? |
|---|---|---|---|
| INV-T1 | A tenant never receives another tenant's records | A-17, B-10, E-06, F-06 | ❌ (E-06, F-06) |
| INV-T2 | Every stored reference (owner, stage, lead) points into the same tenant/workspace | A-02…A-06, E-07 | ❌ |
| INV-C1 | At most one active lead per contact per workspace | A-07, A-08 | ❌ |
| INV-C2 | Lead status matches its stage | A-12, A-16 | ❌ |
| INV-C3 | Dependent records follow a merge or delete | A-11, X-03 | ❌ |
| INV-C4 | Owners and assignees are current members | A-13 | ❌ |
| INV-M1 | Each send intent reaches the provider at most once | B-02, C-03, D-01, D-06 | ❌ |
| INV-M2 | No sends to opted-out contacts | D-04, X-02 | ❌ |
| INV-M3 | Every accepted inbound message is stored exactly once | B-04, B-05, B-07, B-08 | ❌ (B-07, B-08) |
| INV-M4 | Delivery status only moves forward (SENT → DELIVERED → BOUNCED is terminal) | B-09 | ❌ |
| INV-M5 | A failed send stays retryable | B-03, D-03 | ❌ |
| INV-A1 | Only ACTIVE agents handle live traffic | C-01 | ❌ |
| INV-A2 | The AI never auto-sends on human-owned or closed conversations | C-04, C-05, D-05 | ❌ |
| INV-A3 | AI failure leads to a human handoff and no charge | C-06 | ❌ (credit OK, no handoff, 500) |
| INV-K1 | Credits used = Σ `AIUsageRecord.creditsDeducted` | C-07 | ✅ |
| INV-K2 | Credits never go negative under concurrency | C-08 | ✅ |
| INV-K3 | Credit balance changes are ledgered | H-05 | ❌ |
| INV-B1 | Local subscription status follows the provider's status and order | H-03, H-04 | ❌ |
| INV-B2 | One payment yields one revenue record; refunds reverse it | H-06, H-07 | ❌ |
| INV-B3 | A billing event is marked processed only after its effects commit | H-09 | ❌ |
| INV-B4 | Replayed billing events have no effect | H-02 | ✅ |
| INV-P1 | Plan limits and features are enforced on the server | H-11…H-13, F-10 | ❌ |
| INV-P2 | Expired trials and periods lose paid access | H-14 | ❌ |
| INV-W1 | Only ACTIVE workflows run or resume | F-02, F-03, F-08 | ❌ |
| INV-W2 | A node's side effect happens once per execution | F-09 | ❌ |
| INV-W3 | A run is COMPLETED only if every node really ran | F-04, F-05, F-08 | ❌ |
| INV-S1 | One meeting per slot, even under concurrency | E-01, E-02, E-04, E-09 | ✅ |
| INV-S2 | Meetings have `end > start` and start in the future | E-03, E-05 | ❌ |
| INV-S3 | The meeting status machine is respected | E-08, E-10, E-12 | ❌ |
| INV-R1 | Monetary sums never mix currencies | G-02 | ❌ |
| INV-R2 | Closed-won revenue = Σ deal value in Won stages | G-03 | ✅ |

## 6. Methodology and environment

**Isolation.** Nothing touched shared or production data.

- **Database:** a dedicated Postgres database `neqtra_ai_blv1_test` on the local `neqtra-postgres` container (port 5433). It was created for this audit, migrated with `prisma migrate deploy` (all 13 migrations) and seeded with `prisma/seed.ts` (plans, providers, tools, roles). The only drift from `schema.prisma` is cosmetic (`updatedAt` defaults, one index name).
- **Redis:** database index 7 on the local `neqtra-redis` container. It was empty before the audit.
- **Secrets:** Stripe and inbound webhook secrets were test-only values set in the probe environment. No real provider, LLM, calendar or payment API was called. `OPENAI/GEMINI/ANTHROPIC` keys were blank and `OLLAMA_BASE_URL` pointed at a dead local port.
- **Data:** every tenant, user and record was created by the probes with `@neqtra-test.com` or `@x.io` addresses. Probe tenants are deleted after each file runs.

**Harness.** Vitest + supertest against the real Express app (`createApp()` from `apps/api/src/app.ts`), with the real Prisma client, real middleware and real route code. It lives **outside the repository**, in `/private/tmp/claude-501/s/360137078697/scratchpad/blv1-probes/` (`probes/*.test.ts`, `vitest.config.ts`), with `node_modules` symlinked to the repo's. Only two external boundaries are replaced, both in-process:

- `getProviderAdapter()` for the SMARTLEAD provider returns a fake that counts each `sendMessage`, adds 150 ms of latency and can be told to fail with a 503.
- `getAIEngine()` and `resolveProviderRuntimeConfig()` return a deterministic classifier and reply generator. The metering code (`executeMeteredAICall`, `recordAIUsage`) stays real.

**Techniques:**

- API-level integration tests;
- concurrency (3–15 parallel identical requests);
- failure injection: a one-shot rejection of `prisma.message.create`; `prisma.$transaction` throwing; the provider returning 503; the AI engine throwing;
- retry and idempotency replays;
- out-of-order events;
- invalid state transitions;
- cross-module chains.

**How a result is recorded.** Each scenario asserts the business invariant and logs a line `[BLV1] <id> <module> PASS|FAIL :: <observed values>`. The Vitest test itself always passes so that every scenario runs, and the PASS/FAIL in that line is the result. The counts in §7 and §8 come from one consolidated run of all six probe files (`blv1-final.log`: 6 files, 83 scenarios, 17 PASS, 66 FAIL). Before that run, the concurrency scenarios B-02, B-07 and D-01 were also repeated 3 more times; the results are given in §8.

**To reproduce:**

```
cd apps/api
set -a; . <scratchpad>/blv1.env; set +a
npx vitest run --root <scratchpad>/blv1-probes
```

`blv1.env` holds `DATABASE_URL` for `neqtra_ai_blv1_test` and `REDIS_URL=redis://localhost:6379/7`. The scratchpad is temporary, so the probe sources should be copied somewhere durable if they are to be kept as regression tests.

**Existing suite (baseline):**

| Run | Files | Tests |
|---|---|---|
| Serial (`--no-file-parallelism`) | 23/23 pass | 150/150 pass |
| Parallel | 7/23 fail | 8 fail, 137 pass, 5 skipped |

The parallel failures were six HTTP 500s on aggregate endpoints, one `ACTIVE` vs `STOPPED_OPT_OUT` assertion and one undefined subscription. All test files share one database. G-01 (15 concurrent dashboard requests) did **not** reproduce the 500s, so they are recorded as unresolved interference between test files, not as a product defect.

## 7. Results and reproducible defects

### 7.1 Test matrix

| Module | Scenarios | Passed | Failed | Blocked | Coverage |
|---|---|---|---|---|---|
| A. CRM / leads / team | 17 | 4 | 13 | 0 | create, owner/stage validation, duplicates, merge, delete, status, pagination, CSV, lost reason, isolation, member removal |
| B. Unified inbox (incl. inbound webhooks) | 8 | 2 | 6 | 0 | closed replies, idempotent send, replay, retry envelope, threading, concurrency, failure injection, assignment |
| C. AI sales agent | 6 | 0 | 6 | 1 (real LLM quality) | agent selection, replay, duplicate inbound, takeover, closed conversation, AI outage |
| C. Approvals | 6 | 0 | 6 | 0 | concurrent approve, approve/reject race, failed delivery, opt-out, closed, stale drafts |
| D. Email delivery | 2 | 0 | 2 | 1 (real Gmail/Outlook send) | retry after failure, out-of-order receipts |
| E. Meetings | 12 | 4 | 8 | 1 (calendar sync) | overlap, concurrency, intervals, past, tenant scoping, state machine, timezone |
| F. Workflows | 9 | 1 | 8 | 0 | happy path, paused/archived, unknown nodes, cycles, tenant key, triggers, delayed resume, concurrent runner |
| G. Pipeline / analytics | 4 | 2 | 2 | 0 | dashboard load, mixed currency, won revenue, outstanding invoices |
| H. Plans / subscriptions | 5 | 0 | 5 | 0 | workspaces, agents, seats, workflowBuilder feature, trial expiry |
| H. Billing webhooks | 9 | 2 | 7 | 1 (Stripe checkout API) | activation, replay, past_due, ordering, credit reset, double revenue, refunds, failure, unknown org |
| I. AI credits | 2 | 2 | 0 | 0 | ledger reconciliation, concurrency floor |
| J. Integrations | (in B and D) | — | — | 1 (real OAuth connect/refresh) | signed inbound ingress tested through B-04…B-09 |
| Cross-module | 3 | 0 | 3 | 0 | webhook→agent, unsubscribe→manual send, lead delete→meetings |
| **Total** | **83** | **17** | **66** | **5** | |

The 5 blocked scenarios need external credentials and were not run (§10).

### 7.2 Verified defects

Severity scale:

- **CRITICAL:** cross-tenant disclosure, a compliance breach, or silent loss of customer data or money.
- **HIGH:** wrong customer-facing behaviour, revenue loss, or a core feature that doesn't work.
- **MEDIUM:** a data-integrity or UX defect with a workaround.
- **LOW:** cosmetic, or an edge case with little impact.

"Probe" means the scenario ID in the harness. "Coverage" means whether the existing 23-file suite exercises the case.

---

#### BLV1-001 — CRITICAL — Meetings: idempotency key leaks another tenant's meeting

- **Repro (E-06):**
  1. Tenant A books a meeting titled "Tenant A confidential pricing call" with `idempotencyKey=K`.
  2. Tenant B posts `/api/v1/meetings` with the same `K`.
- **Expected:** B gets a new meeting, or a key scoped to B.
- **Actual:** HTTP 200 with A's meeting row, including its title, organization ID, lead ID and times.
- **Files:** `modules/meetings/meetings.routes.ts:124-131`. `findUnique({ where: { idempotencyKey } })` has no organization filter, and the unique constraint is global.
- **DB impact:** none written. It's a read leak, and B also never gets the booking it asked for.
- **Business impact:** cross-tenant data disclosure. Keys are client-chosen, so anyone who guesses or reuses common keys can read other tenants' meetings.
- **Coverage:** existing tests use unique keys inside one tenant only.
- **Remediation:** scope the key per tenant (`@@unique([organizationId, idempotencyKey])`) and filter the lookup by organization.
- **Regression test:** two tenants, same key: B gets 201 and its own row; A's row is unchanged.

#### BLV1-002 — CRITICAL — Workflows: execution idempotency key returns another tenant's execution

- **Repro (F-06):**
  1. Tenant A executes a workflow with `idempotencyKey=K`.
  2. Tenant B executes its own workflow with `K`.
- **Expected:** B's own execution.
- **Actual:** HTTP 200 with A's execution row (`organizationId = A`).
- **Files:** `modules/workflows/workflows.routes.ts:850` (global `findUnique`).
- **DB impact:** B's workflow never runs.
- **Business impact:** cross-tenant disclosure of the execution row (status, IDs, timing). In this run `triggerData` happened not to contain A's marker, but the row is A's. B's automation also silently doesn't run.
- **Coverage:** none across tenants.
- **Remediation:** as for BLV1-001: a per-organization unique key and a scoped lookup.
- **Regression test:** two tenants, same key: B gets 201 with its own organization ID.

#### BLV1-003 — CRITICAL — Emails reach contacts who have opted out

- **Repro (D-04):**
  1. An APPROVAL_REQUIRED agent queues a draft.
  2. The contact is then set `optedOut=true`.
  3. A user approves the draft.
- **Repro (X-02):**
  1. The contact replies "Please remove me from your list"; the lifecycle marks them `optedOut=true`.
  2. A user posts a manual reply to the same conversation.
- **Expected:** both sends are refused.
- **Actual:**
  - D-04: approve returns 200 and the provider received 1 send.
  - X-02: the manual send returns 201 and the provider received 1 send.
- **Files:**
  - `modules/ai/ai.routes.ts:1574` (approve): no opt-out recheck.
  - `modules/inbox/inbox.routes.ts:359`: no opt-out check.
  - `lib/adapters.ts` `sendMessage`: no central suppression.
  - The lifecycle checks opt-out only for auto-send (`agent-lifecycle.service.ts:398`).
- **DB impact:** OUTBOUND Message rows to suppressed contacts.
- **Business impact:** breaches CAN-SPAM, GDPR and PECR unsubscribe obligations; risks sender reputation and provider suspension.
- **Coverage:** existing opt-out tests cover the lifecycle and sequences, not approval or manual sends.
- **Remediation:** enforce suppression in `BaseChannelAdapter.sendMessage`, the one choke point for all outbound sends. Return a typed `RECIPIENT_OPTED_OUT` failure. Also re-check before dispatching an approval.
- **Regression test:** opted-out contact means approve, manual reply, sequence step and autonomous send all reach the provider 0 times.

#### BLV1-004 — CRITICAL — Inbound customer replies are silently lost or split

- **Repro (B-08, failure injection):**
  1. `prisma.message.create` rejects once.
  2. A signed inbound reply is posted.
  3. The provider retries the same request.
- **Repro (B-07, concurrency):** four different replies with the same new `thread_id` are posted at once.
- **Expected:**
  - B-08: the event is not marked processed, and the retry stores the message.
  - B-07: one conversation holding 4 messages.
- **Actual:**
  - B-08: the first request returns 500, but the WebhookEvent was already saved with `processedAt` set and `error=null`. The retry returns 200 with `duplicate:true`. **0 messages stored; the reply is lost for good.**
  - B-07: in 4 of 5 runs, 2 or 3 requests returned 500 and **only 2 of 4 messages were stored**, although all 4 events were marked processed. Provider retries are deduped, so those messages never arrive. In 1 of 5 runs there were no errors but **3 separate conversations** for one thread.
- **Files:** `modules/integrations/integrations.routes.ts:240-516`:
  - the event is created with `processedAt` (`:359`) before ingestion, outside any transaction;
  - the conversation is looked up and then created, with no unique `(workspaceId, externalThreadId)`.
- **DB impact:** orphaned "processed" events with no message; duplicate conversations.
- **Business impact:** sales replies from prospects disappear without trace, and nobody is alerted.
- **Coverage:** existing tests cover the happy path and identical replay only.
- **Remediation:**
  - run event + contact + conversation + message in one transaction, or set `processedAt` only after commit and record `error` on failure;
  - add a unique `(workspaceId, channel, externalThreadId)` on Conversation and upsert;
  - if an event already exists without a message, allow reprocessing.
- **Regression test:**
  - inject a failure, retry, expect 1 message;
  - 4 parallel first messages in one thread, expect 1 conversation and 4 messages.

#### BLV1-005 — CRITICAL — Billing: a paid event that fails processing is lost for good

- **Repro (H-09):**
  1. `prisma.$transaction` throws once.
  2. A signed Stripe `invoice.paid` (growth) is posted.
  3. Stripe retries the same event.
- **Expected:** the first attempt returns 5xx and the event stays unprocessed; the retry activates growth.
- **Actual:** the first attempt returns 500, but the retry returns 200 with `duplicate:true`. The subscription stays **TRIALING/starter**.
- **Files:** `modules/billing/billing.routes.ts:53-90`. `billingWebhookEvent.create({ processedAt: new Date() })` runs before and outside the processing transaction.
- **DB impact:** the event is recorded as processed with no effect.
- **Business impact:** a customer pays and doesn't get the plan; support load and churn follow. The same pattern applies to cancellations and refunds.
- **Coverage:** none.
- **Remediation:** insert the event row inside the same transaction as its effects, or set `processedAt` after commit and let rows with `processedAt IS NULL` be reprocessed.
- **Regression test:** inject a failure, retry, expect ACTIVE/growth and exactly one PaymentTransaction.

#### BLV1-006 — HIGH — Concurrent replies with one idempotency key send three times

- **Repro (B-02):** three parallel `POST /conversations/:id/messages` with the same `idempotencyKey`.
- **Expected:** 1 provider send.
- **Actual:** **3 provider sends.** HTTP 201, 500, 500. 1 Message row; the other two hit P2002 after sending. Reproduced in 4 of 4 runs.
- **Files:**
  - `inbox.routes.ts:394-400`: check-then-act;
  - `lib/adapters.ts:142`: idempotency only finds SENT/DELIVERED rows, and the Message is written after the provider call.
- **DB impact:** 1 row for 3 real emails, so the record doesn't match reality.
- **Business impact:** duplicate emails to prospects. Clients that retry on timeout trigger this.
- **Coverage:** idempotency is tested sequentially only.
- **Remediation:** claim the key before sending (insert a PENDING Message with the unique key and treat P2002 as a duplicate), then call the provider, then update the status.
- **Regression test:** N parallel requests with the same key give exactly 1 provider send and 1 row.

#### BLV1-007 — HIGH — Approvals: double-send on concurrent approve; approve/reject race records both

- **Repro (D-01):** two reviewers approve the same pending draft at once.
- **Actual (D-01):** **2 provider sends** (200 and 500).
- **Repro (D-02):** approve and, 30 ms later, reject.
- **Actual (D-02):** both return 200. 1 email was sent. The final status is APPROVED, but the decisions table holds **REJECTED + APPROVED**.
- **Expected:** exactly one decision wins; the loser gets 409; at most one send.
- **Files:** `modules/ai/ai.routes.ts:1574-1720`. Status is read as PENDING, then dispatched, then updated, with no conditional claim.
- **DB impact:** contradictory audit trail (a REJECTED decision on a sent email).
- **Business impact:** duplicate emails; an audit trail that misstates what the reviewer did.
- **Coverage:** single-reviewer approve/reject only.
- **Remediation:** claim with `updateMany({ where: { id, status: 'PENDING' }, data: { status: 'PROCESSING' } })`; if count is 0, return 409; dispatch only after a successful claim.
- **Regression test:** parallel approve×2 and approve+reject give 1 send, 1 decision and a 409 for the loser.

#### BLV1-008 — HIGH — A duplicate inbound message gets two autonomous AI replies and two AI charges

- **Repro (C-03):** the same `process-incoming` payload (no `externalMessageId`) is delivered twice to an AUTONOMOUS agent.
- **Expected:** one reply, one charge.
- **Actual:** both `SENT_AUTONOMOUSLY`; **2 provider sends, 2 AI calls**.
- **Files:** `agent-lifecycle.service.ts`: no inbound dedupe without `externalMessageId`; no idempotency key on metered calls.
- **DB impact:** duplicate inbound rows, executions and usage records.
- **Business impact:** prospects get duplicate AI emails; tenants are charged twice.
- **Coverage:** none.
- **Remediation:** derive a dedupe key (hash of thread + sender + body + time bucket) when no message ID is given; pass an idempotency key to the metered calls.
- **Regression test:** a duplicate inbound gives 1 send and 1 usage record.

#### BLV1-009 — HIGH — The AI keeps auto-sending after a human takeover or into closed conversations

- **Repro (C-04):** a conversation is assigned to a human ("Human takeover") and the contact writes again.
- **Actual (C-04):** `SENT_AUTONOMOUSLY`, 1 send.
- **Repro (C-05):** the conversation is CLOSED and the contact writes again.
- **Actual (C-05):** `SENT_AUTONOMOUSLY`, 1 send; the conversation is **reopened** (WAITING_FOR_CUSTOMER).
- **Expected:** the agent drafts for approval or stays silent when a human owns the conversation or it's closed.
- **Files:** `agent-lifecycle.service.ts`: `assignedToId` and `status` are never checked before auto-send.
- **DB impact:** the closed status is overwritten.
- **Business impact:** the AI talks over sales reps and keeps writing to closed accounts.
- **Coverage:** none.
- **Remediation:** gate auto-send on `assignedToId == null` and status not in CLOSED/ARCHIVED; downgrade those cases to APPROVAL_REQUIRED.
- **Regression test:** assigned or closed conversation gives 0 autonomous sends.

#### BLV1-010 — HIGH — A DRAFT agent handles live traffic instead of the ACTIVE agent

- **Repro (C-01):** create an ACTIVE agent, then a DRAFT agent, then call `process-incoming` with no `agentId`.
- **Expected:** the ACTIVE agent handles it.
- **Actual:** **the DRAFT agent** handled it.
- **Files:** `agent-lifecycle.service.ts`: candidates `status in [ACTIVE, TESTING, DRAFT]`, `orderBy: { status: 'asc' }`. The Postgres enum order is DRAFT < TESTING < ACTIVE.
- **Business impact:** unfinished agents answer real prospects.
- **Coverage:** none.
- **Remediation:** only ACTIVE agents handle live traffic. TESTING is opt-in per request. Order explicitly.
- **Regression test:** ACTIVE + DRAFT present, so ACTIVE is chosen. Only DRAFT present, so no agent runs.

#### BLV1-011 — HIGH — Provider webhooks never reach the AI agent

- **Repro (X-01):** with ACTIVE agents present, post a signed inbound reply ("Interested, what does it cost?").
- **Expected:** an AgentExecution and a draft or reply.
- **Actual:** 0 executions, 0 AI calls.
- **Files:** `integrations.routes.ts:240-516` does not call `processIncomingMessageLifecycle`. Nothing else dispatches events (no `realtimeBus` subscribers).
- **Business impact:** the headline "AI SDR replies to inbound" flow only works if the customer calls `/ai/process-incoming` themselves.
- **Coverage:** none.
- **Remediation:** after the message is stored, enqueue the lifecycle (a BullMQ job keyed by message ID).
- **Regression test:** an inbound webhook produces one execution.

#### BLV1-012 — HIGH — Failed sends can't be retried

- **Repro (B-03):** provider 503, then a retry with the same `idempotencyKey`.
- **Actual (B-03):** the retry returns **HTTP 200** with the old `FAILED` record and 0 provider calls.
- **Repro (D-03):** approve while the provider is down.
- **Actual (D-03):** 200 `delivered:false`, the approval becomes **APPROVED**, 0 outbound rows, and approving again returns 404.
- **Expected:** a failed send stays retryable; the approval stays PENDING or becomes FAILED with a retry option.
- **Files:** `inbox.routes.ts:394-400` (returns any row with the key); `ai.routes.ts:1574` (marks APPROVED regardless of delivery).
- **Business impact:** replies the user believes were sent never go out, and the conversation stays in AWAITING_APPROVAL.
- **Coverage:** none.
- **Remediation:** treat FAILED rows as retryable in the idempotency lookup; mark the approval APPROVED only on delivery, otherwise DELIVERY_FAILED with a retry endpoint.
- **Regression test:** fail then retry gives 1 send and SENT status.

#### BLV1-013 — HIGH — Billing: the subscription status ignores Stripe's status and event order

- **Repro (H-03):** local status PAST_DUE, then `customer.subscription.updated` with `status: past_due`.
- **Actual (H-03):** becomes **ACTIVE**.
- **Repro (H-04):** `customer.subscription.deleted` then a late `customer.subscription.updated` (`active`).
- **Actual (H-04):** goes CANCELLED, then back to **ACTIVE**.
- **Expected:** the local status mirrors `object.status`; events older than the stored state are ignored.
- **Files:** `billing.routes.ts:~110-160`: every activation-type event sets `status: 'ACTIVE'` and `currentPeriodEnd = now + 30d`.
- **Business impact:** customers who haven't paid keep paid access; cancelled subscriptions come back to life.
- **Coverage:** none (`subscription.updated` is not in any test).
- **Remediation:** map Stripe status to the local status; store `event.created` or `current_period_end` from the payload and ignore older events; use the provider's period dates.
- **Regression test:** past_due stays PAST_DUE; deleted followed by a stale update stays CANCELLED.

#### BLV1-014 — HIGH — Revenue is double counted and refunds never apply

- **Repro (H-06):** `checkout.session.completed` ($99) and `invoice.paid` ($99) for one purchase.
- **Actual (H-06):** 2 PAID transactions; `cashCollectedCents = 19800`.
- **Repro (H-07):** a real-shape `charge.refunded` (`id: ch_…`, `invoice: in_…`).
- **Actual (H-07):** the invoice stays **PAID** and cash collected stays 9900.
- **Repro (G-02):** 100 USD + 100 INR transactions.
- **Actual (G-02):** `cashCollectedCents = 20000`, with no currency field.
- **Files:**
  - `billing.routes.ts`: transaction and invoice keyed by `obj.id` (session ID vs invoice ID);
  - refunds match `obj.id`, a charge ID that never matches;
  - `analytics.routes.ts:426-470`: sums across currencies.
- **Business impact:** financial reports overstate revenue and ignore refunds.
- **Coverage:** `continuation-80pct.test.ts:418` tests `charge.refunded` with `id: pi_…`, an ID that matches the stored payment, so it passes on a fixture shaped unlike real Stripe events.
- **Remediation:**
  - record revenue only from `invoice.paid`;
  - refunds resolve through `charge.invoice` or `payment_intent` and support partial amounts;
  - group sums by currency.
- **Regression test:** checkout + invoice gives one transaction; a refund marks it REFUNDED; mixed currencies are reported per currency.

#### BLV1-015 — HIGH — Plan limits, features and trial expiry are not enforced

- **Repro (H-11):** a starter tenant creates a second workspace. Actual: 201 (2 workspaces; limit is 1).
- **Repro (H-12):** creates a third agent. Actual: 201 (limit is 2).
- **Repro (H-13):** sends 6 seat invitations. Actual: all 201 (limit is 5). No seat check was found at accept time either (static).
- **Repro (F-10):** creates a workflow on starter, whose `workflowBuilder` feature is false. Actual: 201.
- **Repro (H-14):** sets `currentPeriodEnd` 7 days in the past on a TRIALING subscription. Actual: lead create 201, usage 200, status still TRIALING.
- **Files:** no checks in `workspaces.routes.ts:72`, `ai.routes.ts` (agents), `team.routes.ts:235`, `workflows.routes.ts:564`. Nothing compares `currentPeriodEnd`. Limits are read only in `usage.routes.ts`, `billing.routes.ts:616` and `/auth/me`.
- **Business impact:** paid tiers can't be enforced; trials never end.
- **Coverage:** none (`maxWorkspaces` and `maxAgents` appear in no test).
- **Remediation:** a `requirePlanLimit(resource)` / `requireFeature(flag)` middleware that counts inside the creating transaction, plus a scheduled job that moves expired trials and periods to GRACE_PERIOD and then PAUSED.
- **Regression test:** at limit+1 the API returns 402/403; an expired trial blocks paid features.

#### BLV1-016 — HIGH — Billing webhooks overwrite credit balances without a ledger entry

- **Repro (H-05):** the balance is 3000 after a ledgered grant; a metadata-only `customer.subscription.updated` arrives.
- **Expected:** the balance is unchanged (credits reset only at period renewal, and every change is ledgered).
- **Actual:** the balance becomes **10000**.
- **Files:** `billing.routes.ts:128-147` (`creditsReset = targetPlan.monthlyAiCredits` on every activation-type event).
- **Business impact:** free credit top-ups on any subscription edit; admin grants or debits are wiped; balances can't be audited.
- **Coverage:** none.
- **Remediation:** reset credits only on `invoice.paid` for a new period, through `applyLedgeredCreditChange`.
- **Regression test:** an update event leaves the balance unchanged; a renewal writes an AdminCreditAdjustment.

#### BLV1-017 — HIGH — PAUSED/ARCHIVED workflows still run; resumed steps are silently skipped but marked COMPLETED

- **Repro (F-02, F-03):** pause or archive a workflow, then execute it. Actual: 201 COMPLETED.
- **Repro (F-08):**
  1. A workflow runs trigger → delay → `crm_add_note`.
  2. The run parks at the delay.
  3. The workflow is PAUSED.
  4. The schedule becomes due and `worker-tick` runs.
- **Actual (F-08):**
  - the run **resumed**;
  - the note node was recorded **COMPLETED**, but no note was written;
  - the execution became COMPLETED.

  Cause: the scheduler resumes without an `actorId` (`workers/scheduler.ts:369-372`), and `crm_add_note` then skips with the misleading reason "No leadId in trigger payload" (`engine.ts:176-182`).
- **Expected:** paused or archived workflows neither start nor resume; skipped steps are visible as SKIPPED or FAILED.
- **Files:** `workflows.routes.ts:827` (no status check); `engine.ts` (no status check per step); `workers/scheduler.ts:369`.
- **Business impact:** pausing a broken automation doesn't stop it, and parts of the automation silently do nothing.
- **Coverage:** none (`PAUSED` and `worker-tick` appear in no test).
- **Remediation:** check `workflow.status === 'ACTIVE'` on execute and on every resume; store the actor on the execution; give skipped nodes a SKIPPED status.
- **Regression test:** pause before resume means the post-delay node doesn't run; a resumed `crm_add_note` writes the note.

#### BLV1-018 — HIGH — Workflow event triggers never fire

- **Repro (F-07):** a published workflow with `triggerType=lead.created`; create a lead and wait 1.5 s.
- **Expected:** one execution.
- **Actual:** 0 executions.
- **Files:** there is no subscriber or dispatcher for domain events. Workflows run only via manual, external or MCP `execute`.
- **Business impact:** the template triggers (`lead.created`, `email.received`, …) shown in the builder do nothing.
- **Coverage:** none.
- **Remediation:** an event dispatcher (outbox table plus a BullMQ consumer) that matches active workflows by `triggerType`.
- **Regression test:** create a lead, expect one execution per matching active workflow.

#### BLV1-019 — HIGH — Cross-tenant and cross-workspace references are accepted

- **Repro:**
  - A-02: create a lead with `ownerId` = a user of tenant B.
  - A-03: PATCH a lead with that `ownerId`.
  - A-04: bulk update with that `ownerId`.
  - A-05: create a lead with `stageId` from tenant B.
  - A-06: PATCH a lead to a stage in another workspace of the same org.
  - E-07: book a meeting with tenant B's `leadId`.
- **Expected:** 400/404 for every reference outside the tenant or workspace.
- **Actual:** all accepted (201/200). The rows now point into another tenant. In A-05, the stored `stageId` and the joined stage in the response are tenant B's row.
- **Files:** `leads.routes.ts:33,46` (no membership or stage-scope check; stage checked by org only); `meetings.routes.ts:105` (`leadId` not validated).
- **DB impact:** foreign keys across tenants; a foreign tenant's users appear as owners.
- **Business impact:** integrity break and a disclosure path (A-05 returns tenant B's stage row; owner joins could expose B's user details, though A-02 returned no owner email in this run).
- **Coverage:** none.
- **Remediation:** validate every incoming ID against `organizationId` and `workspaceId` (a shared `assertInTenant` helper); owners must be current members.
- **Regression test:** each foreign ID gives 400/404 and no row change.

#### BLV1-020 — HIGH — An AI outage gives a 500 and no human handoff

- **Repro (C-06):** the AI engine throws during `process-incoming`.
- **Expected:** the inbound message is stored, the credit is refunded, and the conversation is routed to a human (approval or WAITING_FOR_TEAM).
- **Actual:** 500. The inbound message was stored and the credit was refunded (good). The conversation stayed **OPEN**, with no approval and no notification.
- **Files:** `agent-lifecycle.service.ts` (no fallback branch).
- **Business impact:** during provider outages, replies wait unnoticed in the inbox.
- **Coverage:** none.
- **Remediation:** catch AI failures, create an escalation (approval or notification), and return 202 with `outcome: ESCALATED`.
- **Regression test:** an AI failure gives 2xx, an escalation record, and credits unchanged.

#### BLV1-021 — MEDIUM — Concurrent runs of one execution repeat its side effects

- **Repro (F-09):** call `executeWorkflowRun` 3× in parallel for the same execution. Actual: **3 notes** written. Expected: 1.
- **Files:** `engine.ts:50-68` (sets RUNNING unconditionally, no claim).
- **Impact:** duplicate CRM writes and notifications when a queue retry overlaps a recovery tick.
- **Coverage:** none.
- **Remediation:** a conditional claim (`updateMany where status in [PENDING, WAITING]`) plus per-node idempotency.
- **Regression test:** 3 parallel runs give 1 note.

#### BLV1-022 — MEDIUM — Invalid workflow graphs are accepted and reported COMPLETED

- **Repro (F-04):** a node type `send_sms_to_ceo` is saved and runs as **COMPLETED** (`{executed:true}` at `engine.ts:342`).
- **Repro (F-05):** a cycle is saved; after the 40-step cap (`engine.ts:85-88`) the run is **COMPLETED**, with 1 note written.
- **Expected:** rejected at save, or FAILED at run.
- **Files:** `workflows.routes.ts:27-48` (`definitionSchema` has no node-type, edge or cycle validation).
- **Impact:** users believe automations ran that did nothing.
- **Coverage:** none.
- **Remediation:** validate node types against the registry; check edges point at existing nodes; reject cycles without a delay or approval; mark a run that hits the step cap as FAILED.
- **Regression test:** an unknown type or a cycle gives 400 on save.

#### BLV1-023 — MEDIUM — The meeting state machine and validation are missing

| Probe | Request | Result |
|---|---|---|
| E-03 | `endTime < startTime` | 201 |
| E-05 | start 2 days in the past | 201 |
| E-08 | reschedule a CANCELLED meeting | 200, status RESCHEDULED |
| E-12 | no-show on a meeting days in the future | 200, status NO_SHOW |
| E-10 | client-supplied `externalEventId`, no calendar connection | **CONFIRMED** |

- **Expected:** 400 or 409 for each.
- **Files:** `meetings.routes.ts:105-188` (create; status from `externalEventId` near `:164`), `:212` (no-show), `:244` (reschedule).
- **Impact:** a wrong calendar and false "confirmed" meetings in analytics.
- **Coverage:** none.
- **Remediation:** zod refine `end > start`; require a future start; an explicit transition table; CONFIRMED only after a calendar provider acknowledges the event.
- **Regression test:** each invalid transition is refused.

#### BLV1-024 — MEDIUM — Availability ignores the workspace timezone

- **Repro (E-11):** workspace timezone `Asia/Kolkata`.
- **Expected:** the first slot at 03:30Z (09:00 IST).
- **Actual:** 09:00Z (14:30 IST).
- **Files:** `meetings.routes.ts:64` (hardcoded `T09:00:00.000Z`).
- **Impact:** wrong slots offered to prospects outside UTC.
- **Remediation:** use the existing `lib/timezone.ts` helpers (`nextBusinessHourUtc`).
- **Regression test:** an IST workspace starts at 03:30Z.

#### BLV1-025 — MEDIUM — Duplicate leads for the same contact

- **Repro (A-07):** two sequential creates with the same email give **2 active leads**.
- **Repro (A-08):** 6 parallel creates give 1 contact but **6 leads**.
- **Files:** `leads.routes.ts` `POST /` (CSV import dedupes; manual create doesn't).
- **Impact:** split history and inflated pipeline counts.
- **Remediation:** return 409 with the existing lead, or upsert; add a partial unique index on active leads per contact.
- **Regression test:** parallel creates give 1 lead.

#### BLV1-026 — MEDIUM — Re-creating a lead after its contact was soft-deleted gives a 500

- **Repro (A-09):** soft-delete the contact, then POST a lead with the same email. Actual: **500** (P2002 on `(workspaceId, email)`).
- **Files:** `leads.routes.ts` (finds a contact with `deletedAt: null`, but the unique index includes deleted rows).
- **Impact:** that email can never be re-added.
- **Remediation:** restore the soft-deleted contact, or use a partial unique index.
- **Regression test:** soft delete then create gives 201.

#### BLV1-027 — MEDIUM — Merge and delete leave dependent records behind

- **Repro (A-11):** merge B into A. B's meeting **stays on the deleted lead B**.
- **Repro (X-03):** delete a lead with a future meeting. The meeting stays **PROPOSED**.
- **Files:** `leads.routes.ts:471` (merge moves only notes and activity); the delete handler does a soft delete only.
- **Impact:** meetings, conversations and tags for merged or deleted leads go missing or stay live.
- **Remediation:** move meetings, conversations, tags, follow-ups and deals in the merge transaction; cancel future meetings on delete.
- **Regression test:** after a merge, all children are on the primary lead.

#### BLV1-028 — MEDIUM — Lead status and stage drift apart; Lost needs no reason

- **Repro (A-12):** bulk status "Closed Won" leaves the stage at "New" (isWon=false), so the lead is absent from won revenue.
- **Repro (A-16):** `move-lead` to the Lost stage with no `lostReason` returns 200.
- **Files:** `leads.routes.ts` (bulk, PATCH), `pipelines.routes.ts:195`.
- **Remediation:** derive status from the stage (or the reverse) in one place; require a lost reason.
- **Regression test:** a status change moves the stage; Lost without a reason gives 400.

#### BLV1-029 — MEDIUM — A removed member keeps leads and conversations

- **Repro (A-13):** remove a member who owns a lead. The membership is gone (0 rows) but `lead.ownerId` is still the removed user.
- **Files:** `team.routes.ts:330`.
- **Impact:** orphaned work that nobody in the org follows up.
- **Remediation:** reassign to the remover or a chosen member, or unassign, in the same transaction.
- **Regression test:** after removal, no lead or conversation references the user.

#### BLV1-030 — MEDIUM — Inbox state and ordering defects

- **B-01:** a manual reply to a CLOSED conversation is sent and the conversation reopens to WAITING_FOR_CUSTOMER, with no confirmation or guard.
- **B-05:** a provider retry with a different envelope but the same `message_id` returns **500** (P2002 on `(conversationId, externalMessageId)`) instead of 200 duplicate, so the provider keeps retrying.
- **B-06:** two replies from one contact without a thread ID create **2 conversations**.
- **B-09:** a late "delivered" receipt overwrites "bounced" (final status DELIVERED).
- **C-02:** a lifecycle replay with the same `externalMessageId` returns **500**, after incrementing `unreadCount` (1 → 2).
- **Files:** `inbox.routes.ts:359`; `integrations.routes.ts:240-516`; `agent-lifecycle.service.ts`.
- **Remediation:**
  - treat P2002 on the message ID as a duplicate;
  - thread on `(contact, channel, open conversation)` when there's no thread ID;
  - make delivery status move forward only;
  - do the dedupe check before any state change.
- **Regression tests:** one per bullet.

#### BLV1-031 — MEDIUM — Stale or closed approvals can still be sent

- **Repro (D-06):** two inbound messages in one thread produce 2 pending drafts; both approved, so **2 sends**.
- **Repro (D-05):** approving after the conversation was CLOSED still sends and reopens the conversation.
- **Files:** `ai.routes.ts:1574`.
- **Remediation:** supersede older pending drafts when a newer one is created; re-check the conversation status at approval.
- **Regression test:** the second draft supersedes the first, and the first returns 409.

#### BLV1-032 — MEDIUM — Billing events for unknown organizations are silently accepted

- **Repro (H-10):** a signed `invoice.paid` with a random `organizationId`. Actual: 201 `duplicate:false` and nothing else.
- **Files:** `billing.routes.ts:~95-110`.
- **Impact:** payments with bad metadata vanish without an alert.
- **Remediation:** store the event as UNMATCHED and alert operations.
- **Regression test:** an unknown org produces an unmatched record.

#### BLV1-033 — LOW — CSV import splits quoted commas

- **Repro (A-15):** `"Acme, Inc"` is stored as `Acme`.
- **Files:** `leads.routes.ts` (naive `split(',')`).
- **Remediation:** an RFC 4180 parser (the repo has no CSV dependency; this is a small parser).

#### BLV1-034 — LOW — Refunded invoices are counted as outstanding

- **Repro (H-08):** a REFUNDED invoice gives `outstandingInvoicesCents = 4900`.
- **Files:** `analytics.routes.ts:457` (`status !== 'PAID'`).
- **Remediation:** count only OPEN or PAST_DUE invoices.

#### BLV1-035 — LOW — Opposite concurrent merges deadlock

- **Repro (A-10):** merging A→B and B→A at once. The invariant held (1 active lead), but one request returned **500** with Postgres `40P01 deadlock detected`.
- **Remediation:** lock both leads in a fixed ID order, then return 409.

#### BLV1-036 — LOW — Pagination may repeat rows (intermittent)

- **Repro (A-14):** paging 19 leads 3 at a time showed 1 duplicate (18 unique) in 1 of 2 runs and passed in the final run.
- **Likely cause:** ordering by a non-unique timestamp.
- **Remediation:** add `id` as a tie-breaker to `orderBy`.
- Counted as PASS in the matrix because it passed in the final run.

### 7.3 Suspected risks (static only, not verified)

| ID | Risk | Location | Why not verified |
|---|---|---|---|
| S-01 | The USD budget check is check-then-act, so concurrent calls can overshoot `monthlyBudgetUsd` | `ai.runtime.ts` `reserveAICreditsAndBudget` | No budget-capped provider was configured in the probes |
| S-02 | If `recordAIUsage` throws after the AI call, the credit is consumed with no usage record | `ai.runtime.ts` | Needs a fault between two internal calls; not injected |
| S-03 | Sequence steps send with key `seq_<enr>_step_<n>` but create no Message, so the adapter dedupe never matches, sequence emails are missing from the inbox, and a crash after the claim strands the enrollment (`nextRunAt=null`) | `workers/scheduler.ts` `processSingleEnrollmentStep` | The scheduler loop was not driven |
| S-04 | `request_approval` re-entry creates a new approval each time | `engine.ts:296+` | Not exercised |
| S-05 | The engine's catch block marks FAILED without rethrowing, so no BullMQ retry | `engine.ts` | Inspection only |
| S-06 | MRR uses the monthly price for yearly plans | `analytics.routes.ts:455`, `admin.routes.ts:267` | No yearly plan seeded |
| S-07 | `FollowUp` and `Deal` models are unused | grep | Feature absence, see §2 |
| S-08 | Any org member can access every workspace | `resolveTenantContext` | Design choice to confirm with the product owner |
| S-09 | Razorpay webhook path: same event-before-processing pattern as Stripe | `billing.routes.ts:364` | Not run (time); same code path `processVerifiedBillingEvent` |
| S-10 | Parallel existing-suite 500s on aggregate endpoints | 6 tests | Not reproduced with 15 concurrent dashboard calls (G-01) |

## 8. Concurrency and failure results

| Scenario | Parallelism / fault | Result | Runs |
|---|---|---|---|
| E-02 same meeting slot | 6 parallel | ✅ exactly 1 created, 5×409 | final run (plus 1 earlier) |
| C-08 credits floor | 10 parallel, balance 3 | ✅ 3 ok, 7×402, balance 0 | final run (plus 1 earlier) |
| C-07 ledger | 8 parallel | ✅ used 8 = Σ deducted 8, 8 rows | final run (plus 1 earlier) |
| A-08 same-email lead | 6 parallel | ❌ 6 leads | final run (plus 1 earlier) |
| A-10 opposite merges | 2 parallel | ⚠️ invariant held, 1×500 deadlock | final run (plus 1 earlier) |
| B-02 same-key reply | 3 parallel | ❌ 3 provider sends | 4/4 runs |
| B-07 new-thread inbound | 4 parallel | ❌ 2 of 4 messages lost (4 runs) or 3 conversations (1 run) | 5/5 runs violated |
| D-01 double approve | 2 parallel | ❌ 2 sends | 4/4 runs |
| D-02 approve vs reject | 2 staggered 30 ms | ❌ both accepted, REJECTED+APPROVED recorded | final run |
| F-09 same execution | 3 parallel | ❌ 3 side effects | final run (plus 1 earlier) |
| G-01 dashboard | 15 parallel | ✅ no 5xx | final run |
| B-08 DB failure on message insert | injected | ❌ event marked processed, message lost | final run (plus 1 earlier) |
| H-09 DB failure in billing transaction | injected | ❌ event marked processed, plan never applied | final run |
| B-03 / D-03 provider 503 | injected | ❌ not retryable | final run (plus 1 earlier) |
| C-06 AI provider outage | injected | ⚠️ credit refunded ✅; 500, no handoff ❌ | final run (plus 1 earlier) |

## 9. Cross-module scenarios

| ID | Chain | Result |
|---|---|---|
| X-01 | Provider webhook → inbox → AI agent | ❌ The chain breaks after the inbox; the agent is never invoked (BLV1-011) |
| X-02 | Unsubscribe via AI → manual inbox send | ❌ Opt-out stored, manual send still delivered (BLV1-003) |
| X-03 | Lead with meeting → lead deleted | ❌ Meeting stays PROPOSED (BLV1-027) |
| G-03 | Lead → move to Won stage → revenue analytics | ✅ 3000 = 3000 |
| H-01 → H-05 | Checkout → plan/credits → subscription edit | ✅ activation; ❌ credits reset on edit (BLV1-016) |
| A-12 → G-03 | Bulk status "Closed Won" → revenue | ❌ The lead is not counted, because the stage is unchanged (BLV1-028) |
| C-01 → D-* | Inbound → agent selection → approval → send | ❌ Wrong agent; approval races; sends despite opt-out or closure |

## 10. Coverage gaps

**Blocked (need external credentials; stopped as the brief requires):**

1. Real outbound sends through Gmail or Outlook (OAuth tokens, token refresh, 401/403 → ERROR state).
2. Real LLM classification and reply quality, grounding and safety flags.
3. Calendar provider sync (Google/Microsoft) for meetings.
4. Stripe Checkout session creation (`/billing/checkout`) against the Stripe API.
5. Live OAuth connect and refresh flows for the 26 adapters.

**Not tested (in scope but not run in BLV-1):**

- Razorpay webhooks;
- the sequence scheduler loop (S-03);
- `request_approval` workflow nodes and the approve/reject resume;
- external API (`/api/external/v1`) and MCP variants of the same flows (they call the same lifecycle and execute code, so the same defects are expected);
- knowledge base / RAG;
- notifications and reports;
- admin, studio and governance (covered by earlier security stages);
- the whole frontend (`apps/web`);
- load beyond 15 concurrent requests;
- multi-instance deployment (several API processes);
- BullMQ worker processes (no worker was started; delayed jobs were driven through `worker-tick`);
- DST edge cases.

**Gaps in the existing test suite:**

- no cross-tenant idempotency tests;
- no concurrency tests for sends or approvals;
- no failure-injection tests for webhooks;
- no plan-limit tests;
- no workflow status tests;
- the refund test uses an ID shape real Stripe never sends (BLV1-014).

## 11. Prioritized remediation roadmap

Each step should land with the regression tests named in §7.2, written so they fail before the fix.

1. **P0, before any real tenant (CRITICAL):**
   - BLV1-001, -002: scope idempotency keys per tenant (schema migration plus lookups);
   - BLV1-003: central suppression in `BaseChannelAdapter.sendMessage`;
   - BLV1-004, -005: commit an event and its effects together (inbound webhook and billing); thread uniqueness.
2. **P1, before real mailboxes or the AI going live:**
   - BLV1-006, -007, -008, -031: claim before send (Message PENDING row; conditional approval claim; inbound dedupe key);
   - BLV1-009, -010, -020: agent gating (ACTIVE only, human takeover, closed state, AI-failure escalation);
   - BLV1-011: enqueue the lifecycle from inbound webhooks;
   - BLV1-012: retryable failed sends and approvals.
3. **P1, before charging customers:**
   - BLV1-013, -014, -016, -032: billing state machine from provider status and order; single revenue source; refund matching; ledgered credit resets;
   - BLV1-015: plan-limit and feature middleware plus a trial/period expiry job.
4. **P2, automation integrity:**
   - BLV1-017, -018, -021, -022: workflow status gates, actor persistence, an event dispatcher, execution claims, graph validation.
5. **P2, data integrity:**
   - BLV1-019: tenant-scoped reference validation helper;
   - BLV1-023, -024: meeting state machine and timezone;
   - BLV1-025 … -030: lead duplicates, soft-delete restore, merge/delete cascades, status-from-stage, member offboarding, inbox ordering.
6. **P3:** BLV1-033 … -036, then S-01 … S-10 verification, then the blocked tests with sandbox credentials (Stripe test mode, Google/Microsoft test tenants).

## 12. Production-readiness assessment

**Verdict: REJECT.**

The tenancy guards on reads by ID, the AI credit reservation and ledger, the meeting overlap protection and webhook replay dedupe are sound. The defects that remain sit where the product makes promises:

- not leaking one customer's data to another;
- honouring unsubscribes;
- never losing a prospect's reply or a payment;
- not double-emailing prospects;
- enforcing what customers pay for.

Five CRITICAL defects were verified dynamically, and several of the HIGH ones disable headline features: webhook → AI agent, workflow triggers and plan tiers. The CRITICAL group is a contained set of changes (tenant-scoped keys, one outbound suppression point, transactional event processing), so moving to ACCEPT WITH REMEDIATION is realistic after P0 and P1 plus their regression tests.

### Git status before and after

- **Before** (recorded at audit start; full list in `<scratchpad>/neqtra-git-before.txt`):
  - branch `master...origin/master`, HEAD `98c98d4`;
  - 240 porcelain lines: 83 modified tracked files (13,446 insertions, 2,756 deletions) plus untracked report and other files;
  - nothing staged.
- **During:** re-checked before writing this report. Identical to the starting state.
- **After:** identical to the starting state except for one new untracked file, `BLV1_BUSINESS_LOGIC_AUDIT.md` (this report).
  - No code, schema, migration or test files were changed.
  - Nothing was staged, committed, stashed, reset or cleaned.

**Resources left in place** (nothing was deleted):

- Postgres database `neqtra_ai_blv1_test` (probe tenants are removed after each run; seed data remains);
- Redis database index 7 (15 keys at the end: BullMQ queue metadata and delayed workflow jobs queued by the existing suite and the workflow probes; no worker consumes them);
- the probe harness and logs in the session scratchpad.
