# Neqtra AI — Admin Security Review

## 1. Authentication & Control-Plane Isolation

- **Two-Layer Admin Verification (`apps/api/src/middleware/auth.ts`)**:
  1. `requireAuth` validates JWT signature, checks user existence (`deletedAt: null`), and inspects optional `req.auth.impersonation`. If an impersonation claim is present, it queries `ImpersonationSession` in PostgreSQL to ensure `revokedAt IS NULL` and `expiresAt > now()`. Any revoked or expired session returns `401 Unauthorized`. Furthermore, `requireAuth` forcibly strips `isPlatformAdmin = false` and `adminPermissions = []` for the duration of an impersonated request.
  2. `requirePlatformAdmin` strictly verifies `req.auth.isPlatformAdmin === true` AND `!req.auth.impersonation`.
  3. `requireAdminPermission(permission)` checks `hasAdminPermission(req.auth.isPlatformAdmin, req.auth.adminPermissions, permission)` from `@neqtra/types`.
- **Zero Implicit Tenant Privilege (`packages/types/src/index.ts`)**: `hasPermission()` evaluates exclusively organization membership roles (`ORG_OWNER` through `VIEWER`). Being a Platform Super Admin confers zero direct access to tenant routes unless the user explicitly holds a membership or uses an audited impersonation session.

---

## 2. Anti-Escalation & Last-Super-Admin Protection

Implemented in `apps/api/src/modules/admin/admin.routes.ts` (`adminCovers`, `assertCanManageUser`, `PATCH /users/:id`):
1. **Privilege Escalation Prevention**: Scoped platform admins cannot grant permissions they do not possess (`adminCovers`), nor can they modify, disable, or revoke sessions for a Super Admin holding broader privileges (`TARGET_MORE_PRIVILEGED` HTTP `403`).
2. **Self-Demotion Prevention**: An active Super Admin cannot revoke their own `isPlatformAdmin` flag or disable themselves (`400` response).
3. **Final Super Admin Protection**: Disabling or demoting the last active Super Admin returns `400 LAST_SUPER_ADMIN_PROTECTED`.

---

## 3. Customer Impersonation Guardrails

Audited customer inspection (`POST /api/v1/admin/support/impersonate` + `ImpersonationBanner.tsx`):
- Requires explicit `admin:impersonate` permission, an organization target, and an audit `reason` string (minimum 8 characters).
- Never issues raw passwords or refresh tokens. Issues a **30-minute time-limited JWT** (`expiresIn: '30m'`) pinned to the exact target `organizationId`.
- Locks `requireTenantContext` (`apps/api/src/middleware/auth.ts`) to the impersonated `organizationId` — cross-tenant `X-Organization-Id` overrides return HTTP `403`.
- Blocks high-risk mutations via `rejectDuringImpersonation`:
  - Creating API keys (`POST /api/v1/api-keys`) -> `403`
  - Starting billing checkouts (`POST /api/v1/billing/checkout`) -> `403`
  - Rotating integration webhook secrets (`POST /api/v1/integrations/:id/rotate-webhook-secret`) -> `403`
  - Accessing any `/api/v1/admin/*` route -> `403`
- Logged on entry (`ImpersonationSession` row + `AuditLog`) and immediately terminable via banner (`POST /api/v1/auth/impersonation/end`) or admin security view (`POST /api/v1/admin/support/impersonate/:id/end`).

---

## 4. Credential, Secret & Privacy Hygiene

- **No Secret Leakage**:
  - `GET /api/v1/admin/integrations` returns connection status, timestamps, and non-secret error summaries only — encrypted credentials and `encryptedWebhookSecret` are excluded from selection/serialization (verified by `admin-control-center.test.ts` asserting `'secret-wh-should-never-leak'` is absent).
  - `GET /api/v1/admin/ai/providers` uses `sanitizeAdminProvider` to strip `encryptedApiKey`, returning only `hasApiKey: boolean`.
  - `GET /api/v1/admin/users` and `GET /api/v1/admin/users/:id` never select or expose `passwordHash` or token hashes.
- **Inbox Privacy Isolation**:
  - `GET /api/v1/admin/inbox-monitor` provides aggregate message counts and failed delivery metadata (`error` reason, recipient domain/status) without exposing `bodyText` / `bodyHtml` (verified by `admin-control-center.test.ts` asserting `'CONFIDENTIAL_PRIVATE_BODY'` is absent).

---

## 5. Financial & Atomic Integrity

- Manual AI credit adjustments (`POST /api/v1/admin/ai-usage/credit-adjustments`) execute inside a Prisma `$transaction`, reject overdrafts (`NEGATIVE_CREDIT_BALANCE` when `creditsRemaining + deltaCredits < 0`), deduplicate repeat submissions via unique `idempotencyKey`, and record `AdminCreditAdjustment` + `AuditLog` entries atomically.
- Payment records and subscription adjustments honor the billing architecture without faking gateway transactions.

---

## 6. Security Findings & Residual Risks

- **No Production Critical Defects Remaining** in verified admin RBAC, tenant isolation, credit atomicity, secret redaction, or impersonation constraints.
- **Residual Operational Note**:
  - In local development, `.env` uses development secrets and local Docker Postgres/Redis. Before staging/production deployment, `JWT_SECRET`, `ENCRYPTION_KEY`, Redis TLS/AUTH, Postgres TLS, Stripe/Razorpay live webhook secrets, and S3 bucket credentials must be provisioned cleanly per `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`.
