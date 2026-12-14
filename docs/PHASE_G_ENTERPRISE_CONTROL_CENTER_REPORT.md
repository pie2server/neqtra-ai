# NEQTRA AI — PHASE G IMPLEMENTATION REPORT
## Unified Three-Mode Enterprise Platform Control Center

**Date:** 12 December 2026  
**Status:** Phases G1–G7 Implemented & Locally Verified (Builds, Automated Suites, Live Chromium Desktop & Mobile QA Passed)  
**Production Readiness Note:** Automated tests and local Chromium QA are verified; changes remain uncommitted in the local workspace and require explicit staging/production deployment sign-off before release.

---

## 1. Architecture Summary — Three Operating Modes

Phase G consolidated Neqtra AI's administration plane into a single unified Control Center (`apps/web/src/layouts/AdminLayout.tsx`, `apps/web/src/lib/admin-navigation.ts`) with persistent operating-mode switching, clear global vs. organization scope indicators, and unified `Cmd+K` search across all modules:

1. **Mode 1 — Platform Control (`platform`):** Executive overview, infrastructure health, organizations, users & RBAC, workspaces, plans & feature entitlements, subscriptions, billing ledger, AI providers & models, AI usage & credits, agent operations, workflow & BullMQ queues, integrations, inbox delivery telemetry, support, security center, audit logs, feature rollouts, and platform settings.
2. **Mode 2 — Experience Studio (`studio`):** Dedicated 3-column workbench (`Outline / Hierarchy Pane` + `Central Live Preview` + `Contextual Inspector`) across Website Studio (`/admin/studio/website`), App Experience Studio (`/admin/studio/app`), Brand & Media Tokens (`/admin/studio/brand`), Allowlisted Component Registry (`/admin/studio/components`), and Publishing & Governance Releases (`/admin/studio/releases`), adding explicit schema/safety validation (`Validate`), preview viewport toggles (`Desktop` / `Tablet` / `Mobile`), and audited rollback.
3. **Mode 3 — Tenant Control (`tenant`):** Per-organization isolated operations (`/admin/tenant`, `/admin/tenant/:orgId/:section`) covering Organization Overview, Users & Memberships (role downgrades, last-owner preservation, API key revocation synchronization, invitation revocation), Tenant Experience Management (branding, logo, colors, sidebar navigation, dashboard widgets, empty states, announcements, and effective precedence preview), Product & Quotas (plan limits, module entitlements, atomic credit adjustments, org feature overrides), Tenant Integrations (redacted secrets, reauth/disable actions, webhook failure diagnostics), and Tenant Operations (AI inference ledger, configuration release history, API keys, and audit timeline).

---

## 2. Files Changed / Added in Phase G

### Shared Contracts
- `packages/types/src/experience.ts`: Added `PLAN_ENTITLEMENT_CATALOG` (`unifiedInbox`, `workflowBuilder`, `mcpAccess`, `apiAccess`, `customBranding`, `prioritySupport`).

### Backend API
- `apps/api/src/modules/admin/admin-operations.routes.ts`:
  - Extended `GET /api/v1/admin/organizations/:id` to include organization-scoped `invitations` (excluding `tokenHash`), `supportTickets` (`id`, `subject`, `status`, `severity`, timestamps), and `webhookFailures` (failed or unverified webhook events).
  - Added `POST /api/v1/admin/organizations/:id/invitations/:invitationId/revoke` (`requireAdminPermission('admin:users:manage')`) with `organizationId`-scoped `updateMany` (`PENDING` -> `REVOKED`) and `AuditLog` (`ADMIN_INVITATION_REVOKED`).
- `apps/api/src/modules/admin/admin-studio.routes.ts`:
  - Added `AuditLog` entries (`ADMIN_MEDIA_ASSET_DELETED`, `ADMIN_ANNOUNCEMENT_UPDATED`, `ADMIN_ANNOUNCEMENT_DELETED`) to close remaining Studio mutation audit gaps.
- `apps/api/src/admin-studio.test.ts`:
  - Extended test coverage for announcement update/delete audit logs, organization detail redaction (`invitations` omitting `tokenHash`, `supportTickets`), cross-tenant invitation revocation isolation (`404` when target org mismatches), and complete governance audit-log assertions.

### Frontend (`apps/web`)
- `apps/web/src/store/adminContext.ts` (NEW): Tracks active selected tenant context convenience state cleanly without weakening server-side authorization.
- `apps/web/src/lib/admin-navigation.ts` (NEW): Defines `ADMIN_MODES`, mode-scoped navigation hierarchies (`PLATFORM_NAV_GROUPS`, `STUDIO_NAV_GROUPS`, `buildTenantNavGroups`), `Cmd+K` search index, mode path resolution, and context-aware `document.title` metadata.
- `apps/web/src/layouts/AdminLayout.tsx`: Persistent Operating-Mode segmented switcher (compact labels below `sm:`, full labels on desktop), mobile drawer operating-mode selector, global vs. active tenant scope header switcher, context-aware breadcrumbs, and grouped `Cmd+K` modal.
- `apps/web/src/App.tsx`: Registered `/admin/tenant`, `/admin/tenant/:orgId`, `/admin/tenant/:orgId/:section` cleanly while preserving all existing `/admin/*`, `/app/*`, and public routes.
- `apps/web/src/pages/admin/AdminOverviewPage.tsx`, `AdminOrganizationsPage.tsx`, `AdminPlansPage.tsx`: Added direct cross-mode navigation into Tenant Control & Experience Studio and added interactive `PLAN_ENTITLEMENT_CATALOG` checkboxes to Plan creation/editing (`Plan.features`).
- `apps/web/src/components/admin/studio/StudioPrimitives.tsx`: Enhanced `StudioWorkspaceFrame` with explicit `Validate` button, `History & Rollback` shortcut, structured `validationResult` pass/error/warning banner, `xl` 3-column workbench grid proportions, and responsive header button wrapping.
- `apps/web/src/pages/admin/AdminBrandStudioPage.tsx`, `AdminWebsiteStudioPage.tsx`, `AdminAppStudioPage.tsx`: Wired server-backed `Validate` workflows, Website Studio header/footer chrome preview, and App Studio onboarding checklist + empty-state description/CTA inspectors.
- `apps/web/src/pages/admin/AdminComponentRegistryPage.tsx`: Upgraded to interactive 3-column Block Schema Explorer + live `ViewportPreviewFrame` preview across all 9 allowlisted website sections, 6 customer dashboard widgets, and reusable starter templates.
- `apps/web/src/pages/admin/AdminReleasesPage.tsx`: Added `Scope` filter (`GLOBAL` / `PLAN` / `ORGANIZATION`), full SHA-256 checksum header, and computed top-level changed-key summary inside the version Diff inspector.
- `apps/web/src/pages/admin/AdminTenantControlPage.tsx` & `apps/web/src/components/admin/tenant/*` (NEW): Built all 6 Mode 3 sections (`TenantOverviewSection`, `TenantUsersSection`, `TenantExperienceSection`, `TenantProductSection`, `TenantIntegrationsSection`, `TenantOperationsSection`).

---

## 3. Database Changes

- **Zero new schema changes in Phase G.** All Phase G capabilities reuse the already-deployed Prisma models (`Organization`, `Workspace`, `OrganizationMember`, `TeamInvitation`, `Subscription`, `Plan`, `FeatureFlag`, `SupportTicket`, `Integration`, `WebhookEvent`, `AdminCreditAdjustment`, `AuditLog`, `ExperienceConfigVersion`, `ExperienceActivePointer`, `ExperienceMediaAsset`, `PlatformAnnouncement`).
- `prisma migrate status`: **13 migrations found, Database schema is up to date!**

---

## 4. Verification Results (Post-Final-Edit)

### Dependency-Ordered Builds & Typechecks
Executed `npm run build && npm run typecheck`:
- `@neqtra/types`: build & typecheck passed (`exit 0`)
- `@neqtra/shared`: build & typecheck passed (`exit 0`)
- `@neqtra/database`: `prisma generate` & build & typecheck passed (`exit 0`)
- `@neqtra/integrations`: build & typecheck passed (`exit 0`)
- `@neqtra/ai-engine`: build & typecheck passed (`exit 0`)
- `@neqtra/api`: build & typecheck passed (`exit 0`); verified `apps/api/dist/modules/ai/ai.runtime.js` line 13 retains `new HttpAIProviderTransport(aiProviderFetch)`
- `@neqtra/web`: `tsc -b && vite build` & typecheck passed (`exit 0`)

### Automated Test Suites (`npm run test`)
Executed across all workspaces with **0 failures and 0 skipped tests**:
- `@neqtra/ai-engine`: **1/1 file, 4/4 tests passed**
- `@neqtra/api`: **21/21 files, 119/119 tests passed** (including `src/admin-studio.test.ts`, `src/admin-control-center.test.ts`, `src/super-admin-security.test.ts`, `src/super-admin-security-1-1.test.ts`, `src/stage1-3a-security.test.ts`, `src/stage1-4-security.test.ts`)
- `@neqtra/web`: **2/2 files, 13/13 tests passed**
- `@neqtra/integrations`: **2/2 files, 74/74 tests passed**
- **Combined Total:** **26 test files, 210 tests passed**

*(Note: During an earlier parallel run while a concurrent DB cleanup script ran, `super-admin-security.test.ts` hit a transient `409` slug collision during registration; re-running the full workspace suite cleanly without concurrent DB mutation exited `0` across all 26 files / 210 tests.)*

### Live Chromium Desktop (`1280x800`) & Mobile (`390x844`) QA
Executed against `http://localhost:5173` backed by `http://localhost:4000` with **0 console errors** and **0 failed HTTP (`>=400`) requests**:
- **Mode 1 (`Platform Control`):** Verified `/admin/overview`, `/admin/plans` (`Plan Feature Entitlements` modal), and `/admin/organizations` (`Tenant Control` deep links).
- **Mode 2 (`Experience Studio`):** Verified sidebar mode switching, `/admin/studio/website` server-backed `Validate` banner, `/admin/studio/components` interactive `Metric Stat Strip` preview & schema inspector, and `/admin/studio/releases` domain + scope filtering.
- **Mode 3 (`Tenant Control` & `Tenant Experience`):** Fixed a payload-envelope destructuring bug discovered during first-pass browser QA (`TenantExperienceSection.tsx` reading `{ effective: EffectiveAppExperienceDTO }`) and responsive mobile tablist label wrapping (`AdminLayout.tsx`), then re-verified cleanly:
  - Navigated all 6 tabs (`Overview`, `Users & Memberships`, `Tenant Experience`, `Product & Quotas`, `Integrations`, `Operations`).
  - Edited Tenant Brand Name to `"QA Bespoke Brand"`, ran `Validate` + `Publish Live`, verified `Brand Tokens: ORGANIZATION` precedence badge and live preview update.
  - Verified `/app` customer dashboard renders cleanly (`0` console/network errors).
  - Verified mobile (`390x844`) layout across `/admin/overview` (`Platform | Studio | Tenants` compact tabs fitting cleanly inside `358px`, `html`/`body`/`main` bounding widths `390px`) and `/admin/tenant/:orgId/experience` (`390px`, `0px` page overflow). Fixed one post-QA toolbar wrap class (`shrink-0` -> `max-w-full`) in `StudioPrimitives.tsx` before the final build/test pass.
- **QA Cleanup:** Ephemeral QA user accounts, test organizations, and temporary QA Studio snapshots/audit entries were removed from PostgreSQL after QA (`remainingQaUsers: []`).

---

## 5. Security Implications & Remaining Limitations

1. **Security Boundaries Preserved:** Platform admins still cannot access customer tenant `/api/v1/*` routes via `X-Organization-Id` without standing membership; impersonation remains 30-minute time-bounded with deny-by-default write filtering (`impersonation-policy.ts`) and blocks `?previewVersionId=` override lookups; member role escalations via admin console remain blocked (`ADMIN_ROLE_ESCALATION_BLOCKED`), preserving last-owner locks and API key / stale invitation revocation.
2. **Allowlisted Configuration Only:** Zero arbitrary JS, CSS, or raw HTML execution is allowed anywhere in Brand, Website, or App Experience configurations (`Zod` + `assertSafeExternalUrl` + `isSafeNavTarget` + canonical SHA-256 checksums).
3. **Known Remaining Items:**
   - Dedicated `PLAN`-scope visual editor tabs in Brand/Website Studios focus `PLAN` experience edits cleanly via API/App Experience Studio (`AdminAppStudioPage`); website marketing pages (`WEBSITE_NAV`, `WEBSITE_PAGE`, `COMPONENT_TEMPLATE`) intentionally disallow `PLAN` and `ORGANIZATION` scopes to preserve public marketing consistency.
   - Staging/production deployment validation with real external OAuth/billing/S3 credentials remains out-of-scope for local verification.
