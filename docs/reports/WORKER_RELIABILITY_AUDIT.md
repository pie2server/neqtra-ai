# NEQTRA AI — BACKGROUND WORKER RELIABILITY AUDIT (AUDIT 5)

> **Inspected Implementation:** `apps/api/src/workers/scheduler.ts` (`runWorkerRecoveryTick`, `startDurableWorker`, `stopDurableWorker`, `getWorkerTelemetry`) & `apps/api/src/modules/workflows/engine.ts` (`executeWorkflowRun`).  
> **Verification Evidence:** `apps/api/src/continuation-80pct.test.ts` (Prompt 4) & freshly executed concurrent tests in `apps/api/src/audit-verification.test.ts`.

---

## 1. Critical Concurrency Bug Caught & Fixed During Audit

| File Path & Function | Observed Defect Before Fix | Reproduction Evidence | Fix Applied & Verified | Severity |
| :--- | :--- | :--- | :--- | :---: |
| `apps/api/src/workers/scheduler.ts:225-228` (`runWorkerRecoveryTick`) | Optimistic claim on `WorkflowEnrollment` queried `where: { id: enr.id, status: 'ACTIVE', currentStep: enr.currentStep }` **without checking `nextRunAt`**. When two worker ticks read `dueEnrollments` simultaneously before the first finished `sendMessage`, both `updateMany` calls matched (`count === 1`) and sent Step 1 twice. | `audit-verification.test.ts` first run failed at line 375: `AssertionError: expected 2 to be 1` on `tick1.processedSequenceSteps + tick2.processedSequenceSteps`. | Added `nextRunAt: { lte: now }` to `prisma.workflowEnrollment.updateMany` `where` clause; re-running concurrent `Promise.all` ticks verified exact `1 + 0 = 1` execution. | **High (Fixed)** |

---

## 2. Capability-by-Capability Reliability Matrix

| Requirement | Mechanism in Code | Verification Status | Remaining Risk / Limitation |
| :--- | :--- | :--- | :--- |
| **Atomic Claims (`WorkflowSchedule` & `WorkflowExecution`)** | `scheduler.ts:78-82` (`status: 'RUNNING' -> 'PENDING'`) and `scheduler.ts:114-118` (`status: 'SCHEDULED' -> 'PROCESSING'`) | **VERIFIED** (`audit-verification.test.ts` concurrent `Promise.all` = `1`) | Safe under DB `READ COMMITTED`, though uses polling scan + per-row `updateMany` instead of `SELECT ... FOR UPDATE SKIP LOCKED`. |
| **Atomic Claims (`WorkflowEnrollment`)** | `scheduler.ts:225-232` (`status: 'ACTIVE', currentStep, nextRunAt: { lte: now }` → `nextRunAt: null`) | **VERIFIED** (Post-fix `1` processed across 2 concurrent ticks) | Step execution + DB advance (`236-280`) is non-transactional across HTTP calls (mitigated by `idempotencyKey` passed to channel adapter, **if** real adapter respects it). |
| **Process Restart Stalled Execution Recovery** | `startDurableWorker()` runs immediate tick on startup (`320`); `runWorkerRecoveryTick()` reclaims `RUNNING` executions older than `staleThresholdMs` (default 5 min) using `WorkflowNodeExecution` checkpoints | **VERIFIED** (`audit-verification.test.ts` reclaimed 10-min-old `RUNNING` row → `COMPLETED`) | `5m` fixed threshold may falsely mark legitimate long-running future AI steps or wait too long after crash (`30s` polling interval). |
| **Graceful Shutdown** | `stopDurableWorker()` (`326-335`) clears `setInterval` and awaits `inFlightTick` before exit | **IMPLEMENTED** (Triggered on `SIGTERM` in `task-236` dev logs) | Single-process promise wait only. |
| **Stop-on-Reply** | `scheduler.ts:177-195` (checks inbound `Message` since `enrolledAt`) & `agent-lifecycle.service.ts:276-282` | **IMPLEMENTED / TESTED** | Inbound check matches `conversation: { contactId }` ignoring `workspaceId` filter (safe because `Contact` is workspace-scoped). |
| **Stop-on-Unsubscribe** | `scheduler.ts:168-175` checks `contact.optedOut` → marks `STOPPED_OPT_OUT` | **VERIFIED** (`audit-verification.test.ts` confirmed `STOPPED_OPT_OUT`) | Works reliably. |
| **Stop-on-Meeting** | `scheduler.ts:197-213` checks `Meeting` with `PROPOSED`/`CONFIRMED`/`RESCHEDULED` | **IMPLEMENTED** | Only triggers when `WorkflowEnrollment.leadId` is populated (enrollments created without `leadId` bypass `stopOnMeeting` check). |
| **Failed Job / Delivery Visibility** | `scheduler.ts:246-263` sets `WorkflowEnrollment.status = 'FAILED_DELIVERY'`, records `stopReason`, emits `sequence.delivery_failed` SSE | **VERIFIED** (`audit-verification.test.ts` ws2 no-channel enrollment) | **No automatic retry or exponential backoff**: `FAILED_DELIVERY` marks `completedAt = now` permanently on first failure. |

---

## 3. Architectural Risks Without Distributed Redis / BullMQ Locking

1. **Duplicate Polling Overhead & Split Rate Buckets Across Replicas:** Every API replica running `startDurableWorker()` polls PostgreSQL every 30s (`startDurableWorker` in `scheduler.ts:305`) and maintains independent in-memory rate-limit `providerBuckets` (`packages/integrations/src/core/http.ts:31`) and in-memory `realtimeBus` SSE subscribers (`apps/api/src/lib/realtime.ts`).
2. **No Dead-Letter Queue or Backoff Retries:** Sequence deliveries (`scheduler.ts:246`) and scheduled delay failures (`scheduler.ts:130-134`) immediately enter terminal `FAILED_DELIVERY` / `FAILED` states without scheduled backoff retries.
3. **UTC-Hardcoded Business Hours (`scheduler.ts:30-44`):** `isBusinessHourUtc` ignores `Workspace.timezone` and `WorkflowSchedule.timezone`, always enforcing `Mon–Fri 08:00–18:00 UTC`.
4. **Unused Schema Table:** `FollowUp` table (`packages/database/prisma/schema.prisma:1856`) exists in schema/migrations, whereas runtime follow-up scheduling relies exclusively on `WorkflowSequence` / `WorkflowEnrollment`.
5. **Untracked Background Fires in `workflows.routes.ts` (`236-238`, `816-818`):** `setImmediate(() => executeWorkflowRun(...).catch(() => {}))` runs detached inside request worker memory (though recoverable after 5 minutes if killed mid-flight).

### Recommended Corrections
- Move queued dispatches, retries, and delayed jobs to **BullMQ + Redis** (or implement PostgreSQL `FOR UPDATE SKIP LOCKED` + leader-leased workers) alongside Redis pub/sub for `realtimeBus`.
- Add retry counters (`attempts`, `nextRetryAt`) before moving `WorkflowEnrollment` to terminal `FAILED_DELIVERY`.
- Compute `isBusinessHour` using `Intl.DateTimeFormat` with `WorkflowSchedule.timezone` / `Workspace.timezone`.
