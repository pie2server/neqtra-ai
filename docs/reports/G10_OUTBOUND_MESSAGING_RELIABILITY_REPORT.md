# G10: Outbound Messaging Reliability

Date: 2026-12-15. Nothing is committed, staged or deployed. The proposed migration was not applied to the development, BLV1 test or any other existing database (see §3.3).

## Verdict: CONDITIONAL ACCEPT. Not production-ready until the migration is applied and the outbox flag is turned on.

With `OUTBOUND_OUTBOX_ENABLED=true` and the proposed migration applied, every outbound path behaves as follows:
- it writes a durable delivery intent before calling the provider;
- it dedupes on a tenant-scoped key;
- it re-checks consent, closure, takeover and enrollment state under row locks immediately before sending;
- it never re-sends an uncertain outcome automatically;
- it recovers from crashes before the provider call, after it, and after the provider accepted but the database write failed.

All of this is tested against a disposable database with fake providers.

The flag is **off by default**, so the current dev app keeps working without the new table. With the flag off:
- the consent, closure, ownership and idempotency fixes for manual and external-API sends (G2, G3) still apply;
- the sequence fixes still apply;
- the retry-semantics fix (G5) still applies;
- but the "provider accepted, then the commit failed" gap remains for AI and approval sends. The probe shows 2 provider sends with the flag off and 1 with it on.

Delivery is **at-least-once in execution, deduplicated by key**. It is not exactly-once. None of the five providers takes an idempotency key from us, so an uncertain outcome is held as `UNKNOWN` for a person to reconcile.

Conditions to reach ACCEPT:
1. Review and apply the migration (§3).
2. Set `OUTBOUND_OUTBOX_ENABLED=true` in every API and worker process.
3. Accept or adjust the sequence closed-conversation policy (§5.4).
4. Decide who reconciles `UNKNOWN` deliveries. The API exists; there is no UI yet (§9).

## 1. What changed, by goal

| Goal | Result |
|---|---|
| G1 durable outbox | Done, behind the flag: `OutboundDelivery` table, a state machine, a single-winner claim, lease recovery, reconciliation, and provider evidence (provider message id and accept timestamp). |
| G2 manual inbox replies | Done in both modes:<br>• 409 `CONTACT_OPTED_OUT` and 409 `CONVERSATION_CLOSED` (for CLOSED, RESOLVED and ARCHIVED);<br>• tenant and workspace ownership enforced;<br>• rechecked under row locks;<br>• deduped by key;<br>• a close or opt-out racing the send serializes against it.<br>The web composer now sends a per-draft idempotency key. |
| G3 external API thread messages | Done in both modes:<br>• same guards as G2;<br>• `Idempotency-Key` header (or `idempotencyKey` in the body);<br>• explicit status: 201 SENT, 200 ALREADY_SENT, 202 UNKNOWN or IN_PROGRESS, 409 blocked, 429/502 with `retryable`.<br>The old per-call `Date.now()` key is gone. |
| G4 sequences | Done:<br>• opt-out is always enforced (`respectOptOut=false` is ignored);<br>• documented closed-conversation policy;<br>• paused or cancelled enrollments are rechecked at send time;<br>• an unknown outcome holds the enrollment as `DELIVERY_UNKNOWN`;<br>• crashed claims are recovered.<br>With the flag on, each step is a durable intent keyed `seq:<enrollment>:step:<n>`. |
| G5 retry semantics | Done:<br>• every 5xx, **including 503**, is now outcome-unknown;<br>• only 429, 408 and never-connected errors are retryable;<br>• one classifier is shared by all five providers;<br>• the HTTP, adapter and caller layers are reconciled (§4). |
| G6 tests | Done: 36 API tests (G10 file) and 55 per-provider matrix tests. Results in §7. |

## 2. Architecture and state transitions

### 2.1 Components
- `apps/api/src/modules/messaging/outbox.service.ts`:
  - `enqueueDelivery`, `processDelivery`, `sendThroughOutbox`;
  - `recoverExpiredLeases`, `runOutboxTick`, `reconcileDelivery`;
  - `evaluateSendGuards`, the one guard set every path shares.
- `apps/api/src/modules/messaging/human-send.ts`: `sendHumanMessage`, the one send path for person-written replies (inbox manual reply and external API). It uses the outbox when the flag is on; otherwise it runs the guard, send and write under row locks.
- `apps/api/src/modules/messaging/outbox.routes.ts`:
  - `GET /api/v1/outbound-deliveries?state=UNKNOWN`;
  - `POST /api/v1/outbound-deliveries/:id/reconcile`.
  - Both need the `inbox:approve` permission and are tenant- and workspace-scoped. They return 404 when the flag is off.
- `apps/api/src/modules/messaging/conversation-rules.ts`: the closure, takeover and reopening rules, moved out of `reply-policy.ts` (which re-exports them) so every path shares them.
- AI and approval sends: when the flag is on, `deliverReplyGuarded` and `approveAndDeliver` (in `reply-policy.ts`) route through the outbox. Approvals are keyed `approval:<approvalId>`, so the web, external-API and MCP approve paths share one delivery.
- The worker tick (`runWorkerRecoveryTick`) now also runs `runOutboxTick` (flag on) and `recoverStuckEnrollments` (always).

### 2.2 Delivery state machine

```
            enqueue (INSERT … ON CONFLICT DO NOTHING on (organizationId, idempotencyKey))
                 │
                 ▼
   ┌──────── PENDING ◀───────────────────────────────┐
   │             │ claim: UPDATE … WHERE state='PENDING' (one winner), lease 120 s
   │             ▼                                    │ lease expired, dispatch never started
   │        PROCESSING ───────────────────────────────┘
   │   guards fail │  provider accepted │ provider refused │ outcome unknown │ lease expired after
   │  (BLOCKED_*)  │                    │                  │ (5xx, timeout)  │ dispatch started:
   │               ▼                    ▼                  ▼                 │  evidence → SENT
   │            FAILED ◀── re-enqueue ─ SENT            FAILED           UNKNOWN ◀ no evidence
   │               │  same key reopens FAILED only                         │
   └───────────────┘                                                       ▼
                                          reconcile SENT → SENT   reconcile NOT_SENT → FAILED
```

Durability points, each committed on its own:

| Step | What is committed |
|---|---|
| 1. Enqueue | The intent row. |
| 2. Claim | `PROCESSING`, `leaseOwner`, `leaseExpiresAt`, `attempts+1`. |
| 3. Before the provider call | `dispatchStartedAt`, written only if this worker still holds the lease. |
| 4. Right after the provider responds | `providerAcceptedAt`, `providerMessageId`, `providerHttpStatus`. This happens before the finalize transaction. |
| 5. Finalize | Delivery `SENT`, plus the one logical `Message`, the conversation status, and the approval decision, all in one transaction. |

Lease recovery uses the markers from steps 3 and 4:

| Marker on the expired lease | What recovery does |
|---|---|
| `providerAcceptedAt` set | Completes the delivery as SENT. |
| `dispatchStartedAt` not set | Requeues it (the provider was never called). |
| `dispatchStartedAt` set, no acceptance | Marks it UNKNOWN. It is never re-sent automatically. |

A `PENDING` row older than 30 s, left by a request that died after enqueueing, is dispatched by the worker tick.

**Guards (`evaluateSendGuards`)** are evaluated after locking the conversation, contact and enrollment rows with `FOR NO KEY UPDATE`, in this order:
1. Contact deleted.
2. Conversation closed (CLOSED, RESOLVED or ARCHIVED).
3. Human takeover (AI autonomous sends only).
4. Opted out.
5. Stale approval after a takeover (override rules unchanged).
6. Sequence: enrollment not ACTIVE, or the contact's latest conversation is closed.

`FOR NO KEY UPDATE` (not `FOR UPDATE`) is deliberate:
- It still serializes against status updates, opt-out updates and deletes.
- It does not conflict with the KEY SHARE locks that foreign-key inserts take. With `FOR UPDATE`, activity-event inserts (which lock Contact, then Conversation) deadlocked against the send transaction. The concurrency test caught this.

**Idempotency** is tenant-scoped, `UNIQUE(organizationId, idempotencyKey)`. Keys are namespaced by path:

| Path | Key |
|---|---|
| Manual reply | `manual:<client key>` |
| External API | `ext:<client key>` |
| Approval | `approval:<id>` |
| AI lifecycle | `lifecycle_<draftId>` |
| Sequence step | `seq:<enrollment>:step:<n>` |

Reusing a key for a different conversation or a different body is a 409. The one logical `Message` per delivery carries `idempotencyKey = outbox:<deliveryId>`.

**Approvals with the outbox:**
- The approval stays claimed while the delivery is `UNKNOWN` or in progress, so approving again returns 404 and cannot send a second copy. This was the hardening report's "a person can cause a duplicate" gap.
- `SENT` (from the request, lease recovery or reconciliation) writes the approval status, reviewer and one `ApprovalDecision`.
- `FAILED`, `BLOCKED_*` and `RECONCILED_NOT_SENT` return the approval to `PENDING`.

**AI lifecycle:** an unknown outcome now ends as `DELIVERY_UNKNOWN` instead of queueing an approval. This applies in both modes.

## 3. Migration proposal (prepared, NOT applied)

### 3.1 Location
`packages/database/prisma/proposed-migrations/20261215120000_g10_outbound_delivery/migration.sql`

It is deliberately outside `prisma/migrations/`, so `prisma migrate deploy` will not pick it up. To apply it after review: move the folder into `prisma/migrations/`, then run `migrate deploy`.

The SQL was generated by `prisma migrate diff` from the pre-G10 schema to the new `schema.prisma`; it was not hand-written. The schema change is 61 added lines and nothing else.

### 3.2 Exact SQL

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
CREATE UNIQUE INDEX "OutboundDelivery_organizationId_idempotencyKey_key" ON "OutboundDelivery"("organizationId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Notes for the reviewer:
- The migration is additive only. The new table is empty and nothing existing is rewritten.
- The local Postgres is 17.12. There, `ADD VALUE` runs inside a transaction, but the new value cannot be used in the same transaction; nothing in this migration uses it.
- Rollback: `DROP TABLE "OutboundDelivery"; DROP TYPE "OutboundDeliveryState";`. A Postgres enum value cannot be dropped. `MessageDeliveryStatus.UNKNOWN` is harmless if unused, but only flag-on code writes it.
- `contactId`, `approvalRequestId` and `enrollmentId` have no foreign keys, on purpose: a delivery record must outlive a deleted contact for audit. Add foreign keys if you prefer cascade.

### 3.3 Where the SQL was run
To test the outbox for real, I created a **new disposable database `neqtra_ai_g10_test`**:
- it is a `CREATE DATABASE … TEMPLATE neqtra_ai_blv1_test` clone of the isolated test DB;
- the proposed SQL was applied **only there**.

I checked afterwards that `OutboundDelivery` does **not** exist in `neqtra_ai` (dev) or `neqtra_ai_blv1_test`. No other database was touched, and nothing was deleted.

If you read "do not apply migrations" as also covering disposable test databases, `neqtra_ai_g10_test` is safe to drop. I left it in place, per "do not delete test databases".

`prisma generate` was run, which updates the generated client only and does not touch any database. The API's generated client therefore knows the new model. With the flag off, no code path queries the table.

## 4. Provider retry matrix (G5)

### 4.1 Three layers, one rule
The rule: retry automatically only when the provider provably did not process the request.

| Layer | Behaviour |
|---|---|
| HTTP (`resilientFetch`, `nonIdempotent: true` on every send POST) | Retries only **429**, honouring `Retry-After` up to 5 s, at most 2 retries. Never retries 5xx or thrown errors on a send. Idempotent requests (reads, lookups) keep their old retries. |
| Adapter (`classifySendStatus` / `classifySendException`, shared by all five providers through `runProviderSend`) | Puts each failure in one of three classes: retryable, unknown, or permanent. See below. |
| Caller | Outbox: never re-sends `UNKNOWN`. A retryable `FAILED` is retried only by the caller, with the same key (the outbox reopens `FAILED` and nothing else). |

The adapter's three classes:
- **Retryable**: 429, 408, and `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN` (the connection never opened).
- **Unknown**: all 5xx including 503; timeouts; connection reset mid-request; Gmail 2xx without a message id; Instantly `send_outcome_unknown`.
- **Permanent**: other 4xx, and the SSRF policy block.

How each caller handles a retryable failure:
- Sequences retry up to 3 times, with backoff 1, 2 and 4 min.
- Manual and external-API sends return 429/502 with `retryable: true`, so the client can retry with the same key.
- Approvals return to PENDING.

**Why 503 changed.** A 503 can come from a gateway or load balancer after the backend already accepted the message. None of these providers gives us an idempotency key that would make a resend safe. So "503 means refused" was an assumption the brief forbids. Retrying 503 automatically risks a second email; treating it as unknown costs one manual check.

### 4.2 Per provider

| Provider (send endpoint) | Proves refusal | Outcome unknown | Provider idempotency | Reconciliation | Automatic retry |
|---|---|---|---|---|---|
| Gmail (`users.messages.send`) | 429, 408, 4xx, never-connected | any 5xx, timeout, reset, 2xx without id | None used. We send no idempotency key and set no `Message-ID` header. | Manual: Sent folder. Programmatic matching would need a `Message-ID` we generate (recommended, not done). | 429 at the HTTP layer; 429, 408 and never-connected via the caller |
| Outlook (Graph `me/sendMail`, 202 with no id) | same | same | None used | Manual: Sent Items. The 202 returns no id to store. | same |
| Smartlead (`campaigns/:id/reply-email-thread`) | same | same | None used | Manual, in Smartlead's thread view | same |
| Instantly (`api/v2/emails/reply`) | same | same, plus the provider's own `send_outcome_unknown` flag (honoured) | None used | Manual, in the Instantly Unibox / sent emails | same |
| Lemlist (`api/inbox/email`) | same | same | None used | Manual, in the Lemlist inbox | same |

"None used" means our adapters send no idempotency key and I know of none we could rely on. **I did not re-check the providers' current API docs in this round**: confirm before relying on any provider-side dedupe.

Every row of this matrix is exercised through each adapter's real send code by `packages/integrations/src/provider-send-matrix.test.ts`. That is 11 cases (2xx, 429, 429 then 2xx, 503, 500, 502, 504, timeout, reset, refused, 400) × 5 providers: 55 tests. The fake transport replaces the socket below the URL and SSRF policy, so no DNS lookup or connection is made.

## 5. Behaviour per path

### 5.1 Manual inbox reply: `POST /api/v1/conversations/:id/messages` (OUTBOUND)
- Ownership: the conversation is looked up by id **and** the caller's organization and workspace. Anything else is a 404.
- With the flag off, under `FOR NO KEY UPDATE` locks on the conversation and contact, it:
  1. re-checks the key;
  2. re-checks closure and opt-out;
  3. sends;
  4. writes the Message;
  5. updates the conversation.
- With the flag on, it goes through the outbox (§2).
- Keys:
  - A key with a SENT message returns 200 with the existing message.
  - A key with an unknown outcome returns 202 and is not re-sent.
  - A key whose last attempt was refused re-sends, updating the same message row.
  - A key reused for a different body or conversation is a 409.
- A close (`PATCH`) or opt-out that races the send waits for the lock. The send is recorded first and the close lands after it; any later send is refused.
- INBOUND recording is unchanged. Only the dead outbound code in that branch was removed.
- Web composer (`InboxPage.tsx`):
  - sends `idempotencyKey`, derived per conversation and draft text, so a double-click or a retry of the same text is deduped;
  - shows "Delivery not confirmed" instead of "Message sent" when the returned message is not SENT/DELIVERED.

### 5.2 External API: `POST /api/external/v1/threads/:id/messages`
- Same path as 5.1 (`source: EXTERNAL_API`, no sender user).
- Optional key: the `Idempotency-Key` header, or `idempotencyKey` in the body.
- Response: `{ message, delivered, outcome, deliveryId }`, with status 201 / 200 / 202 / 409 / 429 / 502.
- Without a key, two calls are two intended messages (unchanged semantics). Integrators should send a key; this belongs in the API docs.

### 5.3 Approvals and AI lifecycle
- Approval guards and errors are unchanged:
  - `CONVERSATION_CLOSED`;
  - `CONTACT_OPTED_OUT`;
  - `APPROVAL_STALE_AFTER_TAKEOVER`;
  - `TAKEOVER_OVERRIDE_FORBIDDEN`.
- With the flag on:
  - one delivery per approval across web, external API and MCP;
  - an unknown outcome holds the approval;
  - reconciliation releases or completes it.
- The lifecycle no longer queues an approval after an unknown outcome (both modes).

### 5.4 Sequences (`processSingleEnrollmentStep`)
- **Opt-out**: always enforced, before the claim and again at send time. `respectOptOut=false` no longer bypasses consent.
- **Closed-conversation policy (documented in code; please confirm)**: if the contact's latest conversation in the workspace (by `lastMessageAt`) is CLOSED, RESOLVED or ARCHIVED, the enrollment stops as `STOPPED_CONVERSATION_CLOSED`. Reasoning: a person closing the thread is a signal to stop automated outreach.
- **Pause and cancel**:
  - checked at the claim (status must be ACTIVE);
  - with the flag on, also re-checked under the enrollment row lock at send time;
  - a pause racing the send keeps `PAUSED`, and nothing is sent.
  - With the flag off, it is re-read right before the provider call but not held locked during it.
- **Claim marker**: the claim writes `[dispatching since <iso>]` into `stopReason`. Any previous retry count is preserved, and the retry regex now matches anywhere in the string.
- **Unknown outcome**: the enrollment is held as `DELIVERY_UNKNOWN`, with an event emitted. Reconciling the delivery resumes it: SENT advances without a re-send; NOT_SENT re-sends that step once.
- **Crash recovery (`recoverStuckEnrollments`)**:
  - flag on: re-runs the step, which is safe because the key returns the recorded outcome;
  - flag off: marks it `DELIVERY_UNKNOWN`, since there is no record of whether the provider was called.
  - Before this change such enrollments stayed ACTIVE with `nextRunAt=null` forever (finding W5).
- **Retries**: only on provable refusal; at most 3; the same key each time.

## 6. Changed files

Changed in this round (G10):

| File | Change |
|---|---|
| `packages/database/prisma/schema.prisma` | +61 lines: `OutboundDelivery` model, `OutboundDeliveryState` enum, `MessageDeliveryStatus.UNKNOWN`, back-relations. |
| `packages/database/prisma/proposed-migrations/20261215120000_g10_outbound_delivery/migration.sql` | New: the proposed migration (not applied). |
| `apps/api/src/config/env.ts` | `OUTBOUND_OUTBOX_ENABLED`, default `false`. |
| `apps/api/src/app.ts` | Mounts `/api/v1/outbound-deliveries`. |
| `apps/api/src/modules/messaging/outbox.service.ts` | New: the outbox. |
| `apps/api/src/modules/messaging/human-send.ts` | New: the shared manual and external-API send path. |
| `apps/api/src/modules/messaging/outbox.routes.ts` | New: list and reconcile endpoints. |
| `apps/api/src/modules/messaging/conversation-rules.ts` | New: rules moved from `reply-policy.ts`. |
| `apps/api/src/modules/ai/reply-policy.ts` | Re-exports the rules; outbox branch for AI and approval sends; `DELIVERY_UNKNOWN` / `DELIVERY_IN_PROGRESS` outcomes; the approval stays held while its outcome is unknown. |
| `apps/api/src/modules/ai/agent-lifecycle.service.ts` | `DELIVERY_UNKNOWN` outcome; no approval is queued after an unknown send. |
| `apps/api/src/modules/inbox/inbox.routes.ts` | Outbound goes through `sendHumanMessage`; inbound path simplified; unused import removed. |
| `apps/api/src/modules/external/external.routes.ts` | Thread messages go through `sendHumanMessage` with `Idempotency-Key`; unused import removed. |
| `apps/api/src/workers/scheduler.ts` | Opt-out always enforced, closed-conversation stop, send-time recheck, outbox step intents, unknown hold, claim marker, `recoverStuckEnrollments`, outbox tick. |
| `packages/integrations/src/providers/tier-adapters.ts` | 503 and every 5xx are unknown; 408 retryable; Gmail 2xx-without-id is unknown; comment updated. |
| `apps/web/src/pages/app/InboxPage.tsx` | Per-draft idempotency key; "Delivery not confirmed" toast. |
| `apps/api/src/g10-outbound-reliability.test.ts` | New: 36 tests. |
| `packages/integrations/src/provider-send-matrix.test.ts` | New: 55 tests. |
| `packages/integrations/src/send-retry.test.ts` | 503 row now expects unknown; 408 row added. |
| `apps/api/src/ai-reply-business-logic.test.ts` | Two assertions made mode-aware: an unknown approval stays claimed with the outbox; concurrent duplicates may get `DELIVERY_IN_PROGRESS`. The invariants (one send, one row) are unchanged. |

All earlier uncommitted work is preserved: the security fixes, the AI reply remediation and the hardening round. Nothing was reset, stashed, staged or reverted. SSRF, consent and tenant authorization were not weakened. Every change narrows what can be sent.

## 7. Test results (all actually run)

Commands and environments:
- API, flag off: `NODE_ENV=test npx vitest run --no-file-parallelism` against `neqtra_ai_blv1_test`, in a clean shell with no `OUTBOUND_OUTBOX_ENABLED` set.
- API, flag on: the same against `neqtra_ai_g10_test` with `OUTBOUND_OUTBOX_ENABLED=true`.

| Suite | Result |
|---|---|
| API full suite, flag **off** (BLV1 DB) | **25 files, 228 passed, 13 skipped** (the outbox-only tests), 0 failed |
| API full suite, flag **on** (G10 DB) | **25 files, 241 passed**, 0 failed |
| `g10-outbound-reliability.test.ts`, flag on | 36/36, **3 runs in a row** |
| `g10-outbound-reliability.test.ts`, flag off | 23 passed, 13 skipped |
| Integrations (`packages/integrations`) | 4 files, **141/141** (was 85; +55 matrix, +1 for the 408 row) |
| Web (`apps/web`) | 3 files, 19/19 |
| Typecheck | `tsc --noEmit`: api 0, web 0, integrations 0 |
| Gap probe `i-acceptance-gaps`, flag off | G2 closed/opted-out: **409/409, 0 sends** (was 201/201). G3 closed/opted-out: **409/409** (was 201/201). G1: still 2 sends (expected: legacy path). |
| Gap probe, flag on | G1: **1 provider send, 1 message row** (was 2/1) |

Two problems came up during testing:
1. **A real deadlock in my first version.** It used `FOR UPDATE` and failed the 5-way concurrent-duplicate test (Postgres `40P01`). Fixed with `FOR NO KEY UPDATE` (§2).
2. **One run was invalid.** A combined loop leaked `OUTBOUND_OUTBOX_ENABLED=true` into a flag-off run against a database without the table, failing 65 tests. That was my test-harness mistake, not a product failure. I re-ran both modes in clean shells; those are the numbers above.

One full flag-on run also had `admin-control-center.test.ts` time out at 5 s (a credit-adjustment test unrelated to messaging). It passed 3/3 when run alone (2 runs flag-on, 1 flag-off) and in the final clean full run.

### 7.1 Coverage of the G6 list

| Required test | Where (G10 file unless noted) | Result |
|---|---|---|
| Provider accepts, then the DB write fails | "provider accepted, then the DB write failed" (`beforeFinalize` hook) | Delivery stays PROCESSING with the provider id kept. A client retry returns IN_PROGRESS with no send. Recovery makes it SENT with **1 message, 1 send**. |
| Worker crash immediately before sending | "crash right before sending" (`afterClaim` hook) | Recovery requeues it as PENDING. The tick dispatches it: **1 send**. |
| Worker crash immediately after sending | "crash right after the provider accepted" (`afterDispatch` hook) | Recovery marks it UNKNOWN. Re-processing and re-enqueueing return UNKNOWN: **1 send**. |
| Two workers claim the same delivery | "two workers claiming…" (5 concurrent) | 1 SENT; the rest IN_PROGRESS or ALREADY_SENT; 1 send, 1 row |
| Same key concurrently | 5× manual and 4× external-API concurrent; 6× concurrent enqueue | 1 send; one delivery row; one 201. Both modes. |
| Contact unsubscribes while queued | Queued delivery → `BLOCKED_OPTED_OUT`; opt-out racing a manual send (waits on the lock); sequence opt-out | 0 sends, or the send committed first and the next is refused |
| Conversation closes while queued | Queued delivery → `BLOCKED_CLOSED`; close racing a manual send; sequence archived-conversation stop | Same |
| Manual reply to an opted-out contact | G2 tests | 409 `CONTACT_OPTED_OUT`, 0 sends (both modes) |
| Duplicate external-API request | G3 tests | 201, then 200 with the same message id; 1 send (both modes) |
| Sequence crash and recovery | Crash after send → UNKNOWN → `DELIVERY_UNKNOWN` → reconcile SENT → advances, **1 send**. Stuck-claim recovery: re-run (flag on) or held (flag off). Paused between claim and send: 0 sends. | Pass |
| Provider 429 / 503 / other 5xx / timeout / connection failure | `provider-send-matrix.test.ts` (×5 providers); app-level 429 (retryable, then retry sends once) and unknown (202, never re-sent) in G2/G3 | Pass |
| Unknown-outcome reconciliation | "approval with an unknown outcome stays claimed…"; "reconciled as not sent…"; "only UNKNOWN… only by their own tenant" | Pass. Second approval → 404; reconcile SENT → APPROVED with 1 decision, 1 message; NOT_SENT → PENDING, then 1 send; non-UNKNOWN → 409; cross-tenant → 404. |

Isolation:
- Every test used fake providers. Smartlead's `sendMessage` was replaced in-process; the integrations tests replace the socket transport. No real email was sent.
- Databases used: `neqtra_ai_blv1_test` (existing isolated test DB) and `neqtra_ai_g10_test` (new disposable clone).
- Test tenants are created per run and their orgs and users deleted afterwards, as the existing suites already do.
- Redis was not touched beyond what the existing suites already do (db 7).

## 8. Crash-recovery results

| Crash point | Flag on | Flag off |
|---|---|---|
| After claim, before the provider call | Requeued and sent once (tested) | Manual/external: the transaction rolls back, nothing is recorded, and a retry sends once. Sequences: held as `DELIVERY_UNKNOWN` (tested). |
| After the provider accepted, before evidence was recorded | `UNKNOWN`; never re-sent; reconcilable (tested) | Manual/external: rolled back, so a retry with the same key **can send twice**. Sequences: held (tested). |
| After evidence was recorded, before the finalize commit | Completed as SENT by recovery (tested) | Same as the row above |
| Request process dies after enqueue | Tick dispatches it after 30 s (tested) | Not applicable |
| Approval mid-send | Held claimed; recovery and reconciliation decide (tested) | Approval released on error. The hardening report's W4 remains for crash-before-release. |

## 9. Remaining risks
1. **Flag off = legacy guarantees.** Until the migration is applied and the flag is on, a crash or commit failure after the provider accepted can still produce a duplicate on retry (AI, approval, manual and external-API paths). Turn the flag on in **both** the API and the worker, or the outbox tick won't run.
2. **The provider call runs inside a DB transaction holding row locks.** This holds for both modes, and is what makes close and opt-out races safe. Each send holds a pooled connection for up to the provider timeout (15 s; transaction cap 60 s). Under high outbound volume this contends for the pool. The upgrade path is to reserve the send with a status flag and re-check after the call; it is marked `shortcut:` in `human-send.ts`.
3. **Reconciliation is manual and API-only.** There is no UI listing `UNKNOWN` deliveries, and no automatic Sent-folder lookup. Gmail sends carry no `Message-ID` we control, so automated matching isn't possible yet. Recommended next: generate and store a `Message-ID` per delivery.
4. **Recovered sends emit no activity event.** Sends completed by lease recovery or reconciliation get no activity event or realtime emit; only request-path sends do. Message and conversation state are correct.
5. **New enrollment statuses** (`DELIVERY_UNKNOWN`, `STOPPED_CONVERSATION_CLOSED`) are plain strings. The UI may show them raw. With the flag off there is no resume endpoint for `DELIVERY_UNKNOWN` enrollments (only cancel).
6. **The sequence closed-conversation policy is a product decision.** It stops on the latest conversation being CLOSED, RESOLVED or ARCHIVED. If "resolved" threads should not stop outreach, narrow it to ARCHIVED/CLOSED.
7. **External-API calls without a key are not deduped**, by design. Document `Idempotency-Key` for integrators.
8. **No provider-side idempotency** exists for any of the five providers as far as our adapters know. This was not re-verified against current provider docs.
9. **`ALTER TYPE … ADD VALUE` is irreversible.** The enum value stays even if the table is dropped.
10. **The full suite has one timing-sensitive admin test** (5 s timeout under load). It is unrelated to this change, but worth knowing for CI.

## 10. Not done (out of scope or needs a decision)
- Not done:
  - the reconciliation UI;
  - automatic provider-side reconciliation;
  - `Message-ID` generation;
  - a resume endpoint for legacy `DELIVERY_UNKNOWN` enrollments;
  - the `controlMode` proposal from the hardening report.
- Prettier was not run: `ai.routes.ts` and `ai.runtime.ts` were already unformatted at HEAD.
- Nothing was committed, staged, deployed or migrated outside the disposable `neqtra_ai_g10_test`.
