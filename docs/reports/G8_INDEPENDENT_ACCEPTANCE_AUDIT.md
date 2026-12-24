# G8 Independent Acceptance Audit: Enterprise Platform Control Center (G1–G7)

| | |
|---|---|
| **Auditor** | Claude Code, acting as an independent reviewer. I did not implement any of G1–G7. |
| **Date** | 12 December 2026 |
| **Repository state** | `master` at `98c98d4`. 243 Git status entries, 0 staged. Git status was identical at the start and the end of the audit. |
| **Inputs** | `docs/PHASE_G_ENTERPRISE_CONTROL_CENTER_REPORT.md` (implementation report) and `enterprise_platform_control_center_plan.md` (approved plan) |
| **Mode** | Read-only. No source, test, schema or configuration file was changed. This report is the only file added to the repository. |

### How this audit was run

| Area | Detail |
|---|---|
| **Test database** | All runtime testing ran against a new isolated database, `neqtra_ai_g8_test`, with Redis DB 12. Before use it was migrated and seeded. |
| **Runtime probes** | Ran from a script outside the repository. |
| **Untouched** | `neqtra_ai`, Redis DB 0 and the other Redis databases were not written to. |
| **Builds** | No build was run, because a build would overwrite `dist`. |
| **Browser** | Browser QA used a separate API on port 4100 and web server on port 5174, both pointed at the isolated database. Both were stopped afterwards. |

---

## 1. Executive verdict

**Verdict: ACCEPTED WITH REMEDIATION. Not production-ready until H1, H2 and M1–M3 are fixed.**

**What works.** G1–G7 is a real, server-backed implementation, not a mock-up.

- Each of the three modes has its own route tree.
- Studio edits go through server validation, versioning and publishing to the live public site. I published a Website Studio change and it appeared on the public homepage.
- Tenant Control reads real per-organization data.
- Every new admin route carries a server-side permission check.
- No earlier security work (Stages 1, 1.1, 1.3A and 1.4) has regressed.

**What doesn't work.** I proved two classes of defect at runtime:

- **Credit balance integrity (High).**
  - Concurrent admin credit adjustments lose updates: 6 × +100 recorded in the ledger resulted in only +100 on the balance.
  - Saving a tenant's subscription writes back a stale absolute credit balance, outside the ledger.
- **Configuration engine concurrency (Medium).**
  - The version-uniqueness constraint never takes effect, because the indexed columns are nullable.
  - Concurrent drafts, publishes and rollbacks produce duplicate version numbers and more than one `PUBLISHED` version per scope.

---

## 2. Feature matrix (G1–G7)

| Area | Claim | Evidence level | Result |
|---|---|---|---|
| Three-mode switcher, mode-scoped routes | Platform / Studio / Tenant | Source (`App.tsx:226-251`, `lib/admin-navigation.ts`) plus browser | ✅ Works |
| Direct-URL authorization | Admin-only | Source (`AdminRoute`, `App.tsx:96-133`; `adminRouter.use(requireAuth, requirePlatformAdmin)`, `admin.routes.ts:68`). The customer redirect was verified in a browser earlier this session. | ✅ |
| Navigation filtered by admin permission | Implied by the RBAC plan (§10) | Source | ❌ Not filtered (L5) |
| Breadcrumbs, scope header, tenant context | | Browser (desktop) | ✅ |
| Mobile navigation (390 px) | Report claims 0 px overflow | **Not verified.** Browser session ended before mobile testing. | ⚪ |
| Command palette (`Cmd+K`) | | Source only | ⚪ |
| Platform Control screens | 19 screens | Browser: overview, organizations, users, plans (0 px overflow, no error alerts). Source: route permissions. | ✅ Spot-checked |
| Website Studio: draft → validate → publish → live site | | **Runtime end to end:** published a heading and it rendered on `/` | ✅ |
| Brand, App and Component Registry studios | | Source (API calls only) | ⚪ Partially reviewed |
| Releases, rollback | | Runtime probe | ⚠️ Works, but has concurrency defects (M1, M2, M6) |
| Tenant Control: 6 sections | | Browser (overview) plus source for every mutation | ✅ Wired to real APIs |
| Invitation listing and revoke; `tokenHash` hidden | | Runtime: `tokenHash` absent. Source: revoke scoped by `organizationId`. | ✅ |
| AI credit adjustment "atomic" | | **Runtime: lost updates** | ❌ H1 |
| Product & Quotas save | | Source | ❌ H2 |
| Tenant directory | | Source: capped at 50, no search or pagination | ⚠️ M4 |
| Runtime precedence ORG → PLAN → GLOBAL → DEFAULT | | Source (`experience-resolver.ts:196-214`) | ✅ |
| Preview isolation (customers and impersonators cannot preview) | | Runtime (customer preview ignored) plus source (`auth.routes.ts:550-556`) | ✅ |
| Customer app uses published experience | | Source (`AppShell.tsx:196-204, 767`; `OverviewPage.tsx:79-83`) | ✅ |

---

## 3. Findings

### High

**H1: Admin credit adjustments lose concurrent updates; the ledger and the balance diverge**

| | |
|---|---|
| **File** | `apps/api/src/modules/admin/admin-operations.routes.ts:715-800` |
| **Cause** | Inside the transaction, the code reads `subscription.creditsRemaining` with `findUnique`, then writes back an absolute `sub.creditsRemaining + delta`. Under READ COMMITTED, concurrent transactions read the same starting balance. The same lost update also hits concurrent AI credit consumption. |
| **Runtime proof** | Starting balance 1000. Six concurrent `+100` adjustments, each with a unique idempotency key, all returned **201**. Final balance was **1100**, where 1600 was expected. Six `AdminCreditAdjustment` rows each record `balanceBefore = 1000`. |
| **Impact** | The financial ledger no longer matches the balance. Concurrent consumption can be silently undone, granting free credits, or concurrent grants can be lost. |
| **Fix** | Either lock the row with `SELECT … FOR UPDATE` on `Subscription` before reading, or use an atomic `update … creditsRemaining: { increment: delta }` with a `creditsRemaining >= -delta` guard through `updateMany`. Then take `balanceBefore` and `balanceAfter` from the returned row. |
| **Verify** | Re-run the six-way concurrent probe and expect a balance of 1600. Also run adjustments concurrently with an AI-usage deduction. |

**H2: Saving "Product & Quotas" overwrites the credit balance with a stale value, outside the ledger**

| | |
|---|---|
| **Files** | `apps/web/src/components/admin/tenant/TenantProductSection.tsx:32-60`; `apps/api/src/modules/admin/admin.routes.ts:747-830` |
| **Cause** | The form pre-fills `creditsRemaining` when the page loads and **always** sends it with any plan or status change. The server stores it as an absolute value. That change only reaches `AuditLog`, never `AdminCreditAdjustment`. |
| **Impact** | A routine plan change silently reverts every credit consumed or granted since the page loaded, and the change bypasses the credit ledger. Verified from source; not reproduced at runtime. |
| **Fix** | Send `creditsRemaining` only when the field was edited, or remove it from this form and route balance changes through the credit-adjustment endpoint. Server-side, record any absolute override as an `AdminCreditAdjustment` inside the same locked transaction. |
| **Verify** | Load the page, consume credits from another session, then change the plan. The balance must keep the consumption. |

### Medium

**M1: Version-number uniqueness is never enforced; concurrent drafts get duplicate versions**

| | |
|---|---|
| **Files** | `packages/database/prisma/schema.prisma` (`@@unique([scopeType, organizationId, planId, domain, slugOrKey, version])`); `migrations/20261212233000_enterprise_platform_studio/migration.sql:44`; `admin-studio.routes.ts:183-209` |
| **Cause** | Every row has a NULL in `organizationId` or `planId`, and PostgreSQL treats NULLs as distinct, so the unique index never fires. The next version number is computed outside any transaction or lock. |
| **Runtime proof** | Eight concurrent drafts produced versions `[1,3,3,2,3,3,3,3]`: **5 duplicates**. |
| **Fix** | Either use a unique index with `NULLS NOT DISTINCT` (PostgreSQL 15 or later; this needs a new migration and your approval), or index on `scopeKey + version`. Assign the version under a per-scope advisory lock. |
| **Verify** | Rerun the concurrent-draft probe and expect distinct versions or a clean conflict response. |

**M2: Concurrent publishes and rollbacks leave several `PUBLISHED` versions per scope**

| | |
|---|---|
| **File** | `admin-studio.routes.ts:279-347, 365-454` |
| **Cause** | Each transaction archives the *other* published rows using its own snapshot, so two transactions racing never see each other. |
| **Runtime proof** | Two concurrent publishes left **2** `PUBLISHED` rows. After three concurrent rollbacks there were **3**. Rollback also created **7** duplicate version numbers. |
| **Impact** | The active pointer stays consistent, because the last writer wins and the resolver reads only the pointer. But the Releases view and the audit history show several "live" versions. |
| **Fix** | Take a per-scope lock (advisory lock on `hashtext(scopeKey)`, or `FOR UPDATE` on the pointer row) at the start of publish and rollback. Read `existing` inside the transaction. |
| **Verify** | Concurrent publish and rollback probes leave exactly one `PUBLISHED` row per scope. |

**M3: Least-privilege bypass: `admin:orgs:read` returns billing, AI-usage, audit and security data**

| | |
|---|---|
| **File** | `admin-operations.routes.ts:108-312` |
| **Runtime proof** | An admin holding only `admin:orgs:read` gets **403** on `/admin/billing` and `/admin/ai-usage`. The same admin gets **200** on `/admin/organizations/:id`, which includes `billing` (invoices and payments), `aiUsage` (including credit adjustments), `activity` (audit logs), `security` (API keys) and `subscription` (external customer IDs). |
| **Fix** | Include each block only when the caller holds the matching permission (`admin:billing:read`, `admin:ai:read`, `admin:security:read`). Show a "no permission" state in the UI. |
| **Verify** | Rerun the `orgs:read`-only probe; the response must contain none of those blocks. |

**M4: Tenant Control directory shows only the first 50 organizations, with no search or pagination**

| | |
|---|---|
| **File** | `apps/web/src/pages/admin/AdminTenantControlPage.tsx:40-43` |
| **Impact** | Tenants beyond 50 can't be selected in Mode 3; they're reachable only by direct URL. |
| **Fix** | Reuse the server-side search and pagination parameters that `/admin/organizations` already supports. |

**M5: Publishing an already-published or archived version rewrites its history**

| | |
|---|---|
| **File** | `admin-studio.routes.ts:307-315` |
| **Runtime proof** | Re-publishing an `ARCHIVED` version replaced its `releaseNotes`: `null` became `"rewritten history"`. |
| **Impact** | Contradicts the "version immutability" claim. |
| **Fix** | Allow publish only from `DRAFT`. To restore older content, use rollback, which creates a new version. |

### Low

| ID | Finding | File | Evidence | Fix |
|---|---|---|---|---|
| L1 | Media `publicUrl` values starting with `//` or `/\` are accepted without validation. They are protocol-relative URLs, so the image loads from an external host. | `admin-studio.routes.ts:542-544` | Runtime: both returned **201** | Require `startsWith('/') && !startsWith('//') && !startsWith('/\\')`, or parse with `new URL(value, base)` and check the origin |
| L2 | `isSafeNavTarget('/\\evil.example')` returns true, but browsers treat `/\` as `//`. That's an open redirect in admin-authored navigation and CTA links. | `packages/types/src/experience.ts:213-223` | Source | Reject a backslash in position 2, and normalise `\` to `/` before checking |
| L3 | An `ORGANIZATION` announcement with no `organizationId`, or a `PLAN` announcement with an unknown `planCode`, is accepted and then never shown | `admin-studio.routes.ts:621-684` | Runtime: **201** for both | Validate in the Zod schema; check that the organization or plan exists |
| L4 | The public resolver takes 5 announcements *before* filtering out expired ones, so expired announcements can crowd out active ones | `experience-resolver.ts:91-99, 121-122` | Source | Put `endsAt` in the `where` clause |
| L5 | Admin sidebar and command palette aren't filtered by `adminPermissions`, so least-privilege admins see pages that return 403 | `layouts/AdminLayout.tsx`, `lib/admin-navigation.ts` | Source (no permission checks present) | Filter navigation items with `hasAdminPermission` |
| L6 | The credit-adjustment idempotency key is generated from `Date.now()` inside `mutationFn`, so retries aren't deduplicated | `TenantProductSection.tsx:68-73` | Source | Generate the key once per form submission |
| L7 | Experience cache invalidation is per-process; other API instances serve stale config for up to 15 s | `experience-resolver.ts:37-47` | Source | Document it, or broadcast invalidation over Redis pub/sub |
| L8 | Rollback can promote a never-published `DRAFT`, and it skips `assertScopeAllowedForDomain` | `admin-studio.routes.ts:365-368` | Source | Restrict rollback sources to `PUBLISHED` or `ARCHIVED`, and add the scope check |
| L9 | Pre-existing flaky test: the AES "tamper" test does nothing when the ciphertext already ends in `ff` (1 in 256 chance) | `apps/api/src/stage1.test.ts:57` (Stage 2 code) | Failed once in 2 runs | Flip a bit instead of overwriting characters |

### Process observations (not code defects)

- **P1 — dev database migrated:** the uncommitted migrations `20261212223000_stage14_…` and `20261212233000_enterprise_platform_studio` are **applied to the dev database `neqtra_ai`**; I checked `_prisma_migrations` read-only. The report's "zero new schema changes in Phase G" holds only if the studio migration belongs to phases A–F.
- **P2 — API build rebuilt:** `apps/api/dist` was rebuilt at 23:03. No `src` file is newer than it, and `dist/modules/ai/ai.runtime.js:13` now injects `aiProviderFetch`. That resolves the stale-dist blocker recorded in Stage 1.3A.
- **P3 — QA against the dev database:** the implementation report says its QA records were created in, and then deleted from, the shared PostgreSQL database, and that a "concurrent DB cleanup script" ran during a test run. I can't verify what was deleted. Future QA should use an isolated database.

---

## 4. Security regression assessment (Stages 1, 1.1, 1.3A, 1.4)

| Control | Result | Evidence |
|---|---|---|
| Outbound security boundary (`secure-fetch.ts`) | ✅ Intact | The diff since Stage 1.3A is additive only. It adds an explicit `rejectUnauthorized: true` and a test-only CA override. The override is guarded by `NODE_ENV=test`, the same pattern as the existing test-only transport switch. |
| SSRF validation (`lib/ssrf.ts`) | ✅ Unchanged | No diff |
| Ollama private-network policy | ✅ Unchanged | No diff in `ai.runtime.ts` or `ai.routes.ts` |
| Org ownership locking | ✅ Intact and extended | `org-ownership.ts`: Stage 1.4 adds invitation and API-key revocation helpers; the lock logic is unchanged |
| Invitation acceptance | ✅ Hardened (Stage 1.4) | `team.routes.ts`: acceptance now runs under the org lock, re-checks the inviter's authority and claims the invitation atomically |
| Impersonation policy | ✅ | `requireAdminPermission` rejects impersonation tokens. Runtime preview ignores impersonators (`auth.routes.ts:553-556`). |
| Studio and admin RBAC | ✅ Enforced server-side | Runtime: an `orgs:read`-only admin gets 403 on `/admin/studio/configs` |
| Invitation token hashes | ✅ Not exposed | Runtime: `tokenHash` absent from the organization detail response |
| AI transport injection | ✅ | Present in both source and `dist` |
| Stage 1.3A / 1.4 regression suites | ✅ | Both pass within the full API run (section 6) |
| **New regressions from G1–G7** | ⚠️ | **M3** (least privilege) is the only security-relevant regression. L1 and L2 are new low-severity URL policy gaps. |

## 5. Tenant isolation assessment

- **Cross-tenant data access:** no IDOR found that crosses tenants on the customer API.
- **Admin-side scoping:** admin routes are platform-scoped by design. Where an organization is in the path, it's enforced: invitation revoke uses `updateMany` on `{id, organizationId}`, and membership changes go through the Stage 1.3A org lock.
- **Preview:** a `previewVersionId` from another organization can be previewed only by a studio admin, who can already read every version, so nothing is exposed to customers.
- **Main isolation weakness:** least privilege between admin roles (M3), not tenant-to-tenant leakage.

## 6. Configuration engine assessment

| Property | Result |
|---|---|
| Schema validation: Zod, hex colours, font enum, contrast check, safe URLs | ✅ (`packages/shared/src/experience.ts`) |
| Scope restrictions: website domains GLOBAL only | ✅ on draft and publish; ❌ missing on rollback (L8) |
| Precedence ORG → PLAN → GLOBAL → DEFAULT | ✅ |
| Canonical checksum | ✅ computed on draft and copied on rollback |
| Draft isolation | ✅ The runtime reads only active pointers whose version is `PUBLISHED` |
| Atomic publish | ⚠️ Each publish is atomic, but publishes aren't serialised (M2) |
| Version immutability | ❌ (M5) |
| Version uniqueness | ❌ (M1) |
| Active-pointer consistency | ✅ One pointer per `scopeKey`; last writer wins |
| Cache invalidation | ⚠️ Per process (L7) |

## 7. Frontend functional completeness

- **Verified in a browser, on the isolated instance at desktop 1512×792:**
  - Executive overview with live figures from the database.
  - Organizations, Users and Plans pages: 0 px horizontal overflow and no error alerts.
  - Website Studio: editing, a validated publish behind a confirmation modal, and the **change rendering on the public homepage**.
  - Tenant Control: directory, then tenant overview with real workspaces and audit events.
- **Not verified:**
  - Mobile layouts.
  - The Brand, App and Component Registry studio UIs in depth.
  - Accessibility audit.
  - Console and network error counts. The browser tab group was closed partway through, so the planned console and network capture didn't happen.
- **No local-only or mock state found** in the Tenant Control mutation paths. Every action calls a real endpoint.

## 8. Test evidence

| Claim (implementation report) | My result | Executed by me? |
|---|---|---|
| Typecheck, 7 workspaces | **0 errors in all 7** (`npm run typecheck` per package) | ✅ Yes |
| Build, 7 workspaces | Not run, because it would overwrite `dist`. The API `dist` is newer than all API source. | ❌ No (historical claim) |
| 26 files / 210 tests | **26 files / 210 tests**: API 21/119, integrations 2/74, ai-engine 1/4, web 2/13 | ✅ Yes |
| 0 failures | API run 1: **1 flaky failure** (L9, pre-existing). API run 2: 119/119. Other packages passed in a single run. | ✅ Yes |
| `prisma validate` | Valid | ✅ Yes |
| Chromium desktop QA | Partial, as listed in section 7 | ✅ Partial |
| Chromium mobile QA, 0 overflow | Not reproduced | ❌ No |
| 0 failed HTTP requests, 0 console errors | Not reproduced | ❌ No |
| Server errors during browser QA | 0 error or fatal entries in the isolated API log | ✅ Yes |

## 9. Production readiness

**Not ready.** Blocking items:

1. H1 and H2: credit integrity.
2. M1 and M2: configuration-engine concurrency.
3. M3: least privilege.

Before release, also verify the remaining items:

- Mobile QA.
- Console and network capture.
- Studio UIs not yet reviewed: Brand, App and Component Registry.
- An accessibility pass.

Stage 1.2 findings N6–N13 remain open, and nothing here changes that.

## 10. Remediation plan (ordered)

| # | Item | Size | Needs approval for |
|---|---|---|---|
| 1 | H1: row lock or atomic increment in credit adjustment | Small | Code change |
| 2 | H2: stop sending stale `creditsRemaining`; record absolute overrides in the ledger | Small | Code change |
| 3 | M2: per-scope lock around publish and rollback | Small | Code change |
| 4 | M1: version uniqueness, with `NULLS NOT DISTINCT` or a `scopeKey` index, plus locked version assignment | Small | **Schema migration** |
| 5 | M3: permission-gate the blocks in the organization detail response | Small | Code change |
| 6 | M5 and L8: publish only from `DRAFT`; restrict rollback sources | Small | Code change |
| 7 | M4: search and pagination in the Tenant Control directory | Small | Code change |
| 8 | L1–L7, L9 | Small each | Code change |
| 9 | Re-run the G8 probes and the full suites, plus mobile and console QA on an isolated database | | Test run |

Each fix should come with a regression test that rebuilds the probe in section 3 inside the Vitest suite, against an isolated database.

---

**Final verdict: ACCEPTED WITH REMEDIATION**

*Audit artifacts left in place:*

- The isolated database `neqtra_ai_g8_test`, which contains probe data and one QA admin account.
- Redis DB 12.
- `neqtra_ai_stage13a_test`, from Stage 1.3A, also still exists.

*All three are awaiting your decision to drop them.*
