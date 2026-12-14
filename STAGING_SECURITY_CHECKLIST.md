# STAGING SECURITY CHECKLIST — NEQTRA AI

**Date:** 2026-12-12  
**Status Legend:** `PASS` (verified via code inspection & test execution), `BLOCKED` (awaiting external staging infra/creds), `NOT_RUN` (manual cloud check).

| Control | Requirement | Status | Verification Evidence |
| :--- | :--- | :--- | :--- |
| **SEC-ENV-01** | Dev fallback secrets (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`) forbidden when `NODE_ENV=production` | **PASS** | Executed `NODE_ENV=production node apps/api/dist/index.js` with default dev values → failed fast with `EXIT_CODE=1` and field errors (`apps/api/src/config/env.ts`). |
| **SEC-TLS-01** | PostgreSQL connection requires TLS (`sslmode=require`/`verify-full`) | **BLOCKED** | Documented in [`.env.staging.example`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/.env.staging.example); managed staging PostgreSQL not yet provisioned. |
| **SEC-TLS-02** | Redis uses TLS (`rediss://`) + ACL auth + `noeviction` + AOF | **BLOCKED** | Documented in [`.env.staging.example`](file:///Users/apple/.gemini/antigravity/scratch/neqtra-ai/.env.staging.example); managed staging Redis not yet provisioned. |
| **SEC-TEN-01** | Cross-org & cross-workspace access blocked server-side across Leads, Inbox, Agents, Approvals, Workflows, DLQ, SSE | **PASS** | Verified in `stage1`–`stage6`, `audit-verification.test.ts`, `distributed-infra.test.ts`, `security-hardening.test.ts`, and `staging-validation.test.ts`. |
| **SEC-IDOR-01** | `Message.idempotencyKey` lookup scoped strictly to tenant & conversation | **PASS** | Verified cross-tenant probe returns `409` without exposing message content (`security-hardening.test.ts`). |
| **SEC-SSRF-01** | SSRF protection across Knowledge URL extract, Webhooks, AI `baseUrl`, Integration URLs (DNS + manual redirects + metadata/IPv6 blocks) | **PASS** | Verified `apps/api/src/lib/ssrf.ts` & regression tests (`security-hardening.test.ts`). |
| **SEC-WH-01** | Unique encrypted per-integration inbound webhook secrets (`whsec_in_...`) + raw-body HMAC + replay window (`300s`) | **PASS** | Verified in `distributed-infra.test.ts` (`neqtra-v1`, `slack-v0`, `hubspot-v3`, secret rotation, `JWT_SECRET` rejection). |
| **SEC-BILL-01** | Billing webhook secret required (fail closed `503`), raw-body SDK/HMAC check, persistent replay dedup | **PASS** | Verified in `p0-remediation.test.ts` (7/7 tests pass). Live vendor test-mode webhook delivery `BLOCKED`. |
| **SEC-AI-01** | Atomic AI credit reservation/deduction + credit release on failure + prompt injection delimiter escaping | **PASS** | Verified in `p0-remediation.test.ts`, `ai-engine.test.ts`, and `staging-validation.test.ts`. |
| **SEC-LOG-01** | Pino logger censors auth headers, signatures, API keys, passwords, and encrypted secrets | **PASS** | Verified `redact.paths` in `apps/api/src/lib/logger.ts`. |
| **SEC-CSV-01** | CSV export neutralizes Excel/DDE formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) | **PASS** | Verified `sanitizeCsvCell` in `apps/api/src/lib/csv.ts` and `security-hardening.test.ts`. |
| **SEC-EDGE-01** | Edge HTTPS TLS cert, WAF & general HTTP ingress rate limiting beyond `/api/v1/auth` | **NOT_RUN** | Pending cloud staging load balancer / reverse proxy provisioning. |
