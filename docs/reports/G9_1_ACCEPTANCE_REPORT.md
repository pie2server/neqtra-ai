# G9.1 Independent Acceptance Hardening Report

**Date:** 13 December 2026 · **Author:** Claude Code · **Scope:** G9.1 authorization (Workstreams 1–7) · **Status:** complete; stopped for review. M1 **not applied**.

---

## 1. Executive verdict

**Recommendation: ACCEPT WITH REMEDIATION.**

G9 as delivered was **incomplete** in two places. G9.1 found and fixed both:

- **H2 was still open in a routed page.** G9 fixed only Tenant Control. `AdminOrganizationsPage` (routed at `/admin/organizations` and `/admin/tenants`) still pre-filled the loaded credit balance and sent it back on every plan save. G9.1 removed it, verified in the browser: a balance reduced to 880 after page load stayed at 880.
- **M3 was still open through sibling endpoints.** G9 gated only `GET /admin/organizations/:id`. With only `admin:orgs:read`, these still returned billing-provider IDs, AI usage, audit logs and the API-key count:
  - `GET /admin/tenants/:id`
  - `GET /admin/tenants`
  - `GET /admin/organizations`
  - `GET /admin/overview`
  - `GET /admin/users/:id`

  The user-detail endpoint also returned the audit trail under `users:read`. G9.1 gates all of them; SQL query logs prove the denied data is not even fetched.

With the G9.1 changes I found **no open High or Medium issue in the approved scope**. The remediation this recommendation refers to is the G9.1 change set below, which awaits your review. The remaining items (§4) are low severity or product decisions. M1 is ready for an approval decision (§7).

| Check | Result |
|---|---|
| API suite | 23 files, 150 tests, **5 consecutive clean runs** (after the two test-isolation fixes in §5) |
| Integrations / ai-engine / web | 74 / 4 / 19 |
| **Total** | **29 files, 247 tests** |
| Typecheck | 0 errors in all 7 packages |
| Dependency-ordered build | exit 0 |
| `prisma validate` | valid |
| New G9.1 tests on pre-G9.1 code | the 4 Workstream 2 endpoint tests fail; Workstreams 1 and 3 pass, as expected, since they independently confirm G9's fixes |

## 2. Exact files changed in G9.1

Nothing outside this list was modified. The full patch is at `/Users/apple/neqtra-backups/pre-g91-20261213-005038/g91-changes.patch`.

| File | Change | Lines |
|---|---|---|
| `apps/api/src/modules/admin/admin-access.ts` | **new**: `adminCan()`, `subscriptionBillingOmit()` (Prisma `omit` of billing IDs without `billing:read`) | +9 |
| `apps/api/src/modules/admin/admin.routes.ts` | `/overview`, `/tenants`, `/tenants/:id`, `/users/:id` gated (details in §3) | +43 / −25 |
| `apps/api/src/modules/admin/admin-operations.routes.ts` | `/organizations` and `/organizations/:id`: billing IDs omitted at query level; API-key count needs `security:read` | +5 / −9 |
| `apps/api/src/g9-1-acceptance.test.ts` | **new**: 14 tests for Workstreams 1–3 | +325 |
| `apps/api/src/g9-remediation.test.ts` | Two test-isolation fixes (§5); no assertion weakened except where the claim now waits for an unchanged generation | +22 / −9 |
| `apps/web/src/pages/admin/AdminOrganizationsPage.tsx` | H2: credit input removed, read-only balance; pagination wired (it was stuck on page 1); permission-restricted plan state | +33 / −15 |
| `apps/web/src/components/admin/tenant/TenantProductSection.tsx` | Permission-restricted plan state; `/admin/plans` is not fetched without `billing:manage` | +30 / −4 |
| `apps/web/src/pages/admin/AdminTenantControlPage.tsx` | Directory paginated (50 per page) | +11 / −5 |
| `apps/web/src/lib/api.ts` | `api.getPage()` returns `{ data, meta }`; `rawFetch` gained an optional `envelope` flag. Existing calls are unchanged. | +11 / −3 |
| `apps/web/src/lib/admin-navigation.ts` | `visibleAdminModes()` | +17 |
| `apps/web/src/layouts/AdminLayout.tsx` | Mode switchers (desktop and mobile), logo and breadcrumb root use only permitted modes and pages | +12 / −6 |
| `apps/web/src/admin-navigation.test.ts` | +3 mode-visibility tests | +22 |
| `G9_1_ACCEPTANCE_REPORT.md` | **new**: this report | |

`G9_REMEDIATION_REPORT.md` was not modified. The build rewrote all `dist` folders, including `apps/api/dist` and `apps/web/dist`, as in G9. The database build step re-ran `prisma generate` from the **unchanged** schema; the shared client's checksums are identical before and after.

## 3. G9 findings: independent verification

### Workstream 1: credit ledger

Every write to `Subscription.creditsRemaining` was inventoried:

| Path | Mechanism | Verdict |
|---|---|---|
| Admin adjustment (`POST /ai-usage/credit-adjustments`) | `FOR UPDATE` row lock, balance + ledger in one transaction, idempotency key unique | ✅ |
| Subscription override (`PATCH /tenants/:id/subscription`, credits) | same helper, same lock and transaction | ✅ serialised. ⚠ see §4.1 |
| AI reservation (`reserveAICreditsAndBudget`) | single conditional `UPDATE … WHERE creditsRemaining >= cost` | ✅ cannot overdraw |
| AI release, refunds, `recordAIUsage` | atomic `increment` / `decrement` in a transaction; usage idempotency key unique | ✅ |
| Billing renewal webhook | absolute reset to the plan allotment, deduplicated by `externalEventId` | ✅ intended semantics, not a stale read. ⚠ not ledgered (§4.2) |
| Registration / tenant create | initial balance on create | ✅ |

| New test (real runtime functions, not simulations) | Result |
|---|---|
| 5 admin +100, 10 reservations of 10, 4 usage records of 5, all concurrent from 1,000 | 1,380 exactly; 5 ledger rows, each `after − before = 100` |
| 5 concurrent reservations of 10 against 25 | exactly 2 succeed, 3 get `INSUFFICIENT_AI_CREDITS`, balance 5 |
| Same reservation released twice concurrently | refunded once |
| Usage idempotency key replayed 3× concurrently | deducted once, 1 record |
| **Failure after balance update** (a) ledger insert fails (duplicate key), (b) error thrown after the ledger write | both roll back balance **and** ledger: 550 and 1 row unchanged |

G9's four H1 tests and two H2 tests still pass.

### Workstream 2: authorization completeness

| Endpoint | Before G9.1 (with `orgs:read` / `users:read` / `overview:read` only) | After |
|---|---|---|
| `GET /organizations/:id` | gated by G9, but billing IDs fetched then stripped; API-key count exposed | IDs never selected; count needs `security:read` |
| `GET /tenants/:id` (legacy) | **full subscription with IDs, AI usage totals, audit logs** | same category rules as above; `access` map added |
| `GET /tenants`, `GET /organizations` | billing IDs; API-key count | omitted / gated |
| `GET /overview` | billing IDs of recent orgs | omitted |
| `GET /users/:id` | billing IDs; **audit trail under `users:read`** | IDs omitted; trail needs `security:read` |
| `/billing`, `/subscriptions`, `/ai-usage`, `/audit-logs`, `/security/events`, `/support/tickets`, `/integrations`, `/users`, `/plans` | 403 | 403 (tested) |
| `/integrations` | explicit `select`, no tokens or secrets | unchanged ✅ |

**"Not fetched" proof.** The G9.1 test installs a query-logging Prisma client and records every SQL statement:
- A view-only admin's requests across all four org endpoints issue **no `SELECT`** touching `AuditLog`, `AIUsageRecord`, `AdminCreditAdjustment`, `Invoice`, `PaymentTransaction`, `APIKey`, `TeamInvitation` or `SupportTicket`, and **no statement mentions `externalCustomerId` or `externalSubId`**.
- Positive control: the same request by a full admin does read them.
- Permission combinations tested: billing-only, security+users, AI-only and full. Each unlocks only its own category.

### Workstream 3: configuration concurrency

| Test | Result |
|---|---|
| Publish × 2 racing rollback × 2, five rounds | every round: one `PUBLISHED`, pointer equals it, unique versions |
| Same publish retried 5× concurrently | one 200, four `409 EXPERIENCE_VERSION_NOT_DRAFT`, release notes from the winner |
| Failed operations (rollback of draft → 409, unknown id → 404, re-publish → 409) | id, status, notes, checksum and `publishedAt` of every version unchanged; pointer unchanged; a valid retry then succeeds |
| Historical rows through rollbacks and publishes | version, checksum, `configJson`, `publishedAt` unchanged |
| Code review | `ExperienceConfigVersion` is changed only by publish and rollback, both under the scope advisory lock; there is no update endpoint and validate is read-only |

G9's drafts (1–8), publishes, rollbacks and immutability tests still pass.

### Workstream 4: the nine low-severity findings

| ID | Original finding | Changed file (G9) | Fix | Regression (positive) test | Negative test | Result |
|---|---|---|---|---|---|---|
| L1 | Media `publicUrl` accepted unsafe URLs | `admin-studio.routes.ts` | `isSafeNavTarget` + SSRF check | `/brand/logo.png`, public https → 201 | `//evil`, `/\evil`, `javascript:`, 169.254.169.254 → 400 | ✅ pass |
| L2 | `isSafeNavTarget` allowed `/\host` and tab/newline tricks | `packages/types/src/experience.ts` | WHATWG URL same-origin check | 5 allowed cases | 8 blocked cases | ✅ pass |
| L3 | Announcements with missing or unknown org/plan | `admin-studio.routes.ts` | existence validation | valid ORG/PLAN → 201 | missing → 400, unknown → 404 | ✅ pass |
| L4 | Expired announcements could crowd out live ones | `experience-resolver.ts` | date filter in SQL | live one served | 6 expired not served | ✅ pass |
| L5 | Nav showed pages the admin can't use | `admin-navigation.ts`, `AdminLayout.tsx` (+G9.1 modes, logo, breadcrumb) | permission filter | full admin sees all; per-permission sets | view-only sees only Organizations; Studio hidden; no link to a denied page (browser) | ✅ pass |
| L6 | Credit adjustment key changed per click | `TenantProductSection.tsx` | stable key per intended adjustment | browser: one adjustment applied (880→1380) | browser: two same-tick clicks sent the **same** key, server applied once | ✅ pass (browser evidence; no component-test setup exists, adding one needs a dependency) |
| L7 | Cross-instance cache staleness | `experience-resolver.ts`, `admin-studio.routes.ts` | Redis generation counter | after generation bump, new data served | cache held while generation unchanged | ✅ pass. Redis-down TTL fallback **not** tested |
| L8 | Rollback accepted drafts | `admin-studio.routes.ts` | 409 for draft source | rollback of published → new version | draft → 409, state unchanged | ✅ pass |
| L9 | Tamper test no-op 1 in 256 | `stage1.test.ts` | flip one bit | — | 30/30 runs with random IVs reject tampered ciphertext | ✅ pass |

## 4. Remaining issues

**Credit semantics** (documented, not changed):

1. **The subscription override API still accepts an absolute `creditsRemaining` and `addCredits`.** It's now locked and ledgered, but an API caller sending a stale absolute value still overwrites usage since their read. No UI sends it any more. Each call gets a random idempotency key, so a replayed request applies twice. Recommendation: deprecate the absolute field, or require an expected-balance check.
2. **Not in the admin ledger:** billing-renewal resets and initial balances at creation. AI consumption is recorded in `AIUsageRecord`, not `AdminCreditAdjustment`.

**Authorization decisions for you:**

3. **`admin:orgs:read` still shows the plan, subscription status and current credit balance** (org list, Tenant Control, Overview), and the member roster. I treated these as organization profile. Gating the balance would change four admin pages.

**UI follow-ups:**

4. **Capped pickers.**
   - The header "Tenant Scope" picker loads the first 50 organizations.
   - Pickers built on `/admin/tenants` load the first 100: AI usage, Brand and App studios, Feature flags, Users, Governance.
5. **Credit adjustment panel visibility.** The panel and flag overrides still show to admins without `ai:manage` / `settings:manage`; the server returns 403.
6. **Direct URLs.** Typing a denied page's URL still renders its shell with a 403 error. The server is authoritative.
7. **Unrouted pages.** `AdminTenantsPage.tsx` still contains an absolute credit form, and `SuperAdminPage.tsx` exists too. Neither is routed, so this is dead code; I left both untouched.
8. **Pager labels.** The pager arrow buttons in `AdminDataTable` have no accessible labels (pre-existing).

**Test infrastructure (pre-existing):**

9. **Signup-pause race.** `admin-control-center.test.ts` pauses global signups while other files run in parallel, so any file that registers users can get a 409. I hardened my two test files; `stage1-3a-security.test.ts` hit it once (M1 run 2).
10. **Connection limit.** With the dev stack's 13 connections, 23 parallel test files come close to PostgreSQL's `max_connections = 100`.
11. **Spying on Prisma.** A Vitest `spyOn` on a Prisma `aggregate` returns `undefined`. Don't spy on Prisma delegates; use query logging as `g9-1-acceptance.test.ts` does.

**Schema:**

12. **Pre-existing `updatedAt` default drift** on three studio tables (unchanged, see G9 report §8).

## 5. Test results and environment

| Check | Result |
|---|---|
| API suite (isolated `neqtra_ai_g91_test`, Redis DB 11) | 5 consecutive runs: 23/23 files, **150/150** |
| G9.1 acceptance file alone | 14/14 on 3 consecutive runs |
| Integrations | 74/74 |
| ai-engine | 4/4 |
| Web | 19/19 |
| Typecheck | 7/7 packages, 0 errors |
| `npm run build` | exit 0, twice (the second after the last UI change) |
| `prisma validate` | valid |
| `dist` security check | `ai.runtime.js` still injects `aiProviderFetch` |
| Security regressions | `stage1`, `stage1-3a-security`, `stage1-3a-ollama-trusted`, `stage1-4-security`, `super-admin-security`, `super-admin-security-1-1`, `security-hardening`, `admin-studio`, `admin-control-center`: all inside the 150 |

**Integrity checks on `neqtra_ai_g91_test`:** all 0.
- Ledger rows where `after − before ≠ delta`
- Negative balances
- Scopes with more than one `PUBLISHED` version
- Pointers to non-published versions
- Duplicate version groups (excluding the known pre-fix G8 probe rows)

**Two test-isolation flakes appeared during verification.** Both are in the tests, not the product, and both are fixed:
1. **G9 L7 test.** Parallel G9.1 publishes correctly bumped the shared cache generation mid-test. The "still cached" assertion now applies only while the generation is unchanged.
2. **Signup pause.** The 409 race from §4.9. My helpers retry only that specific 409.

**Environment:**
- Dev DB `neqtra_ai`: not written (13 migrations, no `scopeKey` column).
- Retained `neqtra_ai_g8_test`, `neqtra_ai_g9_m1_test` and Redis DB 12: not modified. They were used only as `CREATE DATABASE … TEMPLATE` sources.
- New disposable resources, left in place: `neqtra_ai_g91_test` (plus 56 "G91 Pager Org" rows for pagination QA), `neqtra_ai_g91_m1api_test`, Redis DBs 10 and 11.
- Backup with a verified restore: `/Users/apple/neqtra-backups/pre-g91-20261213-005038/` (704 files).

## 6. Browser QA results

**Setup:**
- Isolated API on :4100 and web on :5174, against `neqtra_ai_g91_test`.
- Accounts: the view-only admin (`admin:orgs:read`) and the full QA admin. Both exist only in the test DB.
- Both servers were stopped afterwards; the API log has 0 errors and the browser console 0 errors.

| Check | Desktop (1728 px) | Mobile (388 px in a same-origin iframe; the window could not be resized) |
|---|---|---|
| Tenant Control directory, 61 orgs | "Page 1 of 2 · 61 total", 50 rows; page 2 shows 11 | — |
| Platform Organizations page | "Page 1 of 4 · 61 total" (it was stuck on page 1 before) | 20 rows, 0 overflow |
| Mode switcher, view-only admin | Platform + Tenants; Studio hidden; Platform opens `/admin/organizations` | two-column grid, same two modes |
| Mode switcher, full admin | three modes | three-column grid |
| Links visible to the view-only admin | — | only `/admin/organizations` (logo and breadcrumb fixed) |
| Product & Quotas, view-only | read-only plan, status and balance; note; no save; `/admin/plans` not requested | — |
| Organizations → Subscription tab | view-only: note, no inputs; full admin: plan and status only, read-only balance | — |
| **H2 live**: usage after page load, then save | PATCH body `{"planCode":"starter","status":"TRIALING"}`; balance stayed 880; no ledger row | — |
| **L6 live**: same-tick double submit | same idempotency key twice; one adjustment 880→1380 | — |
| All six Tenant Control tabs | 0 overflow, no errors | Overview, Users, Experience, Product, Integrations, Operations: 0 page overflow, 0 off-screen elements, mobile menu present |

Not checked: real device emulation (touch, safe areas), Safari or Firefox, and widths other than 388 and 1728.

## 7. M1 migration review (NOT applied)

**Artifacts** are in `/Users/apple/neqtra-backups/pre-g9-20261212-234319/m1-proposal/`: `migration.sql`, `schema.diff`, `schema.proposed.prisma` and `code-change.diff`. I re-checked them against the current tree: the proposed schema differs from `schema.prisma` only by the M1 change, and both code anchors still match.

**Exact SQL** (`migration.sql`):
1. `ALTER TABLE … ADD COLUMN "scopeKey" TEXT`.
2. Backfill with a `CASE`: `ORG:<orgId>::<domain>::<slug>` / `PLAN:<planId>::…` / `GLOBAL::<domain>::<slug>`.
3. A temp table `_m1_moves`: `ROW_NUMBER()` over (`scopeKey`, `version`) ordered by (`createdAt`, `id`). Later duplicates get `max(version) + n`.
4. `UPDATE` the versions from `_m1_moves`.
5. Insert one `AuditLog` row `EXPERIENCE_VERSION_RENUMBERED` per move, with old and new numbers in `details`.
6. `SET NOT NULL`.
7. Drop the old index, which PostgreSQL truncated to the 63-character name `…_planId_domain_`.
8. `CREATE UNIQUE INDEX "ExperienceConfigVersion_scopeKey_version_key"`.
9. Drop the temp table.

**Exact schema change:** add `scopeKey String`, and replace `@@unique([scopeType, organizationId, planId, domain, slugOrKey, version])` with `@@unique([scopeKey, version])`.

**Duplicate resolution:** the earliest row (`createdAt`, `id`) keeps its number; later rows are renumbered after the scope's maximum, in creation order. Nothing is deleted. Ids, content, checksums, statuses, pointers and publish metadata are unchanged.

**Scope key and uniqueness proof:**
- **Why the old constraint failed:** it can never fire, because every row has a NULL `organizationId` or `planId` and NULLs are distinct.
- **Why `scopeKey` works:** it is non-null and encodes exactly the fields that define a scope, so (`scopeKey`, `version`) is a real constraint.
- **Evidence it matches the app's key** (migrated disposable DB, isolated client):
  - The app wrote 12 drafts concurrently, 4 each for GLOBAL, PLAN and ORGANIZATION, with **0 mismatches** against the SQL formula.
  - Each version's `scopeKey` equals its pointer's `scopeKey`, which comes from the same `buildExperienceScopeKey()`.
  - A duplicate insert was rejected with P2002.

**Audit preservation:** one `AuditLog` row per renumbered version. Release-note text such as "Rollback to v3" is kept verbatim and may mention pre-renumber numbers.

**Rollback limitations:**
- The schema can be reverted: drop the new index and column, recreate the old index.
- Renumbered versions are **not** restored automatically; the old numbers are in `AuditLog`.
- The code change must be reverted together with the schema. Without the code change, the API **does not compile** against the new client (2 × TS2322, verified), so they must ship together.

**Disposable migration test:** see the G9 report, §8. Summary:
- 12 → 12 rows; duplicate groups 2 → 0.
- Content fingerprint identical.
- 7 audit rows.
- Duplicate rejected.
- No new Prisma drift.

**API test against the migrated DB, executed rather than just planned:**
1. **Isolated copy.** I made a copy of the repo with its own `node_modules/@prisma`.
2. **Client generation.** I applied the proposed schema and the 2-line code change **in the copy only** and generated the client there. The shared `node_modules/.prisma/client` is **byte-identical** before and after (18 files compared).
3. **Disposable database.** `neqtra_ai_g91_m1api_test` is a clone of the already-migrated `neqtra_ai_g9_m1_test`, so no migration was applied by me.
4. **Copy typecheck:** passes.
5. **Full API suite in the copy**, with Prisma pools capped at 4 connections:
   - Runs 1, 3, 4 and 5: 150/150.
   - Run 2: 149/150. The one failure was the pre-existing signup-pause 409 in `stage1-3a-security.test.ts` (§4.9), unrelated to M1.
6. **Integrity after the runs:** 0 duplicates, 0 formula mismatches, 0 pointer/version key mismatches, 0 pointers to non-published versions, 0 scopes with more than one `PUBLISHED`.

**Outstanding M1 risks:**
- Applying M1 to `neqtra_ai` needs a migration folder in the repo, plus regenerating the **shared** client at a coordinated moment with Antigravity.
- The dev DB has 0 version rows, so no renumbering would happen there.

## 8. Git status before and after

| Item | Detail |
|---|---|
| HEAD | `98c98d4` (unchanged) |
| Before | 249 entries, identical to the end of G9 |
| After | 251 entries |
| New untracked entries | `apps/api/src/g9-1-acceptance.test.ts`, `apps/api/src/modules/admin/admin-access.ts` (this report adds one more once written) |
| Modified files | all already modified or untracked before G9.1, so the porcelain list didn't otherwise change |
| Staged | 0 files |

## 9. Confirmation

Nothing was staged, committed, pushed or deployed. No migration was applied to any database; the only migrated database used is a clone of the one G9 already migrated. The dev database `neqtra_ai` and Redis DB 0 were not written. Retained test databases and Redis DB 12 were not modified or deleted. No test resources were deleted. No dependencies were added or upgraded. `G9_REMEDIATION_REPORT.md` is unchanged.

## 10. Recommendation

**ACCEPT WITH REMEDIATION.** Accept G9 together with the G9.1 change set in §2, which closes the H2 and M3 gaps G9 missed and the four Workstream 5 usability items. Before that I recommend your review of:
- the §4.1 deprecation of absolute balance writes;
- the §4.3 decision on showing balances under `orgs:read`.

M1 is ready for an approval decision; I have not applied it.
