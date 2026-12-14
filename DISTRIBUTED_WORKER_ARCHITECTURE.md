# NEQTRA AI — DISTRIBUTED WORKER ARCHITECTURE

> **Date:** 2026-12-12  
> **Scope:** Horizontal multi-instance background processing, standalone worker entrypoint (`apps/api/src/worker.ts`), BullMQ queue topology, PostgreSQL hybrid durable fallback, Redis Pub/Sub real-time event fan-out, and Redis distributed provider rate limiting.

---

## 1. System Topology

```
                   ┌──────────────────────────────┐
                   │     Load Balancer / Edge      │
                   └──────┬───────────────┬────────┘
                          │               │
             ┌────────────▼───┐       ┌───▼────────────┐
             │  API Replica 1 │       │  API Replica 2 │
             │  (Express)     │       │  (Express)     │
             └─┬──────┬─────┬─┘       └─┬──────┬─────┬─┘
               │      │     │           │      │     │
    ┌──────────▼──────▼─────▼───────────▼──────▼─────▼──────────┐
    │                    Redis 7 (REDIS_URL)                     │
    │  1. BullMQ Queues: neqtra-workflows, neqtra-sequences      │
    │  2. Pub/Sub Channel: neqtra:events:<organizationId>        │
    │  3. Atomic Lua Rate Limits: neqtra:ratelimit:<PROVIDER>    │
    └────────────┬──────────────────────────────┬────────────────┘
                 │                              │
        ┌────────▼────────┐            ┌────────▼────────┐
        │ Worker Process 1│            │ Worker Process 2│
        │ (src/worker.ts) │            │ (src/worker.ts) │
        └────────┬────────┘            └────────┬────────┘
                 └──────────────┬───────────────┘
                                ▼
             ┌──────────────────────────────────────┐
             │  PostgreSQL 17 (DATABASE_URL)        │
             │  WorkflowExecution / WorkflowSchedule │
             │  WorkflowEnrollment / WorkflowNodeExec│
             └──────────────────────────────────────┘
```

---

## 2. Core Design Decisions & Failure Safety

1. **Hybrid BullMQ + PostgreSQL Durability:**
   - Every workflow execution (`WorkflowExecution`), delayed resume (`WorkflowSchedule`), and follow-up enrollment (`WorkflowEnrollment`) is persisted in PostgreSQL *before* enqueueing onto BullMQ (`apps/api/src/workers/queues.ts`).
   - If Redis is temporarily unreachable when `enqueueWorkflowExecutionJob()` or `enqueueSequenceStepJob()` runs (`1,500ms` bounded timeout), execution falls back safely (`via: 'postgres-fallback'`) without throwing or losing jobs; the periodic recovery sweep (`runWorkerRecoveryTick()`) picks up any `PENDING`, overdue `WorkflowSchedule`, stalled `RUNNING`, or due `WorkflowEnrollment` rows once connectivity resumes.
2. **Double-Guard Concurrency Control:**
   - **Layer 1 (Redis / BullMQ):** Deterministic `jobId` keys (`wf_exec_${executionId}_${nodeKey}_${suffix}` and `seq_${enrollmentId}_step_${stepOrder}_try_${attemptTag}`) prevent duplicate queued jobs. BullMQ atomic Redis locks assign each job to only one competing worker.
   - **Layer 2 (PostgreSQL Row Locks):** Inside `processSingleEnrollmentStep()` (`apps/api/src/workers/scheduler.ts`), `prisma.workflowEnrollment.updateMany({ where: { id, status: 'ACTIVE', currentStep, nextRunAt: { lte: now } }, data: { nextRunAt: null } })` guarantees a second worker can never double-send even during direct recovery sweeps. Similarly, `WorkflowExecution` recovery claims `{ status: 'RUNNING' }` → `'PENDING'`, and `WorkflowSchedule` claims `{ status: 'SCHEDULED' }` → `'PROCESSING'`.
3. **Standalone Worker & Co-Hosted Mode:**
   - Production deployments should run dedicated worker containers via `node apps/api/dist/worker.js` (`apps/api/src/worker.ts`) cleanly separated from API web replicas (`WORKER_ID` identifies logs/jobs).
   - `startDurableWorker()` in `apps/api/src/index.ts` preserves single-node/dev execution alongside repeatable recovery sweeps.
4. **Workspace IANA Timezone Scheduling (`apps/api/src/lib/timezone.ts`):**
   - `Workspace.timezone` (validated via `Intl.DateTimeFormat` IANA tzdb) drives both `WorkflowSchedule` delay calculations (`engine.ts`, `scheduler.ts`), `WorkflowEnrollment` business hours (`processSingleEnrollmentStep`), and AI agent working hours (`agent-lifecycle.service.ts`), preserving UTC database storage (`TIMESTAMPTZ` / ISO strings) across DST transitions and weekends.
5. **Distributed Realtime Fan-Out (`apps/api/src/lib/realtime.ts`):**
   - `DistributedRealtimeBus` publishes events to Redis Pub/Sub (`neqtra:events:${organizationId}`) tagged with `originInstanceId`. Receiving instances forward to local SSE connections while enforcing `(organizationId, workspaceId)` subscription boundaries.
6. **Distributed Rate Limiting (`packages/integrations/src/core/http.ts`, `apps/api/src/lib/redis-rate-limit.ts`):**
   - Atomic Redis Lua fixed-window `INCR` + `PEXPIRE` coordinates outbound provider HTTP quotas across all API and worker replicas, falling back transparently to local in-process buckets on Redis errors.
