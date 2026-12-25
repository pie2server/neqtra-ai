# G9 Remediation Report: verified G8 findings

**Date:** 12 December 2026 · **Author:** Claude Code · **Status:** remediation complete. M1 migration prepared but **not applied**. Stopped for review.

---

## 0. Summary

| Finding | Severity | Status | Regression tests (`g9-remediation.test.ts`) | Fails on pre-G9 code? |
|---|---|---|---|---|
| H1: concurrent credit adjustments lose updates | High | **Fixed** | 4 tests | 2 of 4 (the other 2 test behaviour that was already correct) |
| H2: stale credit balance on Product & Quotas save | High | **Fixed** | 2 tests | 1 of 2 (see §2) |
| M3: organization detail exposes data beyond `admin:orgs:read` | Medium | **Fixed** | 2 tests | 2 of 2 |
| M2: concurrent publish/rollback leaves several `PUBLISHED` versions | Medium | **Fixed** | 2 tests | 2 of 2 |
| M5: re-publishing rewrites a historical version | Medium | **Fixed** | 1 test | yes |
| M1: duplicate version numbers | Medium | **Code fixed** (locked numbering). DB constraint **proposed, not applied** (§8). | 1 test | yes |
| L1–L9 | Low | **All 9 fixed** | 5 API tests + 3 web tests + the fixed L9 test | L1–L4, L7, L8 fail on old code |
| M4: Tenant Control directory capped at 50 | Medium | **Not in G9 scope, not changed** | — | — |

**Result:** 14 of the 17 new API tests fail on the pre-G9 code; all 17 pass now. For those runs, the pre-G9 backup was extracted with its own package links and run against the same isolated database.

| Check (run by me) | Result |
|---|---|
| Full API suite | 22 files / **136 tests passed** on 3 consecutive runs |
| Integrations | 74/74 |
| ai-engine | 4/4 |
| Web | 16/16 |
| Totals | **28 files, 230 tests** |
| Typecheck | 0 errors in all 7 packages |
| Dependency-ordered `npm run build` | exit 0 |
| `prisma validate` | valid |
| API `dist` | `ai.runtime.js:13` still injects `aiProviderFetch` |

**Environment**

| Item | Detail |
|---|---|
| Test database | All database-writing tests ran on the isolated `neqtra_ai_g8_test` with Redis DB 12 |
| M1 migration test | Ran on a new disposable clone, `neqtra_ai_g9_m1_test`, and in a rolled-back transaction |
| Dev database `neqtra_ai` | Not written to: still 13 migrations, no `scopeKey` column |
| Git | Nothing staged, committed or deployed |
| Backup | `/Users/apple/neqtra-backups/pre-g9-20261212-234319/` (696-file manifest, restore verified) |
| Full patch | `g9-changes.patch` in the backup directory |

---

## 1. H1: credit adjustments are atomic and ledgered

**Root cause.** `POST /admin/ai-usage/credit-adjustments` read `Subscription.creditsRemaining` with a plain `findUnique` inside a READ COMMITTED transaction. It then wrote back an absolute `before + delta`, so concurrent requests, or AI usage running between the read and the write, were overwritten. G8 measured 6 × +100 from 1,000 ending at 1,100.

**Fix.**
- New `apps/api/src/lib/credit-ledger.ts`, with `applyLedgeredCreditChange(tx, …)`. It:
  1. Locks the subscription row: `SELECT … FROM "Subscription" WHERE "organizationId" = $1 FOR UPDATE`.
  2. Computes the new balance from the **locked** current value.
  3. Rejects negative results with `400 NEGATIVE_CREDIT_BALANCE`.
  4. Updates the balance.
  5. Writes the `AdminCreditAdjustment` row in the same transaction, so `balanceAfter = balanceBefore + delta` always holds.
- AI usage deducts with an atomic `decrement` update, which waits on the same row lock, so nothing is lost in either direction.
- The endpoint now calls the helper. The idempotency check and duplicate-key handling are unchanged.

**Tests**

| Test | Result |
|---|---|
| Six simultaneous +100 from 1,000 | 1,600, with six ledger rows chained 1000→1100→…→1600 |
| Four +50 adjustments racing four AI deductions of −25 | 1,100 exactly |
| −500 against a balance of 300 | 400, balance unchanged, no ledger row |
| Same idempotency key sent 3× concurrently | Applied once; others return `duplicate: true` |

**Files:** `apps/api/src/lib/credit-ledger.ts` (new); `apps/api/src/modules/admin/admin-operations.routes.ts`.

## 2. H2: Product & Quotas saves never overwrite the balance

**Root cause.** `TenantProductSection` loaded `creditsRemaining` into the form and **always** sent it with plan or status saves. `PATCH /admin/tenants/:id/subscription` then wrote that absolute value outside the credit ledger.

**Fix.**
- **Frontend.** The plan-override form no longer has or sends a credit field. It shows the current balance read-only and points to *Atomic AI Credit Adjustment*.
- **L6, same file.** The adjustment's idempotency key is now created once per intended adjustment, so a double-click or retry is deduplicated. Changing the values, or a successful apply, starts a new key.
- **Server (defence in depth).** API callers can still send `creditsRemaining` or `addCredits`; the existing `admin-dashboard.test.ts` uses that. Those values now go through `applyLedgeredCreditChange`, under the row lock and in one transaction with the plan and status update, and are recorded in `AdminCreditAdjustment`.

**Tests**

| Test | Result |
|---|---|
| Admin loads organization detail (balance 1,000), tenant consumes 120, admin saves plan `growth` + `ACTIVE` with exactly the new frontend payload | Balance 880; no ledger row |
| `addCredits: 500` racing a 40-credit deduction, then an absolute `creditsRemaining: 2000` | 1,460, then 2,000; ledger deltas `[500, 540]` |

The first H2 test also passes on the old server code, because it sends the new frontend payload. That fix lives in the UI, so for the UI part the evidence is the browser check in §7 (the balance is read-only) plus source review. The second test fails on the old code.

**Files:** `apps/web/src/components/admin/tenant/TenantProductSection.tsx`; `apps/api/src/modules/admin/admin.routes.ts`.

## 3. M3: organization detail RBAC

**Root cause.** `GET /admin/organizations/:id` required only `admin:orgs:read`, yet returned billing, AI usage, audit logs, API keys, invitations, support, integrations and billing-provider identifiers.

**Fix.** Each category now needs the same permission as its dedicated admin page, checked server-side. A category the caller can't see is **not queried at all**.

| Category | Permission required |
|---|---|
| Invoices, payments, subscription `provider`, `externalSubId`, `externalCustomerId` | `admin:billing:read` |
| AI usage aggregates, records, credit adjustments | `admin:ai:read` |
| Integrations, webhook failures | `admin:integrations:read` |
| Audit logs, API keys | `admin:security:read` |
| Invitations | `admin:users:read` |
| Support tickets | `admin:support:read` |

Response shapes are unchanged: denied categories come back empty. A new `access` map says which categories were withheld. Tenant Control shows a notice naming them, so an empty list isn't mistaken for "no data".

**Tests:**
- A view-only admin receives the profile and members, but every gated block is empty and the billing customer ID is absent.
- That admin still gets 403 on `/admin/billing`.
- A full admin still sees everything.
- `billing:read` unlocks billing only.

**Files:** `admin-operations.routes.ts`; `apps/web/src/components/admin/tenant/types.ts`; `apps/web/src/pages/admin/AdminTenantControlPage.tsx`.

## 4. M2, M5, L8, plus the code part of M1: configuration versions

**Root cause.** Draft numbering, publish and rollback each ran read-then-write with no serialisation:
- Duplicate version numbers appeared (G8: 5 duplicates in 8 drafts).
- Several `PUBLISHED` rows were left, because each transaction archived "the others" from its own snapshot.
- Publish accepted any status, so re-publishing rewrote archived history.
- Rollback accepted never-published drafts and skipped the scope check.

**Fix** (`admin-studio.routes.ts`):
- `lockExperienceScope(tx, scopeKey)` takes `pg_advisory_xact_lock(hashtextextended(scopeKey, 0))`. Draft numbering, publish and rollback for one scope now run one at a time; other scopes are unaffected, and the lock is released on commit or rollback.
- **Publish** re-reads the version under the lock and accepts only `DRAFT`. Anything else returns `409 EXPERIENCE_VERSION_NOT_DRAFT`, so published and archived rows are immutable. Restoring an old version goes through rollback, which creates a new version.
- **Rollback** refuses `DRAFT` sources (`409 EXPERIENCE_ROLLBACK_SOURCE_DRAFT`) and now runs `assertScopeAllowedForDomain`.
- **Draft** assigns `max(version) + 1` under the scope lock.

**Tests**

| Test | Result |
|---|---|
| 8 concurrent drafts | Versions 1–8 |
| 3 concurrent publishes | Exactly one `PUBLISHED`, equal to the active pointer |
| 3 concurrent rollbacks | One `PUBLISHED`, unique versions |
| Re-publish of published or archived | 409; `releaseNotes` and `publishedAt` unchanged; restore works as v3 |
| Rollback of a draft | 409 |

Every UI caller already publishes only drafts (Brand, Website and App studios, Tenant Experience, Releases), so no frontend change was needed.

**Database integrity after all runs:** 0 scopes with more than one `PUBLISHED` version, and 0 pointers to non-published versions. The only remaining duplicates are the pre-fix G8 probe rows, used below as the migration sample.

## 5. Low-severity findings

| ID | Fix | File | Test |
|---|---|---|---|
| L1 | Media `publicUrl` must pass `isSafeNavTarget` (same-origin path or http(s)); absolute URLs still go through `assertSafeExternalUrl` | `admin-studio.routes.ts` | `//evil`, `/\evil`, `javascript:` and metadata IP → 400; `/brand/logo.png` and a public https URL → 201 |
| L2 | `isSafeNavTarget` resolves relative paths with the WHATWG URL parser (the same rules browsers use) and requires the same origin. That blocks `/\host`, `/\\host`, `/<tab>/host` and `/<newline>/host`. | `packages/types/src/experience.ts` | 5 allowed and 8 blocked cases |
| L3 | An `ORGANIZATION` announcement needs an existing organization, and a `PLAN` announcement an existing plan code | `admin-studio.routes.ts` | 400 or 404 for each bad case, 201 for valid ones |
| L4 | Announcement `startsAt`/`endsAt` filtering moved into SQL in both resolvers, so expired rows can't fill the `take` limit | `experience-resolver.ts` | 6 expired plus 1 live → only the live one is served |
| L5 | Sidebar and command palette are filtered by the permission each page's API enforces | `lib/admin-navigation.ts`, `layouts/AdminLayout.tsx` | `admin-navigation.test.ts` (3 tests), plus the browser check in §7 |
| L6 | Stable idempotency key per intended adjustment | `TenantProductSection.tsx` | Source review; server dedup proven by the H1 replay test |
| L7 | Publishing bumps a shared Redis counter (`experience:config:generation`); every instance drops its cached public config when the counter moves. Without Redis, the 15 s TTL still applies. | `experience-resolver.ts`, `admin-studio.routes.ts` | Simulated another instance's change plus a counter bump → the cache refreshes |
| L8 | See §4 | | |
| L9 | Tamper test flips one bit instead of writing `ff`, which did nothing 1 time in 256 | `apps/api/src/stage1.test.ts` | Deterministic now |

## 6. Security preservation

No Stage 1, 1.1, 1.3A or 1.4 file was changed except where listed above:
- `secure-fetch`, `ssrf.ts`, `org-ownership.ts`, `impersonation-policy.ts` and `ai.runtime.ts` are untouched.
- `requireAdminPermission`, impersonation blocks and preview gating are unchanged.

The whole security regression set passes inside the 136/136 runs:
- `stage1`, `stage1-3a-security`, `stage1-3a-ollama-trusted`, `stage1-4-security`;
- `super-admin-security`, `super-admin-security-1-1`, `security-hardening`;
- `admin-studio`, `admin-control-center`.

## 7. Browser verification

The browser check ran against a separate API (port 4100) and web server (port 5174) on the isolated database. Both were stopped afterwards. I signed in as a throwaway admin holding only `admin:orgs:read`:

- **Sidebar:** shows only *Organizations*.
- **Tenant Control:** the notice reads "Your admin role can't view: billing, AI usage & credits, integrations, audit logs & API keys, invitations, support tickets."
- **Product & Quotas:** the credit balance is read-only, with the pointer to the adjustment panel.
- **Overflow:** 0 px horizontal.
- **Errors:** no API errors in the server log. The only console error came from a browser extension, not the app.

Not checked in the browser: mobile widths, and a full-admin plan save. The full-admin save is covered by the API test in §2.

## 8. M1 migration proposal: NOT APPLIED, needs your approval

All artifacts are in `/Users/apple/neqtra-backups/pre-g9-20261212-234319/m1-proposal/`: `migration.sql`, `schema.diff`, `schema.proposed.prisma` and `code-change.diff`. None of them are in the repository, so `prisma migrate deploy` can't pick them up.

**1. Schema change.** In `ExperienceConfigVersion`:
- add `scopeKey String`;
- replace `@@unique([scopeType, organizationId, planId, domain, slugOrKey, version])` with `@@unique([scopeKey, version])`.

Why: the current index can never fire, because every row has a NULL `organizationId` or `planId` and PostgreSQL treats NULLs as distinct. A non-null `scopeKey` is Prisma-native, unlike `NULLS NOT DISTINCT`, which Prisma 6.19 can't express.

**2. Migration SQL, in this order:**
1. Add `scopeKey` and backfill it in exactly the `buildExperienceScopeKey()` format.
2. Renumber duplicates into a temp table: the earliest row of each (`scopeKey`, `version`) group keeps its number; later rows move after the scope's highest version, in creation order.
3. Write one `AuditLog` row per renumber, recording old and new versions.
4. Set `scopeKey` to `NOT NULL`.
5. Drop the old index. PostgreSQL truncated its name to `…_planId_domain_`, so the SQL uses that.
6. Create `ExperienceConfigVersion_scopeKey_version_key`.

**3. Existing duplicates (checked read-only)**

| Database | Rows | Duplicate groups | Extra rows |
|---|---|---|---|
| Dev `neqtra_ai` | 0 | 0 | 0 |
| Isolated `neqtra_ai_g8_test` | 12 | 2 | 7 (from the G8 race probe) |

**4. Data preservation**

| Preserved | Changed |
|---|---|
| Rows, ids, content, checksums, statuses, active pointers, publish metadata | Only the `version` integer of later duplicates |

Each renumber is recorded in `AuditLog` (`EXPERIENCE_VERSION_RENUMBERED`). Release notes such as "Rollback to v3" keep their original text.

**5. Constraints and indexes.**
- Unique (`scopeKey`, `version`) is enforced by PostgreSQL.
- The existing lookup indexes stay.
- Application numbering is already serialised by the scope lock (§4); the constraint is the backstop.

**6. Rollback limitations.**
- Schema rollback is possible: drop the new index and column, then recreate the old index.
- Renumbered `version` values aren't restored automatically, though the old numbers are in `AuditLog.details`.
- Code that writes `scopeKey` must be reverted together with the schema.

**7. Test evidence** (disposable clone `neqtra_ai_g9_m1_test` of the isolated database)

| Check | Before | After |
|---|---|---|
| Rows | 12 | 12 |
| Duplicate groups | 2 | **0** |
| Content fingerprint (md5 of id, status, checksum, configJson) | `de73283c…` | `de73283c…` (identical) |
| Probe scope versions | `1,2,3,3,3,3,3,3,4,4,4` | `1,2,…,11` |
| Pointers whose `scopeKey` matches their version | 2/2 | 2/2 |
| Renumber audit rows | — | 7 |
| Null `scopeKey` | — | 0 |
| Inserting a duplicate (`scopeKey`, `version`) | — | **rejected**: `Key ("scopeKey", version)=(GLOBAL::WEBSITE_PAGE::g8race-…, 2) already exists` |
| Final SQL in `BEGIN … ROLLBACK` on the isolated database | — | succeeded, nothing persisted |
| `prisma migrate diff` (migrated clone vs proposed schema) | — | no new drift. It also clears a pre-existing truncated-index-name drift. |

The diff also shows remaining drift that existed before G9 and is **not caused by M1**: `updatedAt` defaults on `ExperienceConfigVersion`, `ExperienceActivePointer` and `PlatformAnnouncement` (DB `DEFAULT now()` versus `@updatedAt`). It comes from the enterprise-studio migration and should be reconciled separately.

**Code that ships with the migration** (`code-change.diff`): set `scopeKey` on the two `experienceConfigVersion.create` calls in `admin-studio.routes.ts` (draft and rollback). It's not applied, because the column doesn't exist yet and the code wouldn't compile against the current Prisma client.

**Not yet tested:** the API running against the migrated schema. That needs the Prisma client regenerated, and regenerating rewrites the shared `node_modules/.prisma`, so I didn't do it before approval.

## 9. Files changed in G9

**Created**
- `apps/api/src/lib/credit-ledger.ts`
- `apps/api/src/g9-remediation.test.ts`
- `apps/web/src/admin-navigation.test.ts`
- `G9_REMEDIATION_REPORT.md`

**Modified**

| File | Lines added / removed |
|---|---|
| `apps/api/src/modules/admin/admin-operations.routes.ts` | +52 / −49 |
| `apps/api/src/modules/admin/admin-studio.routes.ts` | +78 / −17 |
| `apps/api/src/modules/admin/admin.routes.ts` | +32 / −15 |
| `apps/api/src/modules/studio/experience-resolver.ts` | +33 / −4 |
| `apps/api/src/stage1.test.ts` | +4 / −1 |
| `apps/web/src/components/admin/tenant/TenantProductSection.tsx` | +22 / −12 |
| `apps/web/src/components/admin/tenant/types.ts` | +2 |
| `apps/web/src/layouts/AdminLayout.tsx` | +22 / −6 |
| `apps/web/src/lib/admin-navigation.ts` | +42 |
| `apps/web/src/pages/admin/AdminTenantControlPage.tsx` | +10 |
| `packages/types/src/experience.ts` | +10 / −1 |

**Rebuilt by `npm run build`:** all package `dist` folders, including `apps/api/dist` and `apps/web/dist`.

**Not changed:** the schema, migrations, the dev database, `.env`, dependencies and Redis DB 0.

## 10. Remaining risks and open items

1. **M1 is not enforced in the database yet.** Duplicates are prevented only by the application lock until the migration is approved and applied.
2. **M4 is still open:** the Tenant Control directory shows the first 50 organizations. It wasn't in the approved G9 scope.
3. **Mode switcher not filtered:** the sidebar and palette are filtered, but the mode switcher still offers Studio or Tenant to admins without those permissions, and the server answers 403. The organizations *list* endpoint, as opposed to the detail endpoint, still shows plan and credit balance with `admin:orgs:read`; I judged that profile-level, but it's your call.
4. **Empty Plan Tier dropdown:** for admins without `admin:billing:read`, the dropdown on Product & Quotas is empty because `/admin/plans` returns 403. Saving would also be refused, which is correct, but the form shouldn't be offered to them.
5. **Pre-existing Prisma drift** in `updatedAt` defaults on three studio tables, described in §8.
6. **L7 without Redis:** when Redis is down, cross-instance staleness falls back to the 15 s TTL.
7. **Test resources still exist; cleanup is out of scope:**
   - `neqtra_ai_g8_test`, which now also holds two QA admins and G9 test data;
   - `neqtra_ai_g9_m1_test`, the migrated clone;
   - `neqtra_ai_stage13a_test`;
   - Redis DB 12, which now holds `experience:config:generation`.
