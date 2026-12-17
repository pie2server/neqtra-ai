# Outbound send investigation (A-17) and development send guard proposal (A-16)

Date: 2026-12-17/18 · Status: inspection only, nothing implemented · Related: `NEQTRA_EXISTING_GMAIL_CONNECTION_RISK_REVIEW.md`, `NEQTRA_NEXT_IMPLEMENTATION_MILESTONES.md`

Method: source reading and SELECT-only queries. No message body, subject, recipient address, token or secret was printed; bodies were compared by `md5()` inside Postgres only. Database timestamps are UTC (Prisma `timestamp without time zone`); local time is IST (UTC+5:30).

Labels: **V** verified from records or code · **U** unknown, no evidence either way.

---

## 1. A-17 — the two Gmail sends on 2026-12-15

### 1.1 Timeline

| UTC | IST | Event | Label |
|---|---|---|---|
| 11:06:18.746 | 16:36 | `AIReplyDraft` created on conversation C1, **no agent** attached | V |
| 11:06:18.754 | 16:36 | `ApprovalRequest` 59e30da0… created 8 ms later, `PENDING`, same text as the draft, no agent | V |
| 11:07:05 | 16:37 | The guna `AIAgent` row was updated (what changed is not recorded) | V / content U |
| 11:07:20.134 | 16:37 | Approval → `APPROVED` by the org owner's user; `ApprovalDecision` APPROVED, not edited | V |
| 11:07:20.124 | 16:37 | `IntegrationLog MESSAGE_SENT` (Gmail) | V |
| 11:07:20.14 | 16:37 | **Send 1**: `Message` OUTBOUND, `senderType AI_AGENT`, `senderUserId` = owner, key `approval_<approval id>`, Gmail message id present | V |
| 11:10:21 | 16:40 | Agent lifecycle run on C1 → `DRAFT_ONLY` (no send, no approval) | V |
| 15:55:33 | 21:25 | Agent lifecycle run on C2 → `DRAFT_ONLY`, agent draft created | V |
| 15:56:08.607 | 21:26 | `IntegrationLog MESSAGE_SENT` (Gmail) | V |
| 15:56:08.616 | 21:26 | **Send 2**: `Message` OUTBOUND, `senderType HUMAN_AGENT`, `senderUserId` = owner, key = bare UUID; `ActivityEvent MESSAGE_SENT` with the owner as actor | V |
| 16:38:57 | 22:08 | `tsx watch` restarted the API (current pid 57501) | V |
| 16:42:18 | 22:12 | G10 `OutboundDelivery` migration applied | V |

### 1.2 Answers

**1. Which pathway initiated each send**

- **Send 1:** the web/JWT route `POST /api/v1/ai/approvals/:id/approve` as it was in the committed baseline `a6b5622`. **V.** That route is the only code that writes the exact combination `senderType 'AI_AGENT'`, `senderUserId = req.auth.userId` and `idempotencyKey approval_${id}` (`git show a6b5622:apps/api/src/modules/ai/ai.routes.ts`, lines 1602–1639). The external API writes `ext_approval_…` and MCP writes `mcp_approval_…`, so both are excluded.
- **The approval behind send 1:** created by `POST /api/v1/ai/replies/generate` in the baseline. **V**, by record shape: draft and approval were written 8 ms apart with no agent. In `a6b5622` that route creates a `PENDING` approval whenever the mode defaults to `APPROVAL_REQUIRED`, which is the case when no agent is selected (lines 1318–1335). So in the baseline, clicking "generate reply" queued a sendable approval. The working tree changed this: `/replies/generate` no longer creates approvals (no `approvalRequest.create` in the current `ai.routes.ts`).
- **Send 2:** the manual reply route `POST /api/v1/conversations/:id/messages` with `direction OUTBOUND`, baseline version. **V.** That route generates `crypto.randomUUID()` when the client sends no key, writes `HUMAN_AGENT`, and emits `ActivityEvent MESSAGE_SENT` (`a6b5622` inbox.routes.ts lines 421, 485, 557). All three match.
- **Neither went through the G10 outbox.** **V.** The `OutboundDelivery` table did not exist until 16:42 UTC, after both sends.
- **Exact code that ran:** **U.** The API ran under `tsx watch`, so it executed whatever was on disk at each moment, and files were being edited that day. The record shapes match the committed baseline exactly.

**2. Which user or agent**

- **Both sends:** the guna owner's user account (the org's only member, and also the only platform admin). **V.**
- **Agent involvement:** no agent was attached to send 1's draft or approval, and no agent produced send 2. **V.** `senderType AI_AGENT` on send 1 is only a label: the baseline approve route marks every approved reply `AI_AGENT` because the text came from the AI generator.
- **Impersonation:** none; there are 0 `ImpersonationSession` rows. **V.**
- **API keys:** guna's 2 keys have scopes `leads:read, leads:write, webhooks:trigger` and have never been used (`lastUsedAt` null). They cannot reach inbox send routes. **V.**
- **Who held the session:** **U**, whether a person clicked in the UI or something replayed the owner's session token. There is no HTTP request log and no `AuditLog` row for either send.

**3. Was an approval recorded**

- **Send 1:** yes. `ApprovalRequest` APPROVED, with reviewer = the sending user, `reviewedAt` 6 ms before the send, and a matching `ApprovalDecision` row. **V.**
- **Send 2:** no approval, and none was required. Manual human replies never needed one. **V.**
- **Audit log:** neither send wrote an `AuditLog` row. **V.** Send 2 left an `ActivityEvent`; send 1 left only the approval rows and the integration log.

**4. Did the actual send match the approval**

- **Send 1 text:** yes. `md5(sent body) = md5(proposedReply)`, with no edit, the same conversation, and the same reviewer. **V.**
- **Send 1 recipient and subject:** they come from the conversation's contact and subject at send time, not from the approval. The approval does not store a recipient, so matching them is **U**, but by design they are the conversation's own.
- **Send 2:** there was no approval to match. Its body does not equal the agent draft written 35 s earlier (md5 differs). Whether the person edited that draft or wrote their own text is **U**; I didn't read the bodies.

**5. Could the current architecture repeat an unintended send**

**Yes, for person-initiated sends. Autonomous AI sends are blocked by configuration only.**

| Path today (working tree) | Can it send from guna? | What stops it |
|---|---|---|
| Manual reply (`/conversations/:id/messages`) | Yes, any user with `inbox:reply`: ORG_OWNER, AGENCY_ADMIN, SALES_MANAGER, SALES_REP | Nothing in development |
| Approve (`/ai/approvals/:id/approve`) | Yes, any user with `inbox:approve`: ORG_OWNER, AGENCY_ADMIN, SALES_MANAGER | Needs a PENDING approval; guna has 0 now (the 3 drafts are `AIReplyDraft`, not approvals) |
| Generate reply → approval | No longer: the current `/replies/generate` only drafts | Code change in the working tree (V) |
| Agent lifecycle, approval mode | Queues approvals; a person must still approve | APPROVAL_REQUIRED mode |
| Agent lifecycle, autonomous | No | Agent mode is APPROVAL_REQUIRED, **and** its tool allowlist lacks `send_email`. Both are DB settings an owner or admin can change |
| External API / MCP (API key) | No with guna's current keys | Keys lack `inbox:reply` / `inbox:approve`; a new key with those scopes could send |
| Sequences (scheduler) | Only if someone enrolls a guna contact in a sequence | Nothing in development |
| Outbox worker (orphans, lease recovery) | Only finishes rows already enqueued by the above | Never re-sends after a possible send |

**Unknowns that remain:** who was physically at the keyboard, the recipients (not inspected by rule), and what the 11:07:05 agent update changed.

---

## 2. Outbound send pathway inventory

There is one provider call site: `BaseChannelAdapter.sendMessage` in `apps/api/src/lib/adapters.ts` (it calls `adapter.sendMessage` at line 310). It has one caller: `processDelivery` in `apps/api/src/modules/messaging/outbox.service.ts:470`. Gmail's raw send (`sendGmailMessage`, `packages/integrations/src/providers/gmail.ts:159`) and Outlook's are reached only through the provider adapters in `tier-adapters.ts`. There is no separate system mailer (no SMTP or transactional email code in `apps/api`).

| # | Entry point | Source | Route to provider |
|---|---|---|---|
| P1 | `POST /api/v1/conversations/:id/messages` (OUTBOUND) | Human (JWT) | `sendHumanMessage` → `sendThroughOutbox` → `processDelivery` → adapter |
| P2 | `POST /api/v1/ai/approvals/:id/approve` | Human approving AI text | `approveAndDeliver` → `deliverReplyGuarded` → `sendThroughOutbox` → … |
| P3 | External API approve (`external.routes.ts:273`) | API key `inbox:approve` | `approveAndDeliver` → … |
| P4 | External API message (`external.routes.ts:499`) | API key `inbox:reply` | `sendHumanMessage` → … |
| P5 | MCP approve tool (`mcp.routes.ts:441`) | API key `inbox:approve` | `approveAndDeliver` → … |
| P6 | Agent lifecycle, autonomous (`agent-lifecycle.service.ts:458`), called from the AI routes, the external API and MCP | AI agent | `deliverReplyGuarded(AI_AUTONOMOUS)` → … |
| P7 | Sequence step (`workers/scheduler.ts:303`) | Background worker | `sendThroughOutbox(SEQUENCE)` → … |
| P8 | Outbox tick: orphaned PENDING rows (`runOutboxTick`) | Background worker, retry | `processDelivery` → adapter |
| P9 | Lease recovery (`recoverExpiredLeases`) | Background worker | Requeues never-dispatched rows to PENDING (then P8); never calls the provider itself |
| P10 | Reconcile with `resend` (`outbox.routes.ts`) | Human | Re-activates a sequence enrollment → P7 |

**Not send paths:** workflows (the active guna workflow is `trigger` + `ai_classify`; no workflow node sends), `/ai/replies/generate` (draft only), and inbound sync. Note that sync and token refresh also run inside the adapter's send path, so the guard must sit before them (see 3.2).

---

## 3. A-16 proposal — development send guard

### 3.1 Behaviour

- `NODE_ENV=production`: the guard returns "allowed" immediately and reads no config. **Production unchanged.**
- Any other `NODE_ENV` (`development`, `test`, or unset, which defaults to `development`): a send is allowed only if the organization's id is in `OUTBOUND_SEND_ALLOWLIST`.
- `OUTBOUND_SEND_ALLOWLIST`: comma-separated organization UUIDs. Matching is exact on organization id, not slug, because slugs can change.
- **Missing, empty, or any malformed entry → every send is rejected.** No wildcard. A bad value never crashes the API: it is parsed at call time, not in the zod schema at boot, which would `process.exit`.
- guna (`2f7e863f-…`) is **not** added. With no allowlist set, the current `.env` (which has no such key) blocks every development send immediately once the code ships.

### 3.2 Where it is enforced

1. **The boundary (required): first statement of `BaseChannelAdapter.sendMessage`.** Every path P1–P10 reaches the provider only here, so one check covers human, AI, workflow-sequence, retry, scheduled and worker sends, plus any future caller. It runs **before** the integration lookup, the OAuth refresh and `beforeDispatch`. So a blocked send:
   - never refreshes the guna token;
   - never changes the integration's status;
   - never calls Google.

   It **returns** a failed result rather than throwing:
   ```ts
   { delivered: false, requiresConnection: false, providerName: this.channel,
     deliveryStatus: 'FAILED', retryable: false,
     failureCode: 'OUTBOUND_DISABLED_IN_DEVELOPMENT',
     errorMessage: 'Outbound sending is disabled in development for this organization (not in OUTBOUND_SEND_ALLOWLIST).' }
   ```
   Returning matters. A throw after the outbox reserve would leave the delivery `PROCESSING` with `dispatchStartedAt` set, and lease recovery would then mark it `UNKNOWN` ("may have been sent"), which is false. A returned failure takes the existing `recordNotAccepted` → `finalizeFailed` path: a definite, non-retryable FAILED.
2. **Clear errors (small mapping, no new enforcement):**
   - P1/P4 already throw `deliveryError(dispatch)`. Add one case: `OUTBOUND_DISABLED_IN_DEVELOPMENT` → `AppError(403, 'OUTBOUND_DISABLED_IN_DEVELOPMENT', …)`.
   - P2/P3/P5 `approveAndDeliver` release the claim (the approval goes back to PENDING) and add the same `AppError` throw for that code, the way the other blocked codes are handled.
   - P6 lifecycle: the existing "delivery failed → queue for approval" branch applies, so the reply waits for a person. That person's approve then hits the guard again.
   - P7 sequences: non-retryable → the enrollment becomes `FAILED_DELIVERY` with the message as `stopReason` (existing code). See decision D-3.
3. **Not relied on:** prompts, agent instructions, UI hiding, agent mode, and tool allowlists. The guard is plain code at the provider boundary.

### 3.3 Code shape

The new file `apps/api/src/lib/outbound-guard.ts` is about 20 lines:

```ts
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** null = allowed. Production: always allowed. Elsewhere: only allowlisted organization ids; bad config denies all. */
export function outboundSendBlockReason(organizationId: string, e = process.env): string | null {
  if (e.NODE_ENV === 'production') return null;
  const ids = (e.OUTBOUND_SEND_ALLOWLIST ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.length === 0) return 'OUTBOUND_SEND_ALLOWLIST is not set';
  if (!ids.every((id) => UUID.test(id))) return 'OUTBOUND_SEND_ALLOWLIST is invalid';
  return ids.some((id) => id.toLowerCase() === organizationId.toLowerCase()) ? null : 'organization is not allowlisted';
}
```

It reads `process.env` at call time, so tests can set it per case. The reason text goes to the server log with the organization id only. The user-facing message stays generic.

---

## 4. Tenant-isolation and non-interference test plan

New file: `apps/api/src/outbound-send-guard.test.ts`. The provider adapter is mocked as in `g10-outbound-reliability.test.ts` (`vi.mock('@neqtra/integrations')`). It counts provider calls; the core assertion of every blocking test is "provider called 0 times".

**Unit tests (the guard function)**

| # | Case | Expect |
|---|---|---|
| U1 | production, allowlist unset | allowed |
| U2 | production, allowlist garbage | allowed (production unchanged) |
| U3 | development, unset or empty or `" , "` | blocked |
| U4 | development, one malformed entry among valid ids | blocked for **every** org, including the valid one |
| U5 | development, org A listed, sender org B | blocked |
| U6 | development, org A listed (mixed case, spaces) | A allowed |
| U7 | test env, same as development | blocked unless listed |
| U8 | wildcard `*` | blocked (invalid) |

**Path tests (development, org A allowlisted, org B not; both have a CONNECTED mock Gmail integration)**

| # | Path | Org B expectation | Org A expectation |
|---|---|---|---|
| T1 | Manual reply P1 | 403 `OUTBOUND_DISABLED_IN_DEVELOPMENT`, provider 0 calls, delivery FAILED non-retryable, FAILED message visible | SENT, 1 call |
| T2 | Approve P2 | 403, approval back to PENDING, 0 calls | SENT |
| T3 | External API approve P3 and message P4 | 403, 0 calls | SENT |
| T4 | MCP approve P5 | error result, 0 calls | SENT |
| T5 | Autonomous lifecycle P6 (agent AUTONOMOUS + `send_email`) | outcome QUEUED_FOR_APPROVAL, 0 calls | SENT_AUTONOMOUSLY |
| T6 | Sequence step P7 | enrollment FAILED_DELIVERY (or deferred, per D-3), 0 calls | step SENT |
| T7 | Orphaned PENDING row → `runOutboxTick` P8 | FAILED, 0 calls | SENT |
| T8 | Expired lease, never dispatched → recovery → tick P9 | FAILED, 0 calls | SENT |
| T9 | Reconcile NOT_SENT + resend P10 | re-run blocked, 0 calls | SENT |
| T10 | Allowlist changed mid-run (A removed) | the next send for A is blocked without a restart | — |

**Isolation and non-interference**

| # | Case | Expect |
|---|---|---|
| N1 | Org B blocked send | Org B integration status, `lastError`, `OAuthToken` rows and `expiresAt` unchanged (no refresh attempted) |
| N2 | Org B blocked send | No `IntegrationLog` `MESSAGE_SENT`/`TOKEN_REFRESH_FAILED` rows created |
| N3 | Org A allowlisted, org B with the same contact email | Only org A's integration is used; org B's untouched |
| N4 | Inbound sync for org B after a blocked send | Sync still runs (guard is send-only) |
| N5 | Production mode, org B not listed | SENT (production unchanged) |
| N6 | Existing suites (`g10-outbound-reliability`, `ai-reply-business-logic`, `p0-remediation`, `stage4`) | Pass after their setup allowlists the orgs they create (see 5) |

**Live checks against guna (read-only, after deploy, approval A-18):**
- G-1 to G-4 from the E2E plan.
- Confirm that the guna integration's `status` and the `OAuthToken` updatedAt cadence stay unchanged across one hour of normal sync.
- Confirm that the outbound `Message` count for guna stays 2.

No send attempt is made against guna to "prove" the block; the automated tests prove it.

---

## 5. Exact files and configuration changes (proposed, not made)

| File | Change |
|---|---|
| `apps/api/src/lib/outbound-guard.ts` (new) | `outboundSendBlockReason()` as in 3.3 |
| `apps/api/src/lib/adapters.ts` | Add `'OUTBOUND_DISABLED_IN_DEVELOPMENT'` to `OutboundFailureCode`; guard as the first statement of `BaseChannelAdapter.sendMessage` returning the failed result; one `logger.warn({ organizationId, reason })` |
| `apps/api/src/modules/messaging/human-send.ts` | `deliveryError`: map the new code to `AppError(403, 'OUTBOUND_DISABLED_IN_DEVELOPMENT', …)` |
| `apps/api/src/modules/ai/reply-policy.ts` | `approveAndDeliver`: after `releaseClaim`, throw the same 403 for that code |
| `apps/api/src/workers/scheduler.ts` | Only if D-3 = "defer": treat the new code as deferred instead of `FAILED_DELIVERY` |
| `apps/api/src/outbound-send-guard.test.ts` (new) | Section 4 |
| The 4 existing send test files | In setup, set `process.env.OUTBOUND_SEND_ALLOWLIST` to the org ids they create (tests run with `NODE_ENV=test`, which the guard covers) |
| `apps/web` (optional) | Show the 403 message in the reply composer; the error toast probably already shows `message` (U, not checked) |
| `.env.example` | Document `OUTBOUND_SEND_ALLOWLIST=` (empty = no development sends) |
| `apps/api/.env` | **No change needed to activate it**: absent = block all. Later, add only a dedicated test org id (never guna) when Phase B is approved |

**Activation:**
- The running `tsx watch` process reloads on save, so saving these files activates the guard without a manual restart.
- That reload is a process restart of a service I didn't start. Approval A-16 should cover it explicitly.

---

## 6. Risks, migration implications and rollback

**Risks**

| Risk | Mitigation |
|---|---|
| A staging or prod-like server runs with `NODE_ENV` ≠ production and silently stops sending | Intended fail-closed. The 403 and the log line say why. Document it in the deploy notes |
| Real production started with a missing `NODE_ENV` defaults to `development` → sends blocked | Visible and safe (no wrong sends). The production checklist must set `NODE_ENV=production` (it already gates JWT/encryption defaults) |
| Sequences in non-allowlisted dev orgs end as `FAILED_DELIVERY` | Decision D-3 (terminate vs defer) |
| AI autonomous replies in dev become approvals | Intended; nothing is lost |
| Existing tests fail until their setup allowlists their orgs | Part of the same change (N6) |
| Allowlist typo blocks the intended test org too | Intended (invalid → deny all); the log reason says "invalid" |
| The guard is bypassed by a future direct call to `getProviderAdapter(...).sendMessage` | Add a test that greps `apps/api/src` for provider `sendMessage` calls outside `adapters.ts` (cheap, optional: D-4) |

**Migration:**
- No database migration and no data change.
- No change to the guna integration, tokens, scopes, sync, messages, contacts, conversations or drafts.
- Already-SENT history is untouched.
- Any `PENDING` outbox row that exists when the guard ships becomes FAILED on its next tick (there is 1 `OutboundDelivery` row in the database, not in guna; its state was not inspected).

**Rollback:**
- Production: nothing to roll back.
- Development: revert the 5 source files (git restore of the new hunks), or for a quick unblock add the specific test org id to `OUTBOUND_SEND_ALLOWLIST`.
- Do **not** roll back by setting `NODE_ENV=production` in dev, because that also enables production-only secret checks.
- Deliveries marked FAILED by the guard stay FAILED (correct: nothing was sent). A person can resend them after rollback.

---

## 7. Decisions and approvals needed

| Id | Decision or approval | Recommendation |
|---|---|---|
| A-16 | Implement section 5 (source and tests only; `.env` unchanged; accept the `tsx watch` reload) | Approve |
| D-1 | Guard covers `NODE_ENV=test` as well as `development` | Yes (fail-closed; tests set their own allowlist) |
| D-2 | Allowlist keyed by organization id only (no workspace-level entries) | Yes; workspace granularity can come later if needed |
| D-3 | Sequence step blocked by the guard: terminate (`FAILED_DELIVERY`) or defer | Terminate: visible and simple; dev sequences can be re-enrolled |
| D-4 | Add the "no other provider send call" source test | Yes, a few lines |
| A-18 | After deploy, run the read-only live checks in section 4 against guna | Approve with A-16 |
| A-19 | Add an `AuditLog` row for every outbound send (gap found in A-17: neither send was audited) | Separate small milestone; propose with M1b |
