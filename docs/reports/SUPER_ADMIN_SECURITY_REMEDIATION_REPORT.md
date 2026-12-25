# Super Admin Security Remediation — Stage 1

Date: 2026-12-12 · Scope: authorization fixes from the independent Claude audit only. Nothing committed or staged.

## 1. Vulnerabilities fixed

| # | Vulnerability | Fix |
|---|---|---|
| 1 | **Tenant bypass.** `requireTenantContext` let any `isPlatformAdmin` user into any org (even nonexistent/suspended) as `ORG_OWNER`, unaudited; `hasPermission()` returned `true` for platform admins. | Tenant access now requires a real `OrganizationMember` row in an existing, non-deleted, non-suspended org. `hasPermission()` no longer takes an admin flag. Same rule in the organizations router (which checks membership itself) and the AI provider test route. |
| 2 | **Wildcard by default.** `User.adminPermissions` defaulted to `['*']`; any promotion granted full admin. | Default is now `[]`. Migration clears the inert `'*'` from non-admin users. Demotion clears permissions. |
| 3 | **Self-escalation.** A holder of `admin:users:manage` could grant itself `*`. | Admins cannot change their own `isPlatformAdmin`/`adminPermissions`. Permissions must be known values. An admin can only grant permissions it holds (`*`/`admin:*` only by full admins; `admin:x:*` only by holders of that group wildcard) and cannot modify an admin who holds permissions it lacks. |
| 4 | **Standing membership bypass.** `POST /admin/users/:id/memberships` could make the admin (or another admin) `ORG_OWNER`; `POST /admin/tenants` without `ownerEmail` made the calling admin owner; an impersonating admin could invite its own email and accept later. | Admin console cannot grant tenant membership to any platform admin (self included). Tenant creation requires a non-admin owner. Team invitation creation and member role changes are blocked during impersonation. |
| 5 | **Realtime (SSE).** Trusted the JWT `isPlatformAdmin` claim; ignored the impersonation org lock, ended sessions, disabled users; streams never re-checked. | SSE uses the exact same DB-backed `resolveAuthContext` + `resolveTenantContext` as REST, and re-runs them every 30 s (`REALTIME_REVALIDATE_MS`); failure sends `event: unauthorized` and closes the stream. |
| 6 | **Revoked sessions.** Admin "revoke sessions" only revoked refresh tokens; access tokens stayed valid up to 15 min. | New `User.sessionsRevokedAt`; access tokens issued before it are rejected. Tokens now carry `iatMs` (ms issue time) so re-login right after revocation works. |
| 7 | **Impersonation attribution.** Actions under impersonation were recorded as the customer only. | Every non-GET request under impersonation writes `AuditLog` `ADMIN_IMPERSONATION_REQUEST` with `userId` = real admin, org, session id, method, path, status code. |
| 8 | **Unaudited admin mutation.** `PATCH /admin/ai/providers/:id` (can rotate provider API keys). | Now writes `ADMIN_AI_PROVIDER_UPDATED` (key value never logged, only `apiKeyRotated`). |

Customer API keys: with #1 fixed, `POST /api/v1/api-keys` requires real membership with `apikeys` permission (and is still blocked during impersonation).

## 2. Authorization before → after

| Request | Before | After |
|---|---|---|
| Platform admin, not a member, `X-Organization-Id: <any org>` | 200 as ORG_OWNER, all permissions | 403 |
| Same, nonexistent org id | 200 | 403 |
| Support-only admin → customer billing/API keys/integrations/inbox/AI/workflows | 200 | 403 |
| Platform admin who **is** a member of an org | member role, plus all permissions | member role only |
| Impersonation token → its org | 200 | 200 (+ per-request audit on writes) |
| Impersonation token → another org of the target user, via `/organizations/:id` | 200 | 403 |
| Ended / expired impersonation token | 401 | 401 (unchanged) |
| Access token after admin "revoke sessions" | 200 until expiry | 401 |
| SSE as admin to any org | 200, open indefinitely | 403; open streams close within 30 s of losing access |
| Admin grants self `*` | 200 | 403 |
| Admin grants self ORG_OWNER membership | 201 | 403 |
| `/api/v1/admin/*` control plane | unchanged | unchanged |

## 3. Files changed (Stage 1 only)

Exact diff of all Stage 1 edits against the pre-change backup: `~/neqtra-backups/pre-stage1-20261212-191902/stage1-changes.patch`.

- `packages/types/src/index.ts`: `hasPermission(role, permission)` without the admin bypass.
- `apps/api/src/middleware/auth.ts`: `resolveAuthContext` / `resolveTenantContext` extracted (shared with SSE); bypass removed; revocation check; impersonation audit.
- `apps/api/src/lib/jwt.ts`: `iatMs` claim.
- `apps/api/src/lib/realtime.ts`: SSE uses the shared resolvers and revalidates periodically.
- `apps/api/src/modules/admin/admin.routes.ts`: escalation rules, membership and tenant-owner guards, `sessionsRevokedAt` on revoke, AI provider audit.
- `apps/api/src/modules/organizations/organizations.routes.ts`: admin fallbacks removed; impersonation org lock.
- `apps/api/src/modules/team/team.routes.ts`: `rejectDuringImpersonation` on invite create and member role change.
- `apps/api/src/modules/ai/ai.routes.ts`: admin flag removed from two tenant checks.
- `packages/database/prisma/schema.prisma` + `migrations/20261212210000_super_admin_least_privilege/migration.sql`.
- `apps/api/src/super-admin-security.test.ts` (new); `apps/api/src/admin-dashboard.test.ts`, `apps/api/src/stage6.test.ts` (fixtures now grant `['*']` explicitly; they relied on the old default).
- `docs/local-setup-and-testing.md`: bootstrap SQL now sets `adminPermissions = ARRAY['*']`.

## 4. Migration `20261212210000_super_admin_least_privilege`

1. `adminPermissions` default → `ARRAY[]::TEXT[]`.
2. `UPDATE "User" SET "adminPermissions" = '{}' WHERE "isPlatformAdmin" = false AND "adminPermissions" <> '{}'`. This only touches non-admins, whose permissions had no effect. **Existing platform admins keep their current permissions (`'*'`)**, so no admin is locked out.
3. `ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3)` (nullable, no backfill).

Additive and non-destructive. Verified by applying all 11 migrations to a fresh database. Local dev DB impact (read-only count): 1 non-admin user would be cleared; 2 admins keep `'*'`. **Not applied to the dev DB or any remote environment.**

Rollout: deploy code and migration together, then rebuild (`npm run build`; `packages/types/dist` was rebuilt locally, `apps/api/dist` was not). After deploy, review every admin and narrow `'*'` where it isn't needed:
```sql
SELECT id, email, "adminPermissions" FROM "User" WHERE "isPlatformAdmin" AND "deletedAt" IS NULL;
```
A new bootstrap admin needs `adminPermissions = ARRAY['*']` set explicitly (see docs).

## 5. Could existing API keys have come from the bypass?

`APIKey` has no creator column, but every creation writes `AuditLog` `API_KEY_CREATED` with the acting user. **Local dev DB: 0 API keys, so nothing to assess locally.** Run this read-only query on every environment that ran the vulnerable code. Rows are candidates for review, not automatic revocation:
```sql
BEGIN READ ONLY;
SELECT k.id, k."organizationId", k."keyPrefix", k."createdAt", k."revokedAt",
       a."userId" AS created_by, u.email, u."isPlatformAdmin"
FROM "APIKey" k
LEFT JOIN "AuditLog" a ON a."resourceId" = k.id::text AND a.action = 'API_KEY_CREATED'
LEFT JOIN "User" u ON u.id = a."userId"
WHERE a."userId" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "OrganizationMember" m
                  WHERE m."organizationId" = k."organizationId" AND m."userId" = a."userId")
   OR u."isPlatformAdmin" = true
ORDER BY k."createdAt";
COMMIT;
```
Note: a key whose creator later legitimately left the org also matches. **No keys were revoked.** Revocation needs your approval after review.

## 6. Tests and actual results

Run against an **isolated** database `neqtra_ai_stage1_test` (created for this, migrated and seeded) and Redis DB index 15. The dev database `neqtra_ai` received only read-only `SELECT`s.

- New `super-admin-security.test.ts`: 12 tests covering A–K (plus impersonation audit attribution, tenant-creation ownership, invite-during-impersonation, and SSE stream closing). **12/12 pass.**
- Same file run against the **original pre-fix code** (scratch copy from the backup): **9 fail**, showing the tests catch the vulnerabilities. E (ended/expired sessions), H (DB default comes from the migration) and K (legitimate access) passed there as expected.
- Full API suite: **79/79 passed on 5 consecutive runs**; one earlier run had a 5 s timeout in `staging-validation.test.ts` under parallel load (passes alone and in later full runs).
- `apps/web` 5/5, `apps/ai-engine` 4/4, `packages/integrations` 4/4.
- `tsc --noEmit`: `packages/types`, `apps/api`, `apps/web`: 0 errors. `prisma validate`: valid. (`prisma format --check` reports pre-existing whitespace alignment; not reformatted, to avoid rewriting unrelated lines.)

Rerun:
```bash
cd apps/api && DATABASE_URL=postgresql://<user>:<pass>@localhost:5433/neqtra_ai_stage1_test?schema=public \
  REDIS_URL=redis://localhost:6379/15 NODE_ENV=test npx vitest run
```

## 7. Remaining risks (not fixed in Stage 1)

1. **Existing admins still hold `'*'`.** They need a manual review (section 4).
2. **Impersonation can still write some sensitive areas:** outbound webhooks (exfiltration path), AI provider credentials, CSV exports and workflows. These writes are now audited per request but not blocked. Extending `rejectDuringImpersonation` changes support capabilities, so it needs your decision.
3. **SSE token is in the query string** and can end up in proxy logs. Streams now also close when the 15-minute access token expires. The client `EventSource` then gets a 401 and stops until the next token refresh (a realtime gap, not a security gap). A client reconnect fix is a UI change for a later stage.
4. **Tokens in `localStorage`.** That includes the admin's own refresh token while impersonating (`adminReturnSnapshot`).
5. **No MFA or step-up authentication for admins.**
6. **Collusion path:** a full admin can demote another admin and then grant that account membership. It takes two deliberate, audited steps.
7. **Operational impact of the new rules:**
   - Only `'*'` admins can manage admins whose scopes differ from their own.
   - `AdminTenantsPage` lets `ownerEmail` be left blank, and the server now rejects that with 400. The UI should mark the field required.
8. **Out of scope and unchanged:** the credit-adjustment race, SSRF gaps, rate limiting, and the other items in the audit.

## 8. Manual verification

1. Log in as a Super Admin who is not a member of org X. Call `GET /api/v1/leads` with `X-Organization-Id: X`. Expect 403.
2. From Admin → Support, impersonate org X. Customer pages work. Switching to another org fails. Every write appears in Admin → Audit logs as `ADMIN_IMPERSONATION_REQUEST`, attributed to you.
3. End the impersonation. The open realtime stream closes within about 30 seconds, and API calls with that token return 401.
4. As an admin holding only `admin:users:manage`, try to give yourself `*`. Expect 403.
5. Revoke a user's sessions. Their current tab gets 401 on its next request, and logging in again works.

## 9. Operational actions required

- Apply the migration in each environment through the normal deploy process (`prisma migrate deploy`). I did not run it anywhere except the throwaway test database.
- Rebuild before deploying.
- Run the admin review and the API-key review queries.
- Optional cleanup of the test artifacts:
  ```bash
  docker exec neqtra-postgres psql -U neqtra -d postgres -c "DROP DATABASE neqtra_ai_stage1_test;"
  ```
  and `redis-cli -n 15 FLUSHDB`.

---

# Stage 1.1 addendum: closing the gaps found in the independent verification

Date: 2026-12-12. No schema or migration changes in this stage. Exact diff: `~/neqtra-backups/pre-stage1.1-20261212-194531/stage1.1-changes.patch`.

| Finding | Fix |
|---|---|
| F1: secondary-account membership | `POST /admin/users/:id/memberships` can no longer add anyone to an org that already has members (`ADMIN_MEMBERSHIP_GRANT_BLOCKED`), raise an existing member's role (`ADMIN_ROLE_ESCALATION_BLOCKED`), or demote/remove the last owner (`LAST_ORG_OWNER_PROTECTED`, also on `DELETE`). Still allowed: lowering a role, bootstrapping an org with zero members, and `POST /admin/tenants` with a customer `ownerEmail`. Customers add members through their own invitations. |
| F2: dormant permissions | Admin permissions can only be set on platform admins, or in the same request that promotes the user (`ADMIN_PERMISSIONS_REQUIRE_ADMIN`). Promotion sets exactly the requested, actor-held permissions and never activates stored values. |
| F3: impersonation outliving its admin | Every impersonated request checks the initiating admin: exists, not disabled, still a platform admin with `admin:impersonate`, and no session revocation after the session started (`auth.ts`). |
| F4: impersonation writes | Deny by default (`middleware/impersonation-policy.ts`); table below. Every impersonated write and every blocked request is audited as `ADMIN_IMPERSONATION_REQUEST` with the real admin as `userId`, plus `blockedByPolicy`, `statusCode` and `completed`. Rows are written on `close`, so aborted requests are recorded too. |
| F5: `/auth/runtime` | No admin bypass: org details only for real members, and impersonation only for its own org. Members of a suspended org still get it, so the suspension banner keeps working. |
| F7: session endpoints | `revoke-sessions` and `recover` refuse targets more privileged than the actor. `recover` now also sets `sessionsRevokedAt`, which kills live access tokens. |
| F8: realtime stream | `close` listener registered before any await; single idempotent cleanup on every path (unsubscribe, timers); interval clamped to 1–60 s; no overlapping re-checks; re-check at exact token expiry. The `unauthorized` event carries `token_expired` or `access_revoked`. On `token_expired` the web hook triggers a normal token refresh and reconnects. |
| AGENCY_ADMIN escalation (pre-existing) | Tenant team routes refuse to invite or assign a role above the actor's own, and refuse to change or remove a member ranked above the actor. |

## What an impersonating admin can do

**Allowed:**
- **Reads:** every GET except the exports below.
- **Writes:**
  - `POST /auth/impersonation/end`, `POST /auth/logout`, and marking notifications read.
  - `PATCH /leads/:id`, `POST /leads/:id/notes`, `POST /pipelines/move-lead`, `PATCH /contacts/:id`.
  - `PATCH /conversations/:id`, and `POST /conversations/:id/assign|notes`.
  - Rejecting AI and workflow approvals.
  - Pausing an AI agent, and cancelling a workflow execution or sequence.
  - `POST /integrations/:id/test|sync`, and `POST /knowledge/retrieve`.

**Blocked (every other write: 71 of the 90 writes reachable with a user token; login/register/refresh and signed provider webhooks don't use one), including:**
- Webhooks, AI provider config and credentials, integration connect and credential rotation, workflow create/edit/publish/execute.
- API keys, billing, team invitations, member changes, invitation acceptance, organization create/edit, workspaces.
- Outbound messages, approvals that send, lead and contact create/import/delete.
- Knowledge uploads and URL fetches, meetings, reports.
- `GET` exports of leads, contacts and reports.

## Tests (isolated DB `neqtra_ai_stage11_test`, Redis DB 14)

- New `super-admin-security-1-1.test.ts`: 20 HTTP-level tests. All pass.
  - Against the pre-1.1 code, 15 fail. The 5 that pass there are controls: legitimate onboarding, exact-grant promotion, a live session, admin hard-delete (already cascaded), and an invalid SSE token.
- `super-admin-security.test.ts`: 3 cases updated for the intended new behavior (impersonated lead create is now blocked; no permissions on non-admins; no console grants into existing orgs).
- Full API suite 99/99 on 3 consecutive runs; web 5/5, ai-engine 4/4, integrations 4/4.
- `tsc --noEmit` clean for all 6 packages; `prisma validate` passes.
