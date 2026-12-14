# PRODUCTION DEPLOYMENT RUNBOOK — NEQTRA AI

**Updated:** 2026-12-12  
**Target Architecture:** Multi-instance stateless Express API replicas + dedicated BullMQ Node worker replicas + Managed PostgreSQL 16/17 + Managed Redis 7+.

---

## 1. Mandatory Infrastructure Requirements

### PostgreSQL (16 / 17)
- Provision dedicated managed PostgreSQL instance with TLS (`sslmode=require` in `DATABASE_URL`).
- Configure automated daily snapshots + Continuous WAL Archiving (PITR) before staging/production cutover.
- Set `connection_limit` appropriately across API + Worker pool sizing (e.g., PgBouncer or bounded Prisma connection limits per replica).

### Managed Redis (7+) — CRITICAL SETTINGS
- **TLS & Auth:** Enforce TLS (`rediss://:password@host:6380`) + strong password / Redis ACL.
- **Eviction Policy (`CRITICAL`):** MUST configure `maxmemory-policy noeviction`. Any LRU/LFU eviction policy causes BullMQ lock loss, stalled job corruption, and duplicate execution.
- **Persistence:** Enable AOF persistence (`appendonly yes`, `appendfsync everysec`) plus RDB snapshots.
- **Prefix Isolation:** Set distinct `BULLMQ_PREFIX` per environment (`neqtra_staging`, `neqtra_prod`) if instances ever share infrastructure.

### Process Topology
- **API Web Replicas (`>= 2` behind HTTPS Load Balancer):**
  - Build command: `npm run build`
  - Start command: `node apps/api/dist/index.js`
  - Health / Readiness probe: `GET /api/v1/health` (HTTP `200` confirms PostgreSQL `SELECT 1` AND returns `data.redis.connected`, HTTP `503` if PostgreSQL fails).
  - SSE sticky note: SSE connections (`/api/v1/events`) fan out across replicas via Redis Pub/Sub (`neqtra:events:<organizationId>`), so load balancer stickiness is NOT required, but reverse proxy idle-timeout MUST exceed SSE keepalive interval (`>= 120s`, `proxy_buffering off`).
- **Dedicated BullMQ Worker Replicas (`>= 2` containers):**
  - Start command: `node apps/api/dist/worker.js`
  - Set `WORKER_ID` (e.g., pod hostname) for log correlation.
  - Graceful shutdown: Send `SIGTERM` (`stopGracePeriodSeconds >= 30s`) so BullMQ `worker.close()` finishes active jobs and releases locks without triggering stalled-job penalties.
- **Static Frontend (`@neqtra/web`):**
  - Build output: `apps/web/dist/` (entry bundle `56.89 kB` + lazy route chunks).
  - Serve over CDN/Nginx with `index.html` SPA fallback (`try_files $uri /index.html`), immutable cache headers (`Cache-Control: public, max-age=31536000, immutable`) on `/assets/*`, and `no-cache` on `index.html`.
  - Set `VITE_API_URL=https://api.example.com/api/v1` at frontend build time if hosted on a separate origin (or proxy `/api/*` on the same origin).

---

## 2. Production Environment & Secrets Validation

`apps/api/src/config/env.ts` enforces fail-fast validation when `NODE_ENV=production`:
- Process exits (`code 1`) if `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, or `ENCRYPTION_KEY` is missing, malformed, matches hardcoded dev literals, or `JWT_SECRET === JWT_REFRESH_SECRET`.
- Store all secrets in cloud secret manager (AWS Secrets Manager / GCP Secret Manager / Vault):
  - `NODE_ENV=production`
  - `PORT=4000`
  - `APP_URL`, `API_URL`, `CORS_ORIGINS` (strict allowlist; never wildcard)
  - `DATABASE_URL`, `REDIS_URL` (`rediss://...`), `BULLMQ_PREFIX`
  - `JWT_SECRET` (>= 32 chars), `JWT_REFRESH_SECRET` (distinct >= 32 chars), `ENCRYPTION_KEY` (exact 64-hex / 32-byte AES-256-GCM key)
  - Billing (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RAZORPAY_*`)
  - OAuth (`GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI`, `MICROSOFT_*`)
  - AI (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`)

---

## 3. Deployment Steps (Zero-Downtime Controlled Rollout)

1. Take pre-deploy PostgreSQL snapshot (`BACKUP_AND_RECOVERY_PLAN.md`).
2. Run database migrations strictly BEFORE rolling out new API/Worker containers:
   `npm --workspace=@neqtra/database run migrate:deploy`
3. Verify schema state:
   `npx prisma migrate status --schema=packages/database/prisma/schema.prisma`
4. Roll out worker containers (`node apps/api/dist/worker.js`) first or blue-green alongside backward-compatible API containers.
5. Roll out API replicas (`node apps/api/dist/index.js`), verifying `GET /api/v1/health` returns `200` (`database: "connected"`, `redis.connected: true`).
6. Publish `@neqtra/web/dist` assets cleanly (`assets/*` before overwriting `index.html` so active sessions keep fetching previous lazy chunks!).
7. Verify `GET /api/v1/workflows/worker-status` & monitor `GET /api/v1/workflows/failed-jobs` + structured logs.

---

## 4. Monitoring, Alerting & Log Retention

- **Health Endpoint Polling:** Alert if `GET /api/v1/health` returns non-200 or `data.redis.connected === false` for > 30s.
- **Queue / DLQ Alerting:** Monitor BullMQ failed job counts (`neqtra-workflows`, `neqtra-sequences`) via `/api/v1/workflows/worker-status`; alert on unexpected growth in `failed` or `delayed` backlog.
- **Structured Error Reporting:** Configure centralized log shipping (Datadog / CloudWatch / Grafana Loki) ingesting JSON Pino stdout logs (`logger.ts` redacts auth headers, webhook signatures, API keys, and encrypted fields automatically); optionally attach Sentry Express middleware for unhandled `500` alerts.
- **Log Retention:** Retain application & API access logs 30–90 days; retain `AuditLog` & security webhook failure logs according to compliance policy (>= 1 year recommended).
- **S3 File Storage (When Enabled):** Enable bucket versioning + cross-region/daily backup lifecycle for any stored workspace documents/attachments.

---

## 5. Rollback Procedure

1. **Application Rollback (No Incompatible Schema Break):** Redeploy previous immutable Docker image tag for API & Worker replicas, and re-publish previous `index.html` manifest.
2. **Schema Rollback Constraint:** Prisma migrations are forward-only (`prisma/migrations/*`). Never edit already-applied migrations in production. If a release requires reverting schema changes:
   - Prefer rolling forward with a new backward-compatible corrective migration.
   - Only perform database point-in-time recovery (PITR) to the pre-deploy snapshot if data corruption occurred and maintenance downtime is authorized.
