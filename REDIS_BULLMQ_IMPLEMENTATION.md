# NEQTRA AI — REDIS & BULLMQ IMPLEMENTATION SPECIFICATION

> **Date:** 2026-12-12  
> **Packages Added:** `bullmq`, `ioredis` in `@neqtra/api` (`apps/api/package.json`)  
> **Key Files:** `apps/api/src/lib/redis.ts`, `apps/api/src/lib/redis-rate-limit.ts`, `apps/api/src/lib/realtime.ts`, `apps/api/src/workers/queues.ts`, `apps/api/src/workers/scheduler.ts`, `apps/api/src/worker.ts`

---

## 1. Queue Names, Prefixing & Job Types

| Queue Name (`WORKFLOW_QUEUE_NAME` / `SEQUENCE_QUEUE_NAME`) | Key Prefix | Job Names | Deterministic `jobId` Pattern | Default Retry / Backoff |
| :--- | :--- | :--- | :--- | :--- |
| `neqtra-workflows` | `BULLMQ_PREFIX` (default `'neqtra'`) | `workflow.execute`, `workflow.recovery-sweep` | `wf_exec_<executionId>_<nodeKey>_<suffix>` / `repeat:workflow-recovery-sweep` | `4` attempts, exponential backoff (`5,000ms` base), `removeOnComplete: { count: 500 }`, `removeOnFail: false` (DLQ preserved) |
| `neqtra-sequences` | `BULLMQ_PREFIX` (default `'neqtra'`) | `sequence.step`, `sequence.coordinator-tick` | `seq_<enrollmentId>_step_<stepOrder>_try_<attempt>` / `repeat:sequence-coordinator-tick` | `4` attempts, exponential backoff (`5,000ms` base), `removeOnFail: false` (DLQ preserved) |

---

## 2. Redis Connection Configuration (`apps/api/src/lib/redis.ts`)

- **BullMQ Connections (`createBullMQConnection`):** Sets `maxRetriesPerRequest: null`, `enableReadyCheck: false`, `lazyConnect: true`, and bounded reconnect backoff (`Math.min(times * 250, 5000)`).
- **Non-Blocking Command Clients (`createRedisClient`):** Used for health checks, rate limiting, and Pub/Sub; sets `maxRetriesPerRequest: 1`, `enableOfflineQueue: false`, `connectTimeout: 2000`, `commandTimeout: 2000`. All clients register safe `.on('error', ...)` handlers so Redis restarts or network partitions never crash the Node process.

---

## 3. Monitoring & Operational Recovery Procedures

### Health & Queue Endpoints
- `GET /api/v1/health` — Reports PostgreSQL status alongside Redis `ping()` connectivity (`redis.configured`, `redis.connected`, `redis.latencyMs`).
- `GET /api/v1/workflows/worker-status` — Reports in-process telemetry (`worker`), `redis` connectivity, `bullmq` counts (`waiting`, `active`, `delayed`, `failed`, `completed`), and PostgreSQL queue counts (`scheduledDelayJobs`, `activeFollowUpEnrollments`, `pausedOrWaitingExecutions`).
- `GET /api/v1/workflows/failed-jobs` — Returns tenant-filtered failed jobs (DLQ) from `neqtra-workflows` and `neqtra-sequences` (`job.data.organizationId === req.tenant.organizationId`).

### Recovery Procedures
1. **Worker Crash Mid-Execution:** Stalled `RUNNING` executions older than 5 minutes (`staleThresholdMs = 300_000`) are automatically reclaimed on startup (`src/worker.ts`) or by `workflow.recovery-sweep` (`RUNNING` → `PENDING`), skipping already-completed `WorkflowNodeExecution` checkpoints.
2. **Delayed Steps Lost During Redis Downtime:** Delayed nodes persist a `WorkflowSchedule` row alongside the BullMQ delayed job; overdue rows are executed by `runWorkerRecoveryTick()` even if Redis data was flushed.
3. **Graceful Shutdown (`SIGTERM` / `SIGINT`):** Stops repeatable scheduler polling, awaits `worker.close()` (completes active jobs cleanly without dropping locks), closes BullMQ queues, unsubscribes Pub/Sub, and disconnects tracked Redis clients cleanly (`exit 0`).
