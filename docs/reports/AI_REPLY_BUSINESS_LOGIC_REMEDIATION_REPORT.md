# AI reply business logic: remediation report

| | |
|---|---|
| Date | 2026-12-15 |
| Branch | `stage-g9-baseline`. Nothing staged or committed. |
| Builds on | `INBOX_AI_REPLY_FAILURE_REPORT.md`. The provider-precedence and safe-error fixes from that work are kept, and their probes still pass. |
| Result | All five defects fixed. **31 new regression tests.** The full API suite passes (**181/181**, 24 files). AI engine 4/4. API and web typecheck clean. |

## What was wrong, and what changed

| # | Defect | Root cause | Fix |
|---|---|---|---|
| 1 | Draft AI Reply could send email | The draft route contained the whole execution-mode block. In AUTONOMOUS mode with `send_email` allowlisted, it called the channel adapter itself. | The draft route only creates an `AIReplyDraft`. It returns `autonomousOutcome: 'DRAFT_ONLY'` and `approvalRequest: null` and never changes the conversation status, whatever the agent's mode. |
| 5 | Draft AI Reply created a pending approval | The same block. APPROVAL_REQUIRED (also the default when no agent exists) created an `ApprovalRequest` and set the conversation to `AWAITING_APPROVAL`. | Removed with fix 1. Approvals now come only from the automatic-reply path. |
| 2 | Human takeover ignored | No path checked `assignedToId`. | Automatic replies stop on takeover: before any AI work, again before queueing, and again inside the send lock (§ Concurrency). |
| 3 | Closed conversations ignored | No path checked status. Queueing an approval even *reopened* a CLOSED conversation as `AWAITING_APPROVAL`. | Drafts are refused (409) on CLOSED, RESOLVED or ARCHIVED conversations. Queueing and sending re-check status atomically. Approving into a closed conversation is refused. |
| 4 | Agent selection inconsistent | Two different queries: the draft route ordered by `updatedAt`, the lifecycle by `status asc`. Both accepted DRAFT agents. An explicit `agentId` accepted any status and any workspace. | One policy, `selectExecutionAgent`, used by both paths. |
| 5b | Duplicate approval could send twice | Approve read `PENDING`, sent, *then* updated. Concurrent approves all passed the read. The web, external-API and MCP paths each had their own copy. | An atomic `PENDING → decision` claim in one shared `approveAndDeliver`, used by all three paths. |
| 5c | Failed delivery could not be retried | Approve marked the request APPROVED and logged a decision even when nothing was sent. | When nothing is sent, the approval returns to `PENDING` and no decision is logged. The decision and the message are written only together with a successful send. |

### Rules now in force (`apps/api/src/modules/ai/reply-policy.ts`)

- **Three separate flows:**
  - **Manual draft** (`POST /ai/replies/generate`): suggestion text only.
  - **Automatic reply** (`processIncomingMessageLifecycle`): queues an approval, or sends when the agent is ACTIVE and AUTONOMOUS.
  - **Approval** (web, external API, MCP): one claim per approval, then guarded delivery.
- **Agent eligibility:**
  - ACTIVE agents are eligible everywhere and preferred.
  - TESTING agents are eligible, but an AUTONOMOUS TESTING agent's automatic replies are **capped at APPROVAL_REQUIRED**.
  - DRAFT, PAUSED, ARCHIVED and deleted agents are never used. An explicit DRAFT, PAUSED or ARCHIVED agent gives `409 AGENT_NOT_ELIGIBLE`.
  - An agent from another workspace or organization gives 404.
  - Ties go to the newest `updatedAt`, then `createdAt`, then `id`.
  - If no agent is eligible, the default instructions are used, in APPROVAL_REQUIRED mode.
- **Human takeover:** a conversation is taken over while it is assigned to a person.
  - Automatic replies stop: no AI call, no credit, no approval, no send. The response outcome is `HUMAN_TAKEOVER`.
  - The assigned person can still use Draft AI Reply.
  - A person can still approve a reply that was queued before the takeover. That send is a human decision.
- **Returning control to AI:** unassign with `POST /conversations/:id/assign {assignedToId: null, reason}`.
  - Audited by a `ConversationAssignment` row (who and why) and an activity event.
  - Activity titles now read "(automatic AI replies paused)" and "Unassigned conversation (control returned to AI)".
- **Closed conversations:** statuses `CLOSED`, `RESOLVED` and `ARCHIVED`.
  - No draft (409 `CONVERSATION_CLOSED`, before any credit is reserved).
  - No queued approval and no send.
  - Approving into a closed conversation gives 409, and the approval stays PENDING so it can be rejected.
- **Opt-out:** guarded delivery also refuses opted-out contacts on approval sends. Before, only the autonomous path checked opt-out. This tightens consent.

## Concurrency

- **Sending: `deliverReplyGuarded`.**
  1. Opens a transaction and takes `SELECT … FROM "Conversation" WHERE id = $1 FOR UPDATE`.
  2. Re-reads status, assignee and opt-out.
  3. Calls the provider.
  4. Writes the outbound message and the status change in the same transaction.

  Takeover (`assign`) and close (`PATCH`) are `UPDATE`s on the same row, so they are serialized against the send. Either the takeover or close commits first and the send is refused, or it waits until the send is recorded. A send can no longer land after a committed takeover or close.
- **Queueing: `queueReplyForApproval`.** One conditional `updateMany` (`assignedToId IS NULL AND status NOT IN closed`) moves the conversation to `AWAITING_APPROVAL`. The approval is created only if that row matched, in the same transaction.
- **Approving: `approveAndDeliver`.** `updateMany … WHERE status = 'PENDING'` is the claim, so exactly one approver wins. The others get the existing 404 "Pending ApprovalRequest not found".
- **Duplicate outbound requests:** inside the lock, an idempotency key that already has a SENT message returns `ALREADY_SENT` without calling the provider.

**Measured results** (fake provider with a 150 ms send, real Postgres). The two race tests and the duplicate-request test passed in 3 of 3 consecutive runs:

| Race | Result |
|---|---|
| Takeover fired while the provider call was in flight | The takeover finished only after the provider call returned. 1 send. The next inbound message gives `HUMAN_TAKEOVER` with 0 sends. |
| Close fired while the provider call was in flight | The close waited. 1 send, final status `CLOSED`. |
| Takeover during AI generation | Autonomous: `HUMAN_TAKEOVER`, 0 sends. Approval mode: 0 approvals, status stays `OPEN`. |
| Close during AI generation | `CONVERSATION_CLOSED`, 0 sends, 0 approvals, status stays `CLOSED` (no reopen). |
| 3 concurrent web approves | Statuses `[200, 404, 404]`. 1 send, 1 `ApprovalDecision`, 1 outbound message. |
| Web approve + external-API approve at once | Exactly one 200, 1 send. |
| 3 concurrent sends with one idempotency key | `SENT, ALREADY_SENT, ALREADY_SENT`. 1 provider call, 1 message. |

## Database effects

No schema change and no migration. Per flow:

| Flow | Rows written | Conversation status |
|---|---|---|
| Draft AI Reply | `AIReplyDraft`, `AIUsageRecord` (1 credit), `AgentExecution` (if agent), lead score history, `conversation.intent` | unchanged |
| Draft on a closed conversation | none (409 before the credit reservation) | unchanged |
| Automatic reply, takeover at arrival | inbound `Message` only | unchanged (assignee kept) |
| Automatic reply, approval | draft, `ApprovalRequest` PENDING, usage | `AWAITING_APPROVAL` (only if still open and unassigned) |
| Automatic reply, autonomous send | draft, outbound `Message` (unique idempotency key), usage | `WAITING_FOR_CUSTOMER` |
| Approve, delivered | `ApprovalRequest` decision + reviewer, `ApprovalDecision`, outbound `Message` (one transaction) | `WAITING_FOR_CUSTOMER` |
| Approve, delivery failed / closed / opted out | none (claim released back to PENDING) | unchanged |
| AI provider failure | none (credit reservation released) | unchanged |

## Changed files

| File | Change |
|---|---|
| `apps/api/src/modules/ai/reply-policy.ts` | **new**: closed statuses, takeover rule, `selectExecutionAgent`, `queueReplyForApproval`, `deliverReplyGuarded`, `approveAndDeliver` |
| `apps/api/src/modules/ai/ai.routes.ts` | Draft route: shared agent policy, closed check, approval/send block removed, outcome `DRAFT_ONLY`. Approve route: uses `approveAndDeliver`. |
| `apps/api/src/modules/ai/agent-lifecycle.service.ts` | Shared agent policy (TESTING cap), takeover stop before AI work, guarded queueing and sending, new outcomes `HUMAN_TAKEOVER` and `CONVERSATION_CLOSED` |
| `apps/api/src/modules/external/external.routes.ts` | External approve uses `approveAndDeliver` (response shape kept) |
| `apps/api/src/modules/mcp/mcp.routes.ts` | MCP `approve_reply` uses `approveAndDeliver`. It now also records the outbound message, which it never did before. |
| `apps/api/src/modules/inbox/inbox.routes.ts` | Activity titles for takeover and return to AI (text only) |
| `apps/api/src/ai-reply-business-logic.test.ts` | **new**: 31 regression tests |
| `apps/api/src/stage3.test.ts` | Updated to the new rules: Draft gives `DRAFT_ONLY`; the approval comes from `/ai/process-incoming`; a failed delivery leaves the approval `PENDING` |
| `apps/api/src/continuation-80pct.test.ts` | Marks its AUTONOMOUS agent ACTIVE, since DRAFT agents are no longer run |

Prior, uncommitted work still in the tree and untouched here:
- provider precedence and safe 502 errors (`ai.runtime.ts`);
- Ollama provider save fix (`error-handler.ts`, the `ai.routes.ts` apiKey schema, `stage1-3a-security.test.ts`);
- mailbox auto-sync (`index.ts`, `integrations.routes.ts`, `sync.service.ts`, `gmail.ts`).

## Regression tests (`apps/api/src/ai-reply-business-logic.test.ts`, 31 tests, all pass)

| Area | Tests |
|---|---|
| Draft-only, every mode | SUGGEST_ONLY, APPROVAL_REQUIRED, AUTONOMOUS: draft saved, 0 approvals, 0 sends, status unchanged, exactly 1 credit. A closed conversation gives 409 with 0 AI calls and 0 credits. The taken-over assignee can still draft. An AI failure costs 0 credits and leaves no draft. |
| Automatic replies, every mode | SUGGEST_ONLY → `SUGGESTED`. APPROVAL_REQUIRED → 1 approval + `AWAITING_APPROVAL`. AUTONOMOUS ACTIVE → 1 send. AUTONOMOUS TESTING → approval, 0 sends. An AI failure → 0 credits, 0 drafts, 0 approvals. |
| Human takeover | Already taken over → `HUMAN_TAKEOVER` with 0 AI calls and 0 credits. Takeover during generation blocks both send and approval. Takeover racing an in-flight send is serialized. Unassigning returns control to AI and is audited. |
| Closure | During generation: blocks send and approval, no reopen. Racing an in-flight send: serialized, ends CLOSED. A queued approval into a closed conversation: 409, stays PENDING. |
| Agent selection | ACTIVE beats newer TESTING and DRAFT agents. The newest updated ACTIVE agent wins. TESTING is used only without ACTIVE. DRAFT, PAUSED and ARCHIVED are never used. The automatic path picks the same agent as drafts. An explicit DRAFT agent gives 409 on both paths, with 0 AI calls and 0 credits. Another tenant's agent gives 404. |
| Approvals and delivery | Concurrent approves send once. Web and external-API approves send once together. A failed delivery stays PENDING and the retry sends once with the edited text. A human may approve after takeover. Duplicate outbound requests send once. |

**Suites run:**
- API, full and serial against `neqtra_ai_blv1_test`: 24 files, **181/181**.
- AI engine: **4/4**.
- `tsc --noEmit` for API and web: **0 errors**.
- Earlier scratch probes (Ollama provider, provider precedence, mailbox auto-sync): **14/14**.

## Remaining limitations

1. **The send holds a row lock and one DB connection for the length of the provider call** (60 s cap; a `shortcut:` comment marks it in code).
   - Under heavy outbound volume this competes for the Prisma pool.
   - The durable answer is an outbox table drained by a worker. That needs a migration, so it was not done here.
2. **Provider sent, DB commit failed.** If the provider accepts the email but the transaction then fails (e.g. the database drops), the email is out but no message row exists. A retry would send again. This was already a risk before; only an outbox with provider-side idempotency closes it.
3. **Approval claim and crashes.** If the process dies between the approval claim and the send, the approval stays in its decision status with no message. It needs manual reset. A `SENDING` state would need a schema change.
4. **Takeover means "assigned to a person".** There is no separate "AI paused" flag. Assigning a conversation for routing only also pauses AI on it. If you want the two separate, that needs a new column.
5. **A new inbound message reopens a closed conversation, by existing design.** The lifecycle sets it to `OPEN`, so an AI reply to the customer's new message is allowed. Only replies generated *before* the close are blocked.
6. **Not in scope:**
   - sequence sends (`workers/scheduler.ts`), manual human replies and `POST /external/threads/:id/messages`, which still don't check closed status or takeover;
   - the `/agents/:id/test` playground, which still runs DRAFT agents, by design;
   - pending approvals, which are not expired automatically when a conversation is taken over.
7. **The UI toast now reads "AI Reply generated (DRAFT ONLY)".** No web code was changed.
8. Behaviour was verified with in-process fakes for the AI engine and the provider. The real Ollama path was verified separately in the earlier probe.
