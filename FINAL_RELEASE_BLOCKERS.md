# FINAL RELEASE BLOCKERS — NEQTRA AI

**Date:** 2026-12-12  
**Current Gate:** Ready for **Controlled Staging Deployment**. **Blocked from Direct Production Cutover** until the blockers below are cleared.

---

## P0 — Mandatory Before Production Traffic (Wait Until Verified in Staging)

1. **Zero Live External Provider Sandbox Verification (0% External Live Coverage):**
   - None of Gmail OAuth, Microsoft Outlook OAuth, Smartlead, Instantly, Lemlist, Google/Microsoft Calendar, CRM adapters (HubSpot/Pipedrive/etc.), Stripe Checkout/Webhooks, Razorpay Orders/Webhooks, or OpenAI/Gemini/Anthropic live inference have been exercised against live vendor servers from a public HTTPS staging domain.
   - **Action:** Deploy to controlled staging and complete every sign-off item in `STAGING_INTEGRATION_CHECKLIST.md`.
2. **Production Infrastructure Provisioning & Redis `noeviction` Guard:**
   - Managed PostgreSQL (with TLS, automated backups, and WAL PITR) and Managed Redis 7+ (with TLS `rediss://`, ACL auth, `appendonly yes`, and `maxmemory-policy noeviction`) have not yet been provisioned or load/failover-tested in cloud staging.
   - **Action:** Follow `PRODUCTION_DEPLOYMENT_RUNBOOK.md` & run PostgreSQL restore drill per `BACKUP_AND_RECOVERY_PLAN.md`.
3. **Production Secret Provisioning (`NODE_ENV=production` Guard Active):**
   - Local `.env` uses development placeholders (`dev-jwt-secret...`, `0123456789abcdef...`). `env.ts` now intentionally aborts startup in `NODE_ENV=production` unless unique managed secrets are provisioned.
   - **Action:** Provision `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL`, and vendor secrets in secret manager before launching staging/prod containers.

---

## P1 — Strongly Recommended Before Customer Onboarding / Public GA

4. **General HTTP API & Webhook Endpoint Edge Rate Limiting:**
   - `/api/v1/auth` uses `express-rate-limit` (in-process store) and outbound integrations use Redis Lua rate limits, but general `/api/v1/*`, `/api/external/v1/*`, `/api/mcp`, and inbound webhook endpoints lack Redis-backed HTTP ingress rate limiting / WAF throttling against DDoS or credential stuffing across multiple replicas.
5. **Non-Email Channel Outbound Senders (`NOT_IMPLEMENTED` / `BLOCKED`):**
   - Tier-2 LinkedIn messaging automation (`HeyReach`, `Expandi`, `Aimfox`, `GetSales`) and raw SMTP relay (`SMTP_IMAP`) do not yet implement real outbound `sendMessage()` transport; any workspace attempting automated outbound sends on unsupported providers is intentionally blocked with an actionable error instead of faking `SENT`.
6. **Observability, Alerting & Error Tracking Hookup:**
   - Structured Pino JSON logs are redacted and ready for ingestion, but external Sentry / Datadog / CloudWatch log shipping, uptime probes on `GET /api/v1/health`, and DLQ alerting on `/api/v1/workflows/failed-jobs` must be wired in the hosting environment.

---

## P2 — Non-Blocking Polish & Quality Improvements

7. **Workflow 2D Canvas Default Node Placement (`AutomationPage.tsx`):**
   - Adding a 5th node manually can initially overlap `(264, 148)` until dragged or `Auto-arrange` is clicked (`KNOWN_ISSUES.md`).
8. **Binary Attachment Upload Malware Scanning & Presigned S3 Flow:**
   - Needed prior to enabling direct customer file/PDF binary uploads to S3.
9. **Working Tree Review & Clean Git Commit:**
   - Changes across multiple development and audit phases remain uncommitted in local Git (`master`) awaiting project owner review and explicit commit authorization.
