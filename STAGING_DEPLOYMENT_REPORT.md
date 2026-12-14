# STAGING DEPLOYMENT REPORT — NEQTRA AI

**Date:** 2026-12-12  
**Branch / Working Tree:** `master` (based on `98c98d4`, preserved uncommitted changes cleanly)  
**Target:** First Controlled Staging Deployment Preparation & Local Staging Mechanics Verification

---

## 1. Staging Preparation Summary

| Item | Status | Evidence / Notes |
| :--- | :--- | :--- |
| Repository & Git Preservation | **PASS** | Uncommitted work preserved (`0` destructive git commands run). |
| Environment Template ([`.env.staging.example`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/.env.staging.example)) | **PASS** | Created with TLS PostgreSQL (`sslmode=verify-full`), TLS+ACL Redis (`rediss://`), `BULLMQ_PREFIX=neqtra_staging`, `WORKER_ID`, S3 config, split Google/Microsoft Mail + Calendar callback URIs, and secret placeholders (no real secrets stored). |
| Production Secret Fail-Closed Check | **PASS** | Verified directly (`NODE_ENV=production` against `apps/api/dist/index.js` with default dev literals exits `code 1`: rejects `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`). |
| Calendar OAuth Callback & Scope Fix | **PASS** | Resolved staging OAuth blocker in `packages/integrations/src/core/catalog.ts` and `apps/api/src/modules/integrations/integrations.routes.ts` so `GOOGLE_CALENDAR` / `MICROSOFT_CALENDAR` request Calendar scopes and route to provider-specific callback URIs rather than misrouting to `/gmail/callback`. |
| Monorepo Build (7/7 packages) | **PASS** | `npm run build` exited `0` (`types`, `shared`, `database`, `integrations`, `ai-engine`, `api`, `web`; Vite entry `56.89 kB`, 0 chunk warnings). |
| Typecheck & Prisma Migrations | **PASS** | `npm run typecheck` (7/7), `prisma validate`, and `prisma migrate status` (9 migrations) all PASS. |
| Automated Tests Across Workspaces | **PASS** | `npm run test` passed cleanly after final edits (`17/17` test files, `76/76` tests across `@neqtra/api`, `@neqtra/ai-engine`, `@neqtra/web`, `@neqtra/integrations`). |
| Remote HTTPS Cloud Staging Deployment | **BLOCKED** | No external cloud staging target (ECS/K8s/managed RDS+Redis TLS/S3/domain) was provisioned or deployed from this local macOS environment (`DEPLOY BLOCKED` pending infrastructure credentials). |

---

## 2. Deployment, Health & Rollback Reference

- **Pre-Deploy Migration:** `npm --workspace=@neqtra/database run migrate:deploy`
- **API Replica Start:** `node apps/api/dist/index.js` (health check `GET /api/v1/health` -> HTTP `200`, `database: "connected"`, `redis.connected: true`)
- **Worker Replica Start:** `node apps/api/dist/worker.js` (`NODE_ENV=production`, `BULLMQ_PREFIX=neqtra_staging`, `WORKER_ID=...`)
- **Worker & DLQ Telemetry:** `GET /api/v1/workflows/worker-status`, `GET /api/v1/workflows/failed-jobs`
- **Rollback:** Roll back immutable container image + previous static `index.html`; use forward corrective migrations or PostgreSQL PITR snapshot if schema revert is mandatory ([`PRODUCTION_DEPLOYMENT_RUNBOOK.md`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/PRODUCTION_DEPLOYMENT_RUNBOOK.md), [`BACKUP_AND_RECOVERY_PLAN.md`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/BACKUP_AND_RECOVERY_PLAN.md)).
