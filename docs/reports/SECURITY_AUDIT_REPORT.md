# SECURITY AUDIT REPORT — NEQTRA AI

**Audit Date:** 2026-12-12  
**Scope:** Full static + targeted integration audit across authentication, tenant isolation, API keys, MCP tools, credential encryption, OAuth refresh, inbound/billing webhooks, AI credit accounting, SSRF, file uploads, CSV export, SQL queries, logging, and production config.

---

## 1. Vulnerabilities Identified & Remediated in This Audit

| ID | Severity | Finding & Location | Remediation Implemented | Test Coverage |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **HIGH** | **Cross-Tenant / Cross-Conversation `Message.idempotencyKey` IDOR (`apps/api/src/modules/inbox/inbox.routes.ts:395`):** `prisma.message.findUnique({ where: { idempotencyKey } })` returned matching messages without checking `organizationId` or `conversationId`, allowing an authenticated user in Tenant B supplying Tenant A's idempotency key to read Tenant A's private message. | Added strict check validating `existingByIdem.organizationId === req.tenant!.organizationId && existingByIdem.conversationId === conversation.id`; throws `409 ConflictError` otherwise without disclosing message data. | Verified in `apps/api/src/security-hardening.test.ts`. |
| **SEC-02** | **HIGH** | **SSRF Bypass via HTTP Redirects, DNS Resolution & IPv4-Mapped IPv6 (`knowledge.routes.ts`, `webhooks.routes.ts`, `ai.routes.ts`, `integrations.routes.ts`):** `POST /knowledge/extract-url` used `redirect: 'follow'` (allowing external URL -> `302 http://169.254.169.254/...`), lacked DNS A/AAAA private-IP checks, and `webhooks.routes.ts`, `ai.routes.ts` (`baseUrl`), and `integrations.routes.ts` (`baseUrl`/`webhookUrl`) lacked SSRF validation. | Created shared `apps/api/src/lib/ssrf.ts` (`isPrivateOrReservedIp`, `assertSafeExternalUrl`, `safeFetchExternalUrl`) blocking non-http(s), embedded URL credentials, metadata hosts (`169.254.169.254`, `metadata.google.internal`), localhost, RFC1918/ULA/CGNAT IPv4/IPv6 & `::ffff:` mapped ranges, DNS resolution to private IPs, and validating every manual redirect hop (`maxRedirects = 3`). Applied across Knowledge, Webhooks, AI Provider, and Integration connect routes. | Verified in `apps/api/src/security-hardening.test.ts`. |
| **SEC-03** | **HIGH** | **Production Fallback Dev Secrets (`apps/api/src/config/env.ts`):** `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, and `DATABASE_URL` had hardcoded dev fallbacks active even when `NODE_ENV === 'production'`. | Updated `env.ts` so `NODE_ENV === 'production'` requires explicit non-default values, forbids known dev literals (`DEV_JWT_SECRET`, `DEV_JWT_REFRESH_SECRET`, `DEV_ENCRYPTION_KEY`), and ensures `JWT_REFRESH_SECRET !== JWT_SECRET`. Updated `distributed-infra.test.ts` spawned worker test env to supply unique non-default secrets. | Build & `distributed-infra.test.ts` PASS. |
| **SEC-04** | **MEDIUM** | **CSV Formula Injection (`leads.routes.ts`, `contacts.routes.ts`, `reports.routes.ts`):** Exported CSV cells did not neutralize leading formula metacharacters (`=`, `+`, `-`, `@`, `\t`, `\r`). | Created shared `sanitizeCsvCell()` (`apps/api/src/lib/csv.ts`) prefixing formula triggers with `'` inside quoted CSV cells and applied across Leads, Contacts, and Reports CSV exports. | Verified in `apps/api/src/security-hardening.test.ts`. |
| **SEC-05** | **LOW-MED** | **Incomplete Structured Log Redaction (`apps/api/src/lib/logger.ts`):** Pino `redact` covered only 4 basic paths (`authorization`, `cookie`, `*.password`, `*.token`). | Expanded redaction list to censor `x-api-key`, `x-neqtra-signature`, `stripe-signature`, `x-razorpay-signature`, `x-slack-signature`, nested `apiKey`, `secret`, `signingSecret`, `webhookSecret`, `accessToken`, `refreshToken`, and all `encrypted*` fields with `[REDACTED]`. | Compiled & inspected. |

---

## 2. Security Controls Independently Audited & Confirmed Intact

1. **Tenant Isolation & RBAC (`middleware/auth.ts`, route modules):**
   - Verified `requireAuth` checks `deletedAt: null` on user accounts and validates JWT signature.
   - Verified `requireTenantContext` validates `X-Organization-Id` against `OrganizationMember` and verifies `X-Workspace-Id` ownership (`Workspace.findFirst({ where: { id, organizationId, deletedAt: null } })`).
   - Verified cross-tenant & cross-workspace isolation regression suites in `stage1.test.ts`, `stage2.test.ts`, `stage3.test.ts`, `audit-verification.test.ts`, `p0-remediation.test.ts`, and `distributed-infra.test.ts` all pass (`62/62` tests in `@neqtra/api`).
2. **External REST API & MCP Tool Enforcement (`middleware/api-key.ts`, `modules/external/`, `modules/mcp/`):**
   - Keys hashed with SHA-256 (`prisma.aPIKey.findUnique({ where: { keyHash } })`), expiry & revocation enforced, workspace-pinned keys cannot switch `X-Workspace-Id` (`403`), and `hasApiKeyScope` enforces domain/action scopes independently per MCP tool.
3. **Admin Route Protection (`modules/admin/admin.routes.ts`):**
   - `adminRouter.use(requireAuth, requirePlatformAdmin)` guards all admin routes; platform AI provider keys stay encrypted (`encryptedApiKey` omitted from DTOs).
4. **Webhook & Billing Cryptography (`integrations.routes.ts`, `billing.routes.ts`, `app.ts`):**
   - `express.json({ limit: '2mb', verify })` captures untouched `req.rawBody` bytes.
   - Stripe SDK & Razorpay HMAC fail closed (`503`) if webhook secrets are missing; persistent `BillingWebhookEvent.externalEventId` prevents duplicate replays.
   - Inbound provider webhooks verify unique AES-256-GCM per-integration secrets using `crypto.timingSafeEqual`, enforce 300s timestamp window, block `WEBHOOK_WORKSPACE_MISMATCH` (`403`), and never touch `JWT_SECRET`.
5. **SQL Injection & Raw Queries:**
   - Grep audit confirmed `$queryRaw` appears ONLY twice (`app.ts:87` health check and `admin.routes.ts:195` health check), both strictly parameterized `SELECT 1`. Zero `$queryRawUnsafe` or `$executeRawUnsafe` calls exist.
6. **File Uploads & Rate Limiting:**
   - Verified no unrestricted multipart disk upload route (`multer` / filesystem write) is exposed; attachments accept validated metadata fields and knowledge docs accept validated text within `100,000` chars under JSON `2mb` limit.
   - `/api/v1/auth` applies `express-rate-limit` (`60` requests / 15 min) in non-test environments; external provider outbound requests use distributed Redis Lua rate limiting (`redis-rate-limit.ts`).

---

## 3. Residual Security Hardening Backlog (Staging -> Production)

1. Add Redis-backed distributed API rate limiting across general authenticated routes and public `/webhooks` / `/inbound` endpoints (edge WAF + Express limiter) before public internet exposure.
2. Add file content-type verification, byte-size quotas, and async AV scanning when enabling S3 binary presigned uploads for inbox attachments / PDF uploads.
3. Restrict `/api/docs` Swagger UI via IP allowlist or admin toggle in production if public API schema exposure is undesirable.
