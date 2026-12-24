# G10.2: Outbox Reliability Remediation

Date: 2026-12-15. This report builds on `G10_1_OUTBOX_MIGRATION_READINESS_REPORT.md`, using the G10 working tree as it stands now. Nothing was staged, committed, pushed or deployed. No migration was applied to any existing database. `OUTBOUND_OUTBOX_ENABLED` is not set in `.env` or `apps/api/.env` (0 matches); tests set it only inside their own processes.

## Read this first: one design consequence

The brief requires two things that together decide the design:
- **Legacy and outbox share one durable idempotency boundary** (Decision 3).
- **The legacy path persists its intent before dispatch** (Decision 2).

The only boundary that can serve both is the `OutboundDelivery` table. So **every send now goes through it, whatever the flag says**, and the migration becomes a prerequisite for this code.

| Area | Consequence |
|---|---|
| Deployment order | Migrate first, then deploy the code. The migration is additive and safe under the old code (§6). |
| Database without the table | Sends fail closed with **503 `OUTBOUND_MIGRATION_REQUIRED`** and nothing reaches a provider. Health reports `outbound.tableReady:false`. The worker tick keeps running, and sequence steps wait (measured, §7 N1). |
| **Your dev API** | Its `tsx watch` process reloaded this code. Its database, `neqtra_ai`, has no table, so **sending replies from the dev app now returns 503** until you approve applying the migration to dev. Inbound sync, drafts and the rest are unaffected. I did not apply it. |
| What the flag still controls | One thing: whether an uncertain outcome is written to `Message.deliveryStatus` as `UNKNOWN` (which needs every replica on the G10 Prisma client) or as `FAILED` + `failureCode: PROVIDER_OUTCOME_UNKNOWN`. Delivery, dedupe, recovery and reconciliation behave the same in both states. The flag can be retired once every replica runs this code. |

## Verdict for review

Every requested decision is implemented, and every verification below was actually run:

| Check | Result |
|---|---|
| API suite, legacy mode | 256/256 |
| API suite, outbox mode | 256/256 |
| Integrations | 151/151 |
| Web | 19/19 |
| Typecheck and build, all 7 workspaces | clean |
| Pool exhaustion | fixed: pool size 5, 50 concurrent sends, 50×201 |

Open items for you: §10.

---

## 1. Exact files changed (this round)

| File | Change (lines added / removed vs the G10 version) |
|---|---|
| `packages/database/prisma/schema.prisma` | `OutboundDelivery.idempotencyScope String`; unique `(organizationId, idempotencyScope, idempotencyKey)` replaces `(organizationId, idempotencyKey)` |
| `packages/database/prisma/proposed-migrations/20261215120000_g10_outbound_delivery/migration.sql` | Regenerated (§2). The previous version is kept at `/private/tmp/claude-501/s/360137078697/scratchpad/g10-migration.previous.sql` |
| `apps/api/src/modules/messaging/outbox.service.ts` | +366 / −217. Covers: reserve → call → record; fencing token; DB clock; contention retry; per-item recovery; table readiness; scoped keys and payload hash; audited, idempotent reconciliation; approval-withdrawn guard; closed conversations never reopened |
| `apps/api/src/modules/messaging/human-send.ts` | +10 / −107. The legacy locked send is deleted; a single path remains, with a scoped key and a payload-hash conflict check |
| `apps/api/src/modules/messaging/outbox.routes.ts` | +10 / −8. Flag gate replaced with a migration-readiness gate; `resend` option; `replayed` in the response |
| `apps/api/src/modules/ai/reply-policy.ts` | +22 / −124. The legacy `FOR UPDATE` transaction is deleted. Approvals stay held on unknown outcomes in every flag state. A claim is released after an exception only if nothing was dispatched |
| `apps/api/src/workers/scheduler.ts` | +67 / −63. The legacy send branch is deleted. Claim marker records the mode. Recovery runs regardless of the flag. Per-item isolation for recovery, stuck-step recovery and due steps |
| `apps/api/src/app.ts` | +4. Health now includes `outbound: { tableReady, unknownStatusEnabled }` |
| `apps/api/src/lib/adapters.ts` | +2 / −1. A rate-limited 403 never marks the integration `ERROR` |
| `packages/integrations/src/core/http.ts` | +4 / −2. `ProviderHttpError` can carry a throttle on a non-429 status |
| `packages/integrations/src/providers/gmail.ts` | +25 / −2. Reads the 403 `reason`; `gmailErrorReason` |
| `packages/integrations/src/providers/tier-adapters.ts` | +59 / −13. Lemlist uses the documented request fields, sender resolution, contact lookup and success check |
| `apps/api/src/g10-outbound-reliability.test.ts` | +317 / −24. All suites now run in both flag states, plus 14 new G10.2 tests |
| `apps/api/src/ai-reply-business-logic.test.ts` | 4 race tests updated to the new ordering (§3.3) |
| `apps/api/src/p0-remediation.test.ts` | +4 / −3. The lemlist fixture now uses the documented `{ok, contactId}` response and sender fields |
| `packages/integrations/src/provider-send-matrix.test.ts` | Lemlist fixture now has sender fields; success body now has `ok: true` |
| `packages/integrations/src/provider-contracts.test.ts` | **New** (133 lines): lemlist and Gmail contract tests over a recording fake transport |

Backups of every edited G10 file: `/private/tmp/claude-501/s/360137078697/scratchpad/g10-pre-g102/`.

---

## 2. Revised migration SQL (proposed, not applied)

The change from G10.1 is one column and one unique index:

```diff
+    "idempotencyScope" TEXT NOT NULL,
-CREATE UNIQUE INDEX "OutboundDelivery_organizationId_idempotencyKey_key" ON "OutboundDelivery"("organizationId", "idempotencyKey");
+CREATE UNIQUE INDEX "OutboundDelivery_organizationId_idempotencyScope_idempotenc_key" ON "OutboundDelivery"("organizationId", "idempotencyScope", "idempotencyKey");
```

Prisma truncated the index name to Postgres's 63-character limit. The full SQL:

```sql
-- CreateEnum
CREATE TYPE "OutboundDeliveryState" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN');

-- AlterEnum
ALTER TYPE "MessageDeliveryStatus" ADD VALUE 'UNKNOWN';

-- CreateTable
CREATE TABLE "OutboundDelivery" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "idempotencyScope" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "conversationId" UUID,
    "contactId" UUID NOT NULL,
    "approvalRequestId" UUID,
    "enrollmentId" UUID,
    "senderUserId" UUID,
    "messageId" UUID,
    "channel" TEXT NOT NULL,
    "recipientAddress" TEXT NOT NULL,
    "subject" TEXT,
    "bodyText" TEXT NOT NULL,
    "bodyHtml" TEXT,
    "threadId" TEXT,
    "state" "OutboundDeliveryState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "dispatchStartedAt" TIMESTAMP(3),
    "providerName" TEXT,
    "providerMessageId" TEXT,
    "providerAcceptedAt" TIMESTAMP(3),
    "providerHttpStatus" INTEGER,
    "failureCode" TEXT,
    "lastError" TEXT,
    "metadata" JSONB,
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" UUID,
    "reconciliationEvidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutboundDelivery_messageId_key" ON "OutboundDelivery"("messageId");

-- CreateIndex
CREATE INDEX "OutboundDelivery_state_leaseExpiresAt_idx" ON "OutboundDelivery"("state", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_state_updatedAt_idx" ON "OutboundDelivery"("state", "updatedAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_organizationId_state_idx" ON "OutboundDelivery"("organizationId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundDelivery_organizationId_idempotencyScope_idempotenc_key" ON "OutboundDelivery"("organizationId", "idempotencyScope", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Line-by-line notes for every other statement are unchanged from G10.1 §1.2.

Verification:

| Check | Result |
|---|---|
| Regenerated from the pre-G10 schema snapshot | `prisma migrate diff`, then `prisma validate`; `prisma generate` run |
| Applied only to a **new disposable DB** | `neqtra_ai_g10_2_test`, a template clone of `neqtra_ai_blv1_test` |
| Schema drift against that DB | **0 lines on G10 objects**. The remaining 3 `updatedAt DROP DEFAULT` statements are identical to the drift already present in the untouched BLV1 DB |
| Single transaction on PG 17.12 | `BEGIN; <migration>; ROLLBACK;` exits 0 |
| Existing DBs | `neqtra_ai` (dev) and `neqtra_ai_blv1_test` still have no `OutboundDelivery` table |

---

## 3. Design

### 3.1 Workspace-scoped idempotency (Decision 1)

- **PostgreSQL NULL behaviour, measured.** A unique index over a nullable workspace column accepts duplicate `(1, NULL, 'a')` rows: it inserted 2 rows (PG 17.12, temp table, rolled back). `NULLS NOT DISTINCT` needs PG 15+ and Prisma 6.19 cannot declare it. So the scope is an explicit **NOT NULL text** column: the caller's workspace id, or the literal `'org'` for organization-level callers.

Who sets which scope:

| Caller | Scope |
|---|---|
| Inbox and external API | `req.tenant.workspaceId` / `apiKeyContext.workspaceId`, or `'org'` |
| AI replies and approvals | The conversation's workspace |
| Sequence steps | The enrollment's workspace |

Internal keys (`approval:<id>`, `lifecycle_<draftId>`, `seq:<enr>:step:<n>`) embed globally unique ids.

**Payload conflicts.** Client keys carry a SHA-256 hash of `[conversationId, bodyText, bodyHtml, attachments]` in `metadata.payloadHash`. The hash is compared **after** the insert race is settled. G10 compared before the insert, which let two concurrent different payloads both pass. Same scope, same key, different payload → **409**, nothing sent.

Measured (tests):

| Case | Result |
|---|---|
| Same key in two workspaces of one org | 201 and 201, 2 sends |
| Same key, same workspace, different text | 409 |
| Org-level caller | Its own `'org'` scope, deduplicated within it |
| Two concurrent requests, one key, different bodies | `[201, 409]`, 1 send |
| Different orgs | Isolated (G10 test `keys are tenant-scoped`) |

### 3.2 Transaction boundary: reserve → call → record (Decision 2)

1. **Claim.** One conditional `UPDATE … WHERE state='PENDING' RETURNING attempts`, on the **database clock**: `leaseExpiresAt = now() AT TIME ZONE 'UTC' + 5 min`. The returned `attempts` is the **fencing token**. The lease (300 s) exceeds the slowest bounded provider path (lemlist about 146 s); there is no renewal (§10).
2. **Reserve.** A short transaction:
   - `lock_timeout 3s`; maxWait 5 s, timeout 15 s.
   - Lock order: `OutboundDelivery` → `Conversation` → `Contact` → `WorkflowEnrollment`, all `FOR NO KEY UPDATE`.
   - Fence check (`PROCESSING`, own `leaseOwner`, own token, not yet dispatched), then every guard: deleted contact, closed, takeover, opt-out, approval still approved, enrollment active, latest conversation not closed.
   - Writes `dispatchStartedAt`, then commits. **This commit is the send decision.**
3. **Provider call.** No transaction, no row lock, no pooled connection held. Only the adapter's own short lookups run.
4. **Record.**
   - Accepted: evidence is written on its own, fenced by **token** (`attempts = token AND state <> 'SENT'`), then a short finalize transaction runs.
   - Refused or unknown: one short transaction, fenced by **state + owner + token**. A worker that lost its lease never overwrites what recovery or a person decided; this is logged as `outbox.stale_worker_result_ignored`.
   - An older attempt's acceptance arriving after a newer claim is appended to `metadata.lateEvidence` and logged at error level as `outbox.late_provider_acceptance`. It is never applied.

**Contention.** `withContentionRetry` retries deadlocks, serialization failures, lock timeouts and pool or transaction-start timeouts at most 3 times, with jittered backoff (100–450 ms), and logs `outbox.db_contention_retry`. Nothing else is retried.

### 3.3 Races with business-state changes (explicit)

- A close, opt-out or takeover that **commits before the reserve** blocks the send.
- One that **commits after it** no longer waits for the provider, and does not recall a message that is already in flight.
- Recording that message:
  - never reopens a closed conversation (finalize updates the status only when it is not CLOSED, RESOLVED or ARCHIVED);
  - never changes the assignee;
  - the next send is refused by the guards.

Six existing tests asserted the old behaviour, where the close or takeover waited for the provider; they now assert this ordering. Four are in `ai-reply-business-logic.test.ts`. Two are in G2, which now asserts `closedAt < sendFinishedAt`, status stays `CLOSED`, next send 409, 1 send.

### 3.4 Shared boundary across flag states (Decision 3)

| Transition | Measured |
|---|---|
| Legacy send then outbox retry, same key | 201 then 200, **1 send** |
| Outbox send then legacy retry, same key | 201 then 200, **1 send** |
| Different instances, different flag states | Same table and same key, so the same result (both rows above run in one process with the flag switched) |
| Worker restart during the transition: killed after the provider call with the flag on, restarted with it off | The tick moves the row to UNKNOWN; **1 send** |
| Flag switched off while processing | Recovery and reconciliation do not depend on the flag (the previous row and probe M3) |
| Unknown delivery during the transition | Held. A retry with the same key gets 202 and no resend. Reconcile works with the flag off (200) |
| Approval retry during the transition | The approval stays `APPROVED`; approving again → 404; 1 send |
| Step claimed by pre-outbox code (marker without `via outbox`) | Held as `DELIVERY_UNKNOWN`, never re-run (`skipped`, 0 sends) |

### 3.5 Stuck-work recovery (Decision 4)

- **Independent of the flag.** Recovery, orphan dispatch and the reconcile endpoints are gated only on the table existing.
- **Never resends uncertain work.**

  | Expired lease state | Goes to |
  |---|---|
  | Provider evidence recorded | SENT |
  | Never dispatched | PENDING |
  | Dispatched, no evidence | UNKNOWN |

- **Orphan PENDING rows are dispatched by the tick**, not abandoned. They go through the same guards. An approval released after its request died is blocked with `BLOCKED_APPROVAL_WITHDRAWN`, so the sweeper never sends a reply that is no longer approved. Measured: 0 sends after two ticks, then 1 send after re-approval.
- **Approval claims.** If a send throws, the claim is released only when nothing was dispatched.

### 3.6 Worker resilience (Decision 5)

- **Recovery.** One short transaction per row, `FOR NO KEY UPDATE SKIP LOCKED`, with error handling per item (`counts.failed`, `outbox.recovery_item_failed`).
- **Tick.** Outbox recovery, stuck-step recovery and **each due sequence step** each have their own error handling. Before, one throwing step aborted the tick.
- **Measured:**
  - A row locked by a live transaction was skipped in under 3 s, and the rest of the batch still recovered (`skipped:1`).
  - A row that fails to finalize every time counted `failed:1` without stopping the others.
  - Probe C5: the tick no longer throws, and the unrelated due enrollment advanced to step 1 (before: not processed).
- **Bounds.** Recovery takes ≤ 100 rows and orphans ≤ 50 per tick, processed sequentially. Contention retries ≤ 3. No other loops.

### 3.7 Evidence and reconciliation (Decision 6)

| Requirement | Implementation | Measured |
|---|---|---|
| Evidence never overwritten by a weaker state | Token-fenced evidence. A stale refused or unknown result is ignored | Lost-lease acceptance still ends SENT with 1 message. A stale "refused" leaves recovery's UNKNOWN |
| No NOT_SENT against provider evidence | 409 `DELIVERY_HAS_PROVIDER_EVIDENCE`. Reopening also requires `providerAcceptedAt IS NULL` | 409; no audit row |
| Idempotent | The same decision repeated → 200 `replayed:true` | `[200, 200, 409]` for SENT, SENT, NOT_SENT |
| Immutable audit | `AuditLog` row in the **same transaction**: actor, org, `resourceId` = delivery id, `details` {workspaceId, previousState, newState, outcome, evidence, providerMessageId, resend, enrollmentId, approvalRequestId, at}, plus `createdAt`. No code path updates or deletes AuditLog rows | Exactly 1 row, fields asserted |
| No unauthorised or cross-tenant access | Unchanged: `inbox:approve`, org- and workspace-scoped lookup | Other org 404; other workspace 404; SALES_REP 403; no auth 401 (probe R3) |

### 3.8 Sequence safety (Decision 7)

- UNKNOWN holds the enrollment as `DELIVERY_UNKNOWN`, and nothing re-runs it.
- Reconcile SENT resumes the enrollment; the step's key returns SENT and the sequence advances with no resend.
- **Reconcile NOT_SENT stops the enrollment** (`STOPPED_DELIVERY_NOT_SENT`) unless the person passes **`resend: true`**. Measured: without it, 0 sends; with it, exactly 1. Before: an automatic resend.
- Unsubscribe, pause and cancellation are re-checked in the reserve (`BLOCKED_ENROLLMENT_INACTIVE`; G10 tests "paused between claim and send" and "opt-out enforced").
- Crash cases (G10 tests, both flag states):
  - killed after the provider call → UNKNOWN → reconcile → continues, 1 send;
  - outbox claim marker aged → safe re-run;
  - legacy marker → held.

---

## 4. Connection-pool measurements (fake provider, 2 s latency; probe `k-g10-1-pool.test.ts`)

| Pool | Concurrent sends | Flag | G10.1 (before) | G10.2 (after) |
|---|---|---|---|---|
| 5 | 10 | on | 10×500, 0 sends, ~10 s | **10×201, 10 sends, 2.13 s** |
| 5 | 10 | off | 10×500, 0 sends, ~10 s | **10×201, 10 sends, 2.14 s** |
| 29 | 10 | on / off | 10×201, 2.1 s | 10×201, 2.10 s / 2.11 s |
| 5 | **50** | on | not measured | **50×201, 50 sends, 2.42 s** |
| 5 | **50** | off | not measured | **50×201, 50 sends, 2.43 s** |
| Close during a 2 s send | — | on / off | waited 1.75 s | **waited 17–26 ms** |

A provider slower than the old 60 s transaction timeout (62 s fake, probe C6) now completes directly as SENT with 1 message. Before, the transaction expired mid-send and recovery had to finish it.

---

## 5. Provider adapter evidence (Decision 8)

**Gmail.** Per Google's "Resolve errors" guide (fetched in G10.1), 403 `rateLimitExceeded` and `userRateLimitExceeded` are throttles to retry with backoff, and 403 `dailyLimitExceeded` is a quota.
- `sendGmailMessage` now parses the full error body (before truncating it) for `error.errors[].reason` or ErrorInfo `details[].reason`.
- `adapters.ts` disconnects only on 401 and on a 403 that is not rate-limited.

| Gmail 403 reason | Classification |
|---|---|
| `rateLimitExceeded`, `userRateLimitExceeded` | rateLimited, retryable |
| `dailyLimitExceeded` | rateLimited, not retryable |
| Any other reason | Unchanged: a permission failure |

Tests:
- Integrations: 403 `rateLimitExceeded` and `userRateLimitExceeded` → rateLimited, retryable, never unknown. `dailyLimitExceeded` → rateLimited, not retryable. `insufficientPermissions` → not rateLimited. Reason parsing for both shapes and for non-JSON bodies.
- API: a throttled 403 → HTTP 429 and the integration stays `CONNECTED`; a permission 403 → 502 and `ERROR`.

**lemlist.** Field names are verified against these pages, read this round:
- [Send Email](https://developer.lemlist.com/api-reference/endpoints/inbox/send-email): required `sendUserId`, `sendUserEmail`, `sendUserMailboxId`, `message`, and `contactId` or `leadId`. Success is `{ ok: true, contactId }` with no message id. `sendUserEmail` must be an address of the mailbox, otherwise 400 "Alias not found".
- [List Senders](https://developer.lemlist.com/api-reference/endpoints/senders/list-senders): `GET /api/senders` → `data.senders[].userId` (`usr_…`), `channels[]` with `type:'email'`, `id` (mailbox `usm_…`), `label` (address), `aliases`.
- [Get Contact](https://developer.lemlist.com/api-reference/endpoints/contacts/get-contact): `GET /api/contacts/{idOrEmail}` → `_id` (`ctc_…`).

The old adapter sent neither sender field and looked contacts up with the wrong call: `/api/leads/{email}` without the mandatory `?version=v2`, which returns an array. Now:
- **Sender values.** Integration credentials `sendUserId`, `sendUserMailboxId` and `sendUserEmail` win. Otherwise `GET /api/senders` is read and a mailbox is used only when unambiguous: the one whose address or alias is the From address, or the only email mailbox. Anything else is a non-retryable configuration error and **no POST is made**. Nothing is guessed.
- **Contact lookup.** Uses `GET /api/contacts/{email}` → `_id`, with a 10 s timeout.
- **Success check.** Only `ok: true` counts as success. A 2xx without it is an unknown outcome. `externalMessageId` is undefined because none is returned.

Contract tests (recording fake transport) cover:
- the exact POST body;
- Basic auth;
- single-mailbox resolution;
- alias match;
- the ambiguous case (no POST);
- a 2xx without `ok` (unknown);
- 400 "Alias not found" (refusal).

---

## 6. PostgreSQL compatibility (Decision 9)

- **Actual production version: cannot be established from the repository.** It has no deployment manifests: no compose, Dockerfile, Terraform, Render, Fly or Railway files. Production credentials are not in the repo, and I did not look for them elsewhere.
- **Documented target:**
  - `DEPLOYMENT.md:6` says "PostgreSQL `15+`".
  - `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md:13` and `PRODUCTION_DEPLOYMENT_RUNBOOK.md:4,10` say "Managed PostgreSQL 16/17".
  - The local container is 17.12.
- **Minimum for this migration: PostgreSQL 12.** `ALTER TYPE … ADD VALUE` runs inside Prisma's migration transaction from PG 12 on, and nothing in the migration uses the new value in the same transaction. Nothing else is version-sensitive: the design avoids `NULLS NOT DISTINCT` (PG 15+).
- The documented target (15+) is above the minimum, so **no alternative migration was prepared**. If production turns out to be older than 12, split `ALTER TYPE "MessageDeliveryStatus" ADD VALUE 'UNKNOWN'` into its own earlier migration folder. As a single statement, it then runs outside a transaction block.
- **Deployment order (changed by this design):**
  1. Back up.
  2. Apply the migration (old code ignores it).
  3. Deploy this code with the flag off on all replicas; health must show `tableReady:true` everywhere.
  4. Optionally set the flag once every replica runs this code, so `Message.deliveryStatus` can store `UNKNOWN`.

  Rollback: redeploy the old code. The table can stay; old code never reads it. Resolve UNKNOWN rows through the reconcile endpoint first, because old code has no other view of them.

---

## 7. Full test results (all run this round, disposable DBs, fake providers, no real email)

| Suite | Result |
|---|---|
| API full suite, legacy mode (flag unset), `neqtra_ai_g10_2_test`, `--no-file-parallelism` | 25 files, **256 passed**, 0 failed. Includes `stage1-3a-security`, `stage3`, G9, admin RBAC, `p0-remediation`, `ai-reply-business-logic` and the rest of the security regressions |
| API full suite, outbox mode (flag true), same DB | 25 files, **256 passed**, 0 failed |
| `g10-outbound-reliability.test.ts` (37 G10 + 14 G10.2), both states | 51/51 each (the full-suite runs above include it) |
| Integrations | **151/151** (141 + 10 new contract tests) |
| Web | **19/19** |
| `tsc --noEmit`, all 7 workspaces (ai-engine, api, web, database, integrations, shared, types) | clean |
| `npm run build`, all 7 workspaces | clean |
| Readiness probes `j-g10-1-readiness.test.ts` (flag on) | 12/13 assertions pass; see the note below |
| Pool probes `k-g10-1-pool.test.ts` | §4 |
| No-table probe `l-g10-2-no-table.test.ts` (BLV1 DB, no table) | send 503 `OUTBOUND_MIGRATION_REQUIRED`; list 503; health 200 with `tableReady:false`; tick does not throw; step `deferred`; **0 provider calls** |

Readiness probe results, per finding:

| Probe | Result |
|---|---|
| C1 multi-worker | 10 × 1 send, 1 row |
| C2 concurrent recovery | `{sent:2, requeued:2, unknown:2}`, 0 sends |
| C3 stale-worker fencing | 1 send |
| C5 lock wait during the tick | tick survives; unrelated step processed |
| C6 provider slower than the old 60 s timeout | SENT directly |
| R1 reconciliation rules | 200/409/409/409 |
| R2 NOT_SENT against evidence | now **409** |
| R3 isolation | unchanged; **1 audit row** now |
| M1 legacy marker | held, 0 sends |
| M2 key across a flag switch | **1 send** each way |
| M3 flag switched off | approval held, list **200**, stuck row → **UNKNOWN** |
| M4 sequence NOT_SENT | **no automatic resend** |

**C4's assertion is obsolete by design.** It assumed recovery waits on the live worker's row locks. Now none are held. With an artificially advanced clock, recovery marked the row UNKNOWN mid-call, and the live worker's token-fenced acceptance then completed it as **SENT, 1 send**. That is the correct outcome. In real time it needs a call longer than the 5-minute lease.

R3's second line ("ws2=422") is a probe setup gap: the second workspace had no connected integration. The repo test covers that case with an integration: 201 and 201.

Disposable databases used:
- **`neqtra_ai_g10_2_test`** (new this round): a template clone of BLV1 with the revised migration.
- `neqtra_ai_g10_1_txcheck`: used for the rolled-back dry run and the NULL demonstration.

Nothing was deleted.

---

## 8. Remaining risks

1. **Dev sending is down until the migration is applied to `neqtra_ai`.** This is the design consequence above, and it needs your approval.
2. **No lease renewal.** Safety relies on the 300 s lease exceeding the bounded provider path (about 146 s worst case, lemlist). An adapter change that removes its timeouts would break that bound. If a call ever outlives the lease, the row goes UNKNOWN, and token-fenced acceptance still completes it as SENT (C4).
3. **The in-flight send is not recalled** by a close, opt-out or takeover that commits after the reserve (§3.3). This is deliberate, and the same as a message already handed to a mail server.
4. **Late acceptance from a superseded attempt.** If a person reconciles NOT_SENT and the delivery is re-sent, a stale acceptance can mean two copies. The stale one is recorded in `metadata.lateEvidence` and logged at error level; it cannot be prevented, because no provider offers idempotency.
5. **A row that fails to finalize every time** is retried every tick (logged as `failed`), with no poison cap.
6. **Message idempotency.** Pre-G10 code keyed Messages by the raw client key. During a rolling deploy from pre-G10 code, a client retry that lands on an old replica after a new one sent can duplicate. Keep the old/new overlap short, or drain before switching.
7. **Gmail.** Classification relies on the 403 body carrying a `reason`. A 403 without a parsable reason is still treated as a permission failure.
8. **lemlist** was not tested live; the contract comes from the docs. Teams with several mailboxes must set the three sender fields on the integration (the error says so). There is no UI for those fields yet.
9. **The workflow engine (`executeWorkflowRun`) was not re-audited** for its own outbound actions. The send paths covered are manual, external API, AI autonomous, approval and sequence steps.

## 9. Not done (out of scope or not approved)

- Migrations: none applied to dev, BLV1 or any non-disposable DB.
- Commits, pushes, deploys: none.
- Flag: not enabled anywhere outside test processes.
- Reconciliation UI: the G10.1 §4.1 proposal is not built.
- Lemlist sender-settings UI: not built.

## 10. Decisions needed

1. Approve applying the revised migration to the **dev** database (`neqtra_ai`) so dev sending works again, or tell me to restore a table-free fallback for dev.
2. Confirm the production PostgreSQL version (≥ 12 needed; the docs say 16/17).
3. Review §3.3: the reserve commit is the point where a send is decided, and closes or opt-outs after it do not recall in-flight messages.

Stopping for review. Nothing is committed.
