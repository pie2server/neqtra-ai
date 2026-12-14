# UPDATED RELEASE BLOCKERS — NEQTRA AI

**Updated:** 2026-12-12 (Post Controlled Staging Deployment & Validation Directive)  
**Overall Staging Gate:** **`STAGING BLOCKED`** (Core platform mechanics PASS; external staging infra & live vendor credentials missing)

---

## Resolved Since Prior Report (`FINAL_RELEASE_BLOCKERS.md`)

1. **Google / Microsoft Calendar OAuth Callback & Scope Routing Fixed (Resolved):**
   - Fixed `apps/api/src/modules/integrations/integrations.routes.ts` & `packages/integrations/src/core/catalog.ts` so Calendar OAuth flows request Calendar scopes (`calendar.events`, `calendar.readonly`, `Calendars.ReadWrite`) and route to provider-specific callback URIs (`/google_calendar/callback`, `/microsoft_calendar/callback`).
2. **Staging Configuration Template Created (Resolved):**
   - Added [`.env.staging.example`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/.env.staging.example) with TLS PostgreSQL, TLS+ACL Redis (`noeviction`), split OAuth callbacks, S3 config, and secret placeholders.
3. **PostgreSQL Backup/Restore Drill & Worker `SIGKILL` Recovery Verified (Resolved):**
   - Executed live `pg_dump`/`pg_restore` drill on PostgreSQL 17.12 and OS worker crash-recovery tests (`staging-validation.test.ts`).

---

## Active Blockers Preventing `STAGING ACCEPTED` (And Future Production)

### P0 — Blocking Staging Acceptance Right Now

1. **Missing Live External Provider Sandbox Credentials (7/7 External Groups Unconfigured):**
   - `.env` currently lacks `GOOGLE_CLIENT_ID`/`SECRET`, `MICROSOFT_CLIENT_ID`/`SECRET`, `OPENAI_API_KEY` (and `GEMINI_API_KEY`/`ANTHROPIC_API_KEY`), `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`/`SECRET`/`WEBHOOK_SECRET`, `S3_ACCESS_KEY`/`SECRET_KEY`, and sandbox `Smartlead`/`Instantly`/`Lemlist` keys + authorized external test recipient mailbox.
2. **Unprovisioned Remote Staging Cloud Target (TLS DB, TLS+ACL Redis, S3, HTTPS Ingress):**
   - No cloud staging cluster/VM, managed PostgreSQL (`sslmode=verify-full`), managed Redis (`rediss://`, `maxmemory-policy noeviction`, `appendonly yes`), HTTPS reverse proxy/load balancer, or real public `APP_URL`/`API_URL` exists yet to receive real Google/Microsoft OAuth redirects or Stripe/Razorpay/provider webhooks.

### P1 — Blocking Promotion From Staging to Production (Must Address During Staging Soak)

3. **General Edge / API Ingress Rate Limiting:** `/api/v1/auth` is rate-limited in-process, but general authenticated endpoints, External API (`/api/external/v1`), MCP (`/api/mcp`), and public webhooks need Redis/edge rate limiting before public GA.
4. **Non-Email Channel Outbound Messaging (`HeyReach`, `Expandi`, `Aimfox`, `GetSales`, `SMTP_IMAP`):** Outbound `sendMessage()` remains unimplemented/blocked without real provider relay adapters (kept honest rather than returning synthetic `SENT`).
5. **External Monitoring, Alerting & Error Reporting:** Hook up Pino structured logs, Sentry alerts, uptime monitors (`GET /api/v1/health`), and `/api/v1/workflows/failed-jobs` DLQ alerts.

### P2 — Polish & Repository Hygiene

6. **Workflow Canvas Default Node Position Overlap (`AutomationPage.tsx`):** Minor UI overlap when manually placing a 5th node prior to `Auto-arrange` or manual drag.
7. **Binary S3 Attachment Upload Flow & AV Scanning:** Needed before allowing direct customer binary uploads.
8. **Uncommitted Working Tree:** Multi-phase changes across apps, packages, migrations, tests, and docs remain uncommitted pending project owner review and explicit commit authorization.
