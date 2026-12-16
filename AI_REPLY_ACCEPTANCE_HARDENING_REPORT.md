# AI reply: acceptance hardening report

| | |
|---|---|
| Date | 2026-12-15 |
| Branch | `stage-g9-baseline`. Nothing staged, committed, deployed or migrated. |
| Reviewed | The implementation behind `AI_REPLY_BUSINESS_LOGIC_REMEDIATION_REPORT.md`, re-read from code and re-tested. It was extended, not rewritten. |
| **Verdict** | **CONDITIONAL ACCEPT.** The AI reply paths (draft, automatic reply, three approval paths) meet the takeover, closure, approval-invalidation, consent and duplicate-approval rules, under measured concurrency. **Not accepted** as durable delivery: a send can still repeat if the database fails after the provider accepted it (G1). That needs the outbox migration in §1.4, proposed and not applied. Manual and external-API sends ignore closed status and opt-out (G2, G3); they are outside the AI scope but listed. |

## Verification run (all actually executed)

| Suite | Result |
|---|---|
| API, full and serial, isolated DB `neqtra_ai_blv1_test` | **24 files, 205/205** |
| `ai-reply-business-logic.test.ts` (AI reply rules incl. concurrency) | 55/55, run 3 times in a row |
| `packages/integrations`, incl. new `send-retry.test.ts` | **3 files, 85/85** |
| AI engine | **4/4** |
| `tsc --noEmit` for API, web, integrations | 0 errors |
| Earlier probes (Ollama provider, provider precedence, mailbox auto-sync) | 14/14 |
| Gap characterisation probes (scratch `i-acceptance-gaps.test.ts`) | 4 run, results in §5 |

## 1. Outbound delivery reliability

### 1.1 Failure windows found in the code

| # | Window | Effect before this change | Now |
|---|---|---|---|
| W1 | `resilientFetch` retried every send POST (Gmail, Outlook, Smartlead, Instantly, Lemlist) up to 2× on timeout, network error or 5xx | **A send the provider had accepted could repeat up to 3 times in a single request** | Fixed: sends pass `nonIdempotent: true` and only a 429 is retried |
| W2 | Send failures from 5xx or thrown errors were classified `retryable: true` | The sequence scheduler re-sent after backoff, possibly an email that had already gone out | Fixed: classified as **outcome unknown** and never retried automatically (§1.2) |
| W3 | Provider accepted, then the DB transaction failed before the message row was written | Measured (G1): a retry with the same key **sends again** (2 provider sends, 1 row) | **Open.** Needs a durable intent record committed before the send (§1.4) |
| W4 | Approval claimed, then the process died before the send | Approval stuck in its decision status with no message | Open; covered by §1.4 |
| W5 | Sequence step claimed (`nextRunAt = null`), then the process died after the send | Enrollment stuck ACTIVE and never picked again: no duplicate, but the sequence stalls silently | Open; code reading only |

### 1.2 Retry classification (implemented, no migration)

The rules live in `packages/integrations/src/providers/tier-adapters.ts` (`classifySendStatus`, `classifySendException`). They apply to every provider send, because Gmail and Outlook also go through `runProviderSend`.

| Provider answer | Class | Automatic retry |
|---|---|---|
| 429, 503 | refused, transient | yes (transport retries a 429; the scheduler backs off) |
| other 5xx (500, 502, 504…) | **outcome unknown** (`PROVIDER_OUTCOME_UNKNOWN`) | **no** |
| timeout, connection reset, any mid-flight exception | **outcome unknown** | **no** |
| `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN` (never connected) | refused, transient | yes |
| blocked by SSRF policy | permanent | no |
| 4xx (other than 429) | permanent | no |
| Instantly `send_outcome_unknown` | outcome unknown | no |

What each caller does with an unknown outcome:
- **Sequences:** `retryable: false`, so the enrollment ends `FAILED_DELIVERY` instead of being re-sent.
- **Approvals:** the approval returns to `PENDING`, and the response carries `outcomeUnknown: true` and "The provider may have sent this reply. Check the Sent folder before approving it again."
- **Autonomous replies:** the reply is queued for human approval.

None of these can record a durable UNKNOWN state without a migration.

### 1.3 Provider idempotency support (from adapter code; provider documentation not re-checked)

| Provider | Send endpoint | Idempotency key | Reconciliation handle |
|---|---|---|---|
| Gmail | `users.messages.send` | **none** | We set no `Message-ID` header (`buildGmailRawMime`); search by `rfc822msgid:` would need one. *Unverified whether Gmail keeps a client-set Message-ID.* |
| Outlook | Graph `me/sendMail` | **none**; returns 202 with no id | `internetMessageId` lookup in Sent Items; *unverified whether settable via `sendMail`* |
| Smartlead | `reply-email-thread` | none observed | unknown |
| Instantly | `emails/reply` | none observed; signals `send_outcome_unknown` | unknown |
| Lemlist | `inbox/email` | none observed | unknown |

**No provider in use gives an exactly-once contract.** The best achievable is **at-most-once automatic delivery, with human reconciliation for unknown outcomes**. Where Gmail and Outlook support lookup, we can add automatic reconciliation.

### 1.4 Proposal: durable outbox (requires migration; NOT applied)

```sql
-- PROPOSAL ONLY: not in prisma/migrations, not applied.
CREATE TYPE "OutboundDeliveryState" AS ENUM
  ('PENDING','SENDING','SENT','FAILED_RETRYABLE','FAILED_PERMANENT','UNKNOWN','CANCELLED');

CREATE TABLE "OutboundDelivery" (
  "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId"    uuid NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE,
  "workspaceId"       uuid NOT NULL,
  "conversationId"    uuid REFERENCES "Conversation"("id") ON DELETE CASCADE,
  "source"            text NOT NULL,   -- AI_AUTONOMOUS | APPROVAL | MANUAL | SEQUENCE | EXTERNAL_API
  "approvalRequestId" uuid UNIQUE,     -- one delivery per approval
  "idempotencyKey"    text NOT NULL UNIQUE,
  "rfcMessageId"      text NOT NULL UNIQUE, -- our own Message-ID header, for reconciliation
  "recipient"         text NOT NULL,
  "subject"           text,
  "bodyText"          text NOT NULL,
  "state"             "OutboundDeliveryState" NOT NULL DEFAULT 'PENDING',
  "attempts"          int NOT NULL DEFAULT 0,
  "leaseUntil"        timestamptz,     -- SENDING rows past their lease become UNKNOWN
  "nextAttemptAt"     timestamptz,
  "providerName"      text,
  "externalMessageId" text,
  "lastError"         text,
  "messageId"         uuid UNIQUE REFERENCES "Message"("id"),
  "createdAt"         timestamptz NOT NULL DEFAULT now(),
  "updatedAt"         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "OutboundDelivery_due" ON "OutboundDelivery" ("state","nextAttemptAt");
```

**State transitions:**
- Each transition is one conditional `UPDATE … WHERE state = <expected>` and is audited.
- No row lock is held during the provider call, which also removes today's pool-contention limit.

```
PENDING ──claim (checks: closed, takeover, opt-out, stale approval)──▶ SENDING (lease 2 min)
                       └─ check fails ─▶ CANCELLED
SENDING ─2xx──────────▶ SENT          (+ Message row, same transaction)
SENDING ─429/503/never-connected──▶ FAILED_RETRYABLE ─backoff─▶ PENDING   (attempts < 3)
SENDING ─4xx──────────▶ FAILED_PERMANENT
SENDING ─5xx/timeout/crash (lease expired)─▶ UNKNOWN
UNKNOWN ─reconcile: found in provider Sent─▶ SENT
UNKNOWN ─reconcile: provably absent────────▶ PENDING (one retry)
UNKNOWN ─no lookup available───────────────▶ stays UNKNOWN, shown to a person who marks it sent or retries
```

**Rollout:**
1. Additive migration.
2. Write the intent in `deliverReplyGuarded` and `approveAndDeliver` first (the call sites already centralised).
3. Add a worker and a reconciliation job.
4. Then move the manual reply, external-API and sequence sends onto it.

**Backward compatibility:** the `Message` table is unchanged; a `Message` row is still written only on SENT.

## 2. Human ownership and AI control

### 2.1 Current model, tested

**Today, assignment is the control switch.**

| Action | AI automatic replies | Tested |
|---|---|---|
| Ordinary assignment to a person | paused | ✓ |
| Explicit takeover (same call: assign to self) | paused | ✓ |
| Reassignment to another person | stay paused | ✓ |
| Unassignment (`assignedToId: null`) | resume (= return to AI) | ✓ |
| Audit | each step writes a `ConversationAssignment` row (who, by whom, reason) and an activity event ("…(automatic AI replies paused)" / "…(control returned to AI)") | ✓ |

**The limitation:** a team cannot route a conversation to an owner while letting AI keep answering, and "return to AI" is indistinguishable from "nobody owns it".

### 2.2 Proposal: separate `controlMode` (requires migration; NOT applied)

```sql
-- PROPOSAL ONLY
CREATE TYPE "ConversationControlMode" AS ENUM ('AI','HUMAN');
ALTER TABLE "Conversation"
  ADD COLUMN "controlMode"        "ConversationControlMode" NOT NULL DEFAULT 'AI',
  ADD COLUMN "controlChangedAt"   timestamptz,
  ADD COLUMN "controlChangedById" uuid;
-- Backfill preserves today's behaviour exactly:
UPDATE "Conversation" SET "controlMode" = 'HUMAN', "controlChangedAt" = now()
 WHERE "assignedToId" IS NOT NULL;
CREATE TABLE "ConversationControlEvent" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "conversationId" uuid NOT NULL REFERENCES "Conversation"("id") ON DELETE CASCADE,
  "mode" "ConversationControlMode" NOT NULL,
  "actorId" uuid NOT NULL, "reason" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()  -- DB clock, unlike today's client-side timestamps
);
```

**Backward compatibility plan:**
- **Phase 1:** add the columns and backfill.
  - `isHumanTakeover()` reads `controlMode`.
  - `POST /assign` keeps setting HUMAN when assigning a person, behind a compatibility switch, so existing UI and API clients behave the same.
  - New endpoints `POST /conversations/:id/takeover` and `POST /conversations/:id/return-to-ai`, both audited.
- **Phase 2:** the UI gains an explicit "Take over / Return to AI" control. Assignment stops changing control mode.
- **The approval-invalidation check moves to `ConversationControlEvent.createdAt`.** That is the DB clock, which removes the timestamp edge described in §3.

The only code to change is `reply-policy.ts` (`isHumanTakeover`, `queueReplyForApproval`, `deliverReplyGuarded`); no other caller tests assignment directly.

## 3. Approval invalidation (implemented)

**Rule:** a reply queued before a human took the conversation over is **stale**. "Stale" means one of:
- the conversation is assigned now, or
- any assignment to a person happened after the approval was created, even if control was later returned.

A stale reply is sent only with `overrideTakeover: true` from:
- the **current owner**, while it is taken over; or
- **any approver**, once control was returned to AI.

API-key and MCP approvals have no person behind them and can never override. Overrides are recorded in `ApprovalDecision.reason`.

**Where the check runs:** inside the send row lock (`deliverReplyGuarded`), so it is evaluated at the moment of sending.

| Scenario | Result (tested) |
|---|---|
| Takeover before approval | 409 `APPROVAL_STALE_AFTER_TAKEOVER`, approval stays PENDING, 0 sends |
| Owner approves with override | sent once, decision records "Sent with human-takeover override" |
| Non-owner approves with override | 403 `TAKEOVER_OVERRIDE_FORBIDDEN`, PENDING, 0 sends |
| Taken over, then returned to AI | still stale (409); an approver's explicit override sends it |
| External-API and MCP approve after takeover | 409 on both (MCP now returns JSON-RPC `-32000` with the real code instead of a 500), 0 sends |
| Approval before takeover | sent once; a later approve is 404; still 1 send |
| Takeover during an in-flight approval send | the takeover waits for the send to commit; 1 send |
| Concurrent takeover and approval (6 runs × 3 executions) | both orderings occurred (1 approve-first, 5 takeover-first per execution). Approve-first: delivered, 1 send. Takeover-first: 409, 0 sends, PENDING. Invariant held in all 18 |
| Closed conversation approval | 409 `CONVERSATION_CLOSED`, PENDING |
| Repeated / concurrent approval | `[200, 404, 404]`, 1 send, 1 decision; web plus external-API concurrently: 1 send |
| Unknown delivery outcome | `delivered: false, outcomeUnknown: true`, PENDING, mailbox-check warning |

**Edge left by the current schema:** `ConversationAssignment.createdAt` and `ApprovalRequest.createdAt` are set by the application, not the database.
- If a takeover commits concurrently with an approval being queued, and control is then returned to AI before anyone approves, the history check can miss the takeover.
- While the conversation is still assigned, the "assigned now" check catches it.
- Fixed by §2.2 (DB-clock control events).

## 4. Conversation lifecycle and reopening (implemented)

**Defect found:** the three inbound paths reopened conversations differently.
- AI lifecycle and provider webhooks: forced any status to OPEN, including AWAITING_APPROVAL.
- Mailbox auto-sync: never reopened, so a customer reply to a closed Gmail thread stayed hidden as CLOSED.

**Now:** one rule, `statusAfterCustomerReply()`, is used by all three paths. **The assignee is never changed on reopen.**

| Status when the customer writes | After |
|---|---|
| CLOSED, RESOLVED, ARCHIVED, SNOOZED, WAITING_FOR_CUSTOMER | OPEN |
| OPEN, PENDING, WAITING_FOR_TEAM, AWAITING_APPROVAL, FOLLOW_UP_REQUIRED | unchanged |

| Scenario | Result (tested) |
|---|---|
| Customer reply to CLOSED | same conversation reopened; ACTIVE autonomous agent answers (1 send) |
| Customer reply to ARCHIVED | same |
| Reply while AWAITING_APPROVAL | stays AWAITING_APPROVAL (was reset to OPEN) |
| Manual reopen (`PATCH status OPEN`) | Draft AI Reply allowed again (409 before); AI answers the next message |
| Reopen after human takeover | reopened to OPEN; outcome `HUMAN_TAKEOVER`, 0 AI calls, 0 sends |

A customer message without a thread id on a closed conversation starts a **new** conversation in the AI lifecycle. That matching only considers active statuses, by existing design.

## 5. Independent regression verification: every outbound send path

| Send path | Closed check | Takeover check | Opt-out | Duplicate protection | Evidence |
|---|---|---|---|---|---|
| Autonomous AI reply (`deliverReplyGuarded`) | ✓ in lock | ✓ in lock | ✓ | key + lock (`ALREADY_SENT`); W3 open | tests |
| Web approve | ✓ | ✓ stale + override | ✓ | atomic claim | tests |
| External-API approve | ✓ | ✓ (no override) | ✓ | atomic claim | tests |
| MCP `approve_reply` | ✓ | ✓ (no override) | ✓ | atomic claim | tests |
| Draft AI Reply | refuses closed | n/a (no send) | n/a | n/a | tests |
| **Manual inbox reply** `POST /conversations/:id/messages` | **✗ (G2: 201)** | n/a (human) | **✗ (G2: 201)** | client key optional; adapter checks SENT key | probe |
| **External API** `POST /threads/:id/messages` | **✗ (G3: 201)** | ✗ | **✗ (G3: 201)** | **✗: key is `Date.now()`-based; the same call twice sent twice** | probe |
| Sequence step (scheduler) | n/a | n/a | ✓ only if `sequence.respectOptOut`. The API always writes `true`; only a direct DB edit can disable it | atomic enrollment claim; no `Message` row; W5 stall | code + existing tests |
| Workflow engine | no direct send (no `sendMessage` call in `workflows/engine.ts`) | | | | code |

**Measured gap results (probe `i-acceptance-gaps.test.ts`):**
- **G1:** provider accepted, commit failed, retried with the same key: `providerSends=2 messageRows=1`.
- **G2:** manual reply to a CLOSED conversation: 201. To an opted-out contact: 201. Both sent.
- **G3:** external-API thread message to a closed conversation: 201. To an opted-out contact: 201. The same call twice: 2 sends.

G2 and G3 are human or integration sends, not AI replies, so they were left unchanged here. **Recommendation:** route them through the same guard with a `HUMAN` sender: closed and opt-out checks, plus an `Idempotency-Key` header for the external API.

## Changed files (this round)

| File | Change |
|---|---|
| `packages/integrations/src/core/http.ts` | `nonIdempotent` fetch option: only a 429 is retried |
| `packages/integrations/src/core/adapter.ts` | `ProviderSendResult.outcomeUnknown` |
| `packages/integrations/src/providers/tier-adapters.ts` | `classifySendStatus` / `classifySendException`; Smartlead, Instantly and Lemlist sends marked non-idempotent; Instantly unknown flagged |
| `packages/integrations/src/providers/gmail.ts`, `outlook.ts` | send marked non-idempotent (was `maxRetries: 2`) |
| `packages/integrations/src/send-retry.test.ts` | **new**, 11 tests |
| `apps/api/src/lib/adapters.ts` | `PROVIDER_OUTCOME_UNKNOWN`, `outcomeUnknown`, unknown never `retryable` |
| `apps/api/src/modules/ai/reply-policy.ts` | `statusAfterCustomerReply`; stale-approval guard with owner override; unknown-outcome response |
| `apps/api/src/modules/ai/ai.routes.ts` | approve accepts `overrideTakeover` |
| `apps/api/src/modules/mcp/mcp.routes.ts` | business refusals returned with their status and code |
| `apps/api/src/modules/ai/agent-lifecycle.service.ts`, `integrations/integrations.routes.ts`, `integrations/sync.service.ts` | shared reopen rule |
| `apps/api/src/ai-reply-business-logic.test.ts` | +25 tests and 1 removed, 31 → 55 (ownership, invalidation, reopening, unknown outcome, MCP). The removed test, "a human may still approve after takeover", was dropped because that behaviour is now intentionally refused without an override |

`packages/integrations/dist` was rebuilt (not tracked by git). The dev API was restarted and is healthy.

## Behaviour changes to be aware of

1. Gmail and Outlook sends no longer retry within a request on 5xx or timeout.
2. Sequence steps that hit a 500, 502 or 504 now stop as `FAILED_DELIVERY` instead of retrying. 429 and 503 still back off.
3. A pending approval created before a takeover needs an explicit override.
4. A customer reply no longer resets `AWAITING_APPROVAL` to OPEN. Mailbox-synced replies now reopen closed threads.

## Unverified behaviour

1. **Real provider behaviour:**
   - whether Gmail keeps a client-supplied `Message-ID`;
   - whether Outlook `sendMail` accepts `internetMessageId`;
   - Smartlead, Instantly and Lemlist idempotency or lookup;
   - real 5xx-after-accept frequency.

   All tests use fakes; no real email was sent.
2. **Crash windows W4 and W5:** reasoned from code, not reproduced with a process kill.
3. **Row-lock behaviour under real load and pool limits:** only tested at 2–3 concurrent requests on a dev Postgres.
4. **Multi-instance API:** the locks are database-level and should hold, but only one API instance was tested.
5. **The timestamp edge in §3:** not reproduced, and it is timing-dependent.
6. **The web UI:** no browser test of the 409 and 403 approval errors or the `outcomeUnknown` warning. The UI shows the API message via its existing toast; this was not observed.
7. **Inbound reopen through mailbox sync and provider webhooks:** verified through the shared rule's unit table and the AI lifecycle integration test. The Gmail sync and webhook paths were not driven end to end in this round.
