# BACKUP AND RECOVERY PLAN — NEQTRA AI

**Updated:** 2026-12-12  
**Target RPO (Recovery Point Objective):** <= 5 minutes (PostgreSQL WAL PITR)  
**Target RTO (Recovery Time Objective):** <= 30 minutes for staging/production recovery

---

## 1. PostgreSQL Backup & Restore Strategy

The Coolify setup makes daily encrypted backups: see [docs/BACKUPS_AND_ALERTS.md](docs/BACKUPS_AND_ALERTS.md). With those alone, up to 24 hours of changes can be lost. The targets above need point-in-time recovery from a managed database.

### Automated Backups
- **Continuous WAL Archiving + Point-in-Time Recovery (PITR):** Required on managed PostgreSQL (RDS / Cloud SQL / Neon / Supabase Dedicated). Retain daily automated snapshots for 30 days and WAL logs for 7–14 days.
- **Pre-Migration Logical Backup:** Before running `prisma migrate deploy`, take an encrypted logical backup:
  `pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > neqtra_predeploy_$(date +%Y%m%d_%H%M%S).dump`
- **Encryption Key Safety (`CRITICAL`):** Backups are **unrecoverable for OAuth tokens, AI keys, and webhook secrets** without the matching `ENCRYPTION_KEY`. Store `ENCRYPTION_KEY` securely in a versioned secret manager with dual-region backup and strict IAM audit logging. **Never** overwrite `ENCRYPTION_KEY` without an encrypted-column re-keying migration.

### Restore Drill Procedure (Verify Quarterly & Before Production Launch)
1. Provision isolated target DB instance (never restore over live primary).
2. Restore PITR snapshot or `pg_restore --clean --if-exists --dbname="$TARGET_DATABASE_URL" neqtra_predeploy.dump`.
3. Verify schema parity: `npx prisma migrate status --schema=packages/database/prisma/schema.prisma`.
4. Verify multi-tenant counts (`Organization`, `Workspace`, `Integration`, `WorkflowExecution`) and verify `decryptSecret()` works using backed-up `ENCRYPTION_KEY`.

---

## 2. Redis Persistence & Recovery

### Configuration
- Enable `appendonly yes` (`appendfsync everysec`) + scheduled RDB snapshots + `maxmemory-policy noeviction`.
- Note Redis holds:
  - Active/delayed BullMQ job metadata (`neqtra-workflows`, `neqtra-sequences`)
  - Ephemeral rate-limit sliding buckets (`neqtra:ratelimit:*`)
  - Pub/Sub transport (`neqtra:events:*` — stateless)

### Recovery After Complete Redis Loss
- Because Neqtra AI uses **Hybrid BullMQ + PostgreSQL Durability**:
  1. Start/attach healthy Redis instance (`getRedisHealth()` reports `connected: true`).
  2. Start API & worker replicas (`node apps/api/dist/worker.js`).
  3. On worker boot (`worker.ts:18`) and repeatable recovery ticks (`scheduler.ts`), `runWorkerRecoveryTick()` scans PostgreSQL for:
     - Stalled `RUNNING` `WorkflowExecution` rows older than threshold (`staleThresholdMs`)
     - Overdue `WorkflowSchedule` (`SCHEDULED`, `resumeAt <= now`)
     - Due `WorkflowEnrollment` sequence steps (`ACTIVE`, `nextRunAt <= now`)
  4. Duplicate external sends are prevented by DB unique constraints (`Message.idempotencyKey`, atomic `updateMany` enrollment locks, `WorkflowNodeExecution` checkpoints).

---

## 3. Object / File Storage Backups (When S3 Enabled)

- Enable S3 bucket versioning (`Versioning: Enabled`) and Block Public Access (`All 4 flags enabled`).
- Enable Server-Side Encryption (SSE-S3 / SSE-KMS).
- Configure lifecycle rules: transition non-current object versions after 30 days, expire deleted versions after 90 days, replicate encrypted bucket across regions for production DR.
- Enforce `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION` strictly via secret manager.

---

## 4. Database Migration Rollback Strategy

1. **Pre-Deploy:** Always dry-run migrations against staging copy cloned from recent schema + verify backward compatibility with N-1 application containers before deploying N containers.
2. **Forward Fix First:** Prisma does not support automatic `down` migrations. If a newly deployed migration causes regressions, prefer rolling back the app image (if schema is additive) and applying a forward corrective migration.
3. **Destructive Migration Guard:** Never drop columns or tables containing live tenant data in the same deploy that removes application references; split into two releases (stop reading/writing column in release N, drop in release N+1).
4. **Catastrophic DB Rollback:** Restore PostgreSQL PITR to the timestamp immediately preceding `migrate deploy`, re-point `DATABASE_URL`, run `runWorkerRecoveryTick()`, and audit webhook/billing logs during the downtime window (`BillingWebhookEvent`, `WebhookEvent`) for vendor replay.
