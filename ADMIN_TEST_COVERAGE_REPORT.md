# Neqtra AI — Admin Test Coverage Report

## 1. Latest Post-Edit Verification Run (`task-2009`)
Executed after the final edit (`AdminLayout.tsx`) against real local PostgreSQL (`localhost:5433`, 11 migrations up to date) and Redis (`127.0.0.1:6379`):

- **Monorepo TypeScript Build (`npm run build`)**: **PASS** (all 7 workspaces: `@neqtra/types`, `@neqtra/shared`, `@neqtra/database`, `@neqtra/integrations`, `@neqtra/ai-engine`, `@neqtra/api`, `@neqtra/web`; Vite transformed `2127` modules cleanly).
- **Monorepo Typecheck (`npm run typecheck`)**: **PASS** (all 7 workspaces exited `0`).
- **Prisma Migration Status (`prisma migrate status`)**: `11 migrations found in prisma/migrations`, `Database schema is up to date!`.

### Vitest Suite Results (`npm run test` — **24/24 files, 200/200 tests passed, 0 failed, 0 skipped**)

| Workspace | Files Passed | Tests Passed | Duration | Notes |
|---|---|---|---|---|
| `@neqtra/ai-engine` | `1 passed (1)` (`ai-engine.test.ts`) | `4 passed (4)` | `332ms` | LLM routing & structured agent execution checks |
| `@neqtra/api` | `19 passed (19)` | `112 passed (112)` | `7.05s` | Includes `admin-control-center.test.ts`, `admin-dashboard.test.ts`, `super-admin-security.test.ts`, `super-admin-security-1-1.test.ts`, `p0-remediation.test.ts`, `distributed-infra.test.ts`, `security-hardening.test.ts`, `staging-validation.test.ts`, Stages 1–6 |
| `@neqtra/web` | `2 passed (2)` (`web.test.ts`, `realtime-auth.test.ts`) | `13 passed (13)` | `237ms` | Auth store, token refresh, `startImpersonation()` / `exitImpersonation()` snapshot restoration, realtime auth |
| `@neqtra/integrations` | `2 passed (2)` (`integrations.test.ts`, `secure-fetch.test.ts`) | `71 passed (71)` | `603ms` | Provider adapter & SSRF/redirect/IP outbound security boundary tests |

---

## 2. Admin-Specific Automated Test Coverage

### `apps/api/src/admin-control-center.test.ts` (3 end-to-end integration tests)
1. **RBAC, Org Owner Rejection & Privilege Escalation Prevention**:
   - Verifies regular `ORG_OWNER` receives `403` on `/api/v1/admin/overview`.
   - Verifies scoped admin holding only `admin:support:read` receives `200` on `/api/v1/admin/support/tickets`, `403` on `/api/v1/admin/billing`, and `403` on `POST /api/v1/admin/support/impersonate`.
   - Verifies self-demotion via `PATCH /api/v1/admin/users/:self` returns `400`.
2. **Organizations 9-Tab Detail, Suspension, Session Revocation & Atomic Credit Adjustments**:
   - Tests `POST /organizations/:id/notes` + `GET /organizations/:id` full payload.
   - Tests non-destructive `POST /tenants/:id/suspend` and `reactivate`.
   - Tests overdraft prevention (`-999999` returns `400`), valid credit grant (`+250` returns `201`), and `idempotencyKey` replay deduplication (`200`, `duplicate: true`, unchanged DB balance).
   - Tests `POST /users/:id/revoke-sessions` invalidating active refresh tokens (`401` on `/auth/refresh`).
3. **Privacy Isolation, Integration Disabling, Audited Impersonation & Settings Enforcement**:
   - Seeds private message body (`CONFIDENTIAL_PRIVATE_BODY_DO_NOT_EXPOSED_IN_ADMIN`) and encrypted webhook secret (`secret-wh-should-never-leak`), verifying neither appears in `/inbox-monitor` or `/integrations`.
   - Tests `POST /integrations/:id/disable` -> `DISABLED`.
   - Tests support ticket creation (`201`) and full impersonation lifecycle: `POST /support/impersonate` (`201`) -> Org A `/leads` (`200`), Org B `/leads` (`403`), `/admin/overview` (`403`), `POST /api-keys` (`403`), `POST /auth/impersonation/end` (`200`), subsequent `/leads` (`401`), plus security event visibility (`GET /security/events`).
   - Tests `GET /workspaces`, `GET /system-health` (`redis.connected === true`), and live enforcement of `signups_enabled = false` (`409` on `/auth/register`) restored cleanly to `true`.

### `apps/api/src/admin-dashboard.test.ts`, `super-admin-security.test.ts`, `super-admin-security-1-1.test.ts`
- Cover overview telemetry, user admin promotion/demotion guards, `TARGET_MORE_PRIVILEGED`, last Super Admin protection (`LAST_SUPER_ADMIN_PROTECTED`), and tenant membership lock rules.

### `apps/web/src/web.test.ts`
- Verifies `startImpersonation()` saves `adminReturnSnapshot` cleanly and `exitImpersonation()` restores original admin tokens, user identity, and org context without losing admin state.

---

## 3. Coverage Gaps / Unverified Items
- Live vendor sandbox tests (Stripe, Razorpay, OpenAI/Gemini/Anthropic, Google/Outlook OAuth, S3 bucket ping) are not covered in CI due to unconfigured external vendor credentials in `.env`.
- Frontend Vitest suites (`@neqtra/web`) test client store/API/realtime logic rather than full React component DOM rendering; UI rendering was verified via live Browser QA instead.
