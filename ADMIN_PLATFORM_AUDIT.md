# ADMIN PLATFORM AUDIT — NEQTRA AI

**Audit Date:** 2026-12-12  
**Branch:** `master` (based on `98c98d4`, preserving all existing uncommitted work)  
**Purpose:** Phase 1 Repository Audit & Architectural Gap Analysis prior to building the Unified Super Admin Control Center.

---

## 1. Existing Repository Inventory

### Backend (`apps/api/src/modules/admin/admin.routes.ts` — 1,360 lines)
- **Authentication Guard:** `adminRouter.use(requireAuth, requirePlatformAdmin)` in `apps/api/src/middleware/auth.ts`.
- **Implemented Endpoints:**
  - `GET /api/v1/admin/overview` — Global org, user, workspace, lead, conversation, meeting, AI aggregate cost/token counts, MRR/ARR estimate, recent orgs & users.
  - `GET /api/v1/admin/system-health` — PostgreSQL `SELECT 1` latency, Node memory/uptime, entity counts.
  - `GET /api/v1/admin/tenants`, `GET /tenants/:id`, `POST /tenants`, `PATCH /tenants/:id`, `POST /tenants/:id/suspend`, `POST /tenants/:id/reactivate`, `PATCH /tenants/:id/subscription`.
  - `GET /api/v1/admin/users`, `PATCH /users/:id`, `POST /users/:id/memberships`, `DELETE /users/:id/memberships/:orgId`.
  - `GET /api/v1/admin/plans`, `POST /plans`, `PATCH /plans/:id`.
  - `GET /api/v1/admin/ai/providers`, `POST /ai/providers`, `PATCH /ai/providers/:id`, `POST /ai/providers/:id/test`, `DELETE /ai/providers/:id`, `GET /ai/usage`.
  - `GET /api/v1/admin/feature-flags`, `POST /feature-flags`, `PATCH /feature-flags/:id`, `DELETE /feature-flags/:id`.
  - `GET /api/v1/admin/audit-logs`.
- **Preserved Auth Sync (`apps/api/src/modules/auth/auth.routes.ts`):**
  - `GET /api/v1/auth/runtime` returns live tenant plan, credits, status, and resolved global + org-scoped `FeatureFlag` values cleanly (`admin-dashboard.test.ts` verified).

### Frontend (`apps/web/src/layouts/AdminLayout.tsx` & `apps/web/src/pages/admin/`)
- **Existing Layout:** `AdminLayout` (`w-60` collapsible mobile drawer sidebar `#FAFAFA`, `/app` switch button, health badge).
- **Existing Pages (7 mounted routes + 1 legacy `SuperAdminPage.tsx`):**
  - `/admin` → `AdminOverviewPage.tsx`
  - `/admin/tenants` → `AdminTenantsPage.tsx`
  - `/admin/users` → `AdminUsersPage.tsx`
  - `/admin/plans` → `AdminPlansPage.tsx`
  - `/admin/ai` → `AdminAIPage.tsx`
  - `/admin/feature-flags` → `AdminFeatureFlagsPage.tsx`
  - `/admin/audit-logs` → `AdminAuditLogsPage.tsx`
- **Existing Shared UI Primitives (`apps/web/src/components/ui/` & `apps/web/src/styles/tokens.css`):**
  - `Button`, `Input`, `Modal`, `Drawer`, `Popover`, `Primitives` (`Card`, `Badge`, `Skeleton`, `EmptyState`, `Switch`, `Tabs`), `CommandPalette`, `ToastContainer`, `ProviderIcon`.
  - Design identity uses crisp `#FFFFFF` / `#F8F9FB` / `#FAFAFA` surfaces, `#E5E5E5` hairline borders, `#141414` primary ink, `#17823E` emerald accent, `DM Sans` headings, `Inter` body, `Newsreader` serif tabular KPIs, and Recharts.

### Database (`packages/database/prisma/schema.prisma`)
- **Existing Core Models:** `User`, `RefreshToken`, `Organization`, `OrganizationMember`, `Workspace`, `Plan`, `Subscription`, `Invoice`, `PaymentTransaction`, `BillingWebhookEvent`, `AIProvider`, `AIAgent`, `AIUsageRecord`, `CreditLedger` / `Subscription.creditsRemaining`, `Workflow`, `WorkflowExecution`, `WorkflowEnrollment`, `Integration`, `WebhookEvent`, `AuditLog`, `FeatureFlag`.

---

## 2. Gap Analysis & Architectural Findings

| Area | Current State | Gap / Risk Identified | Planned Remediation |
| :--- | :--- | :--- | :--- |
| **Admin RBAC & Granular Permissions** | Single `User.isPlatformAdmin` boolean only; final Super Admin could still be accidentally deleted/demoted via another admin call if >=1 active admins hit `0`. | Needs explicit scoped admin permissions (`requireAdminPermission`) + strict guard preventing removal/suspension of the **final active Super Admin** account. | Add `adminPermissions String[]` on `User`, permission helper in `@neqtra/types` & `middleware/auth.ts`, and final-admin protection. |
| **Unified Shell & Reusable Primitives** | `AdminLayout` lacks breadcrumbs, command search bar, URL-synced filters, standardized `AdminDataTable`, `ChartPanel`, `ConfirmationDialog`, `AuditTimeline`. | Duplicated table/badge/empty-state markup across individual admin pages. | Create reusable primitives in `apps/web/src/components/admin/` reusing existing `Button`, `Input`, `Modal`, `Drawer`, `Primitives`. |
| **Organizations 9-Tab Detail & Notes** | `/admin/tenants` exists with basic create/suspend/sub override; lacks Billing/Invoices, Security, Integrations tabs, date/plan filters, and persistent internal admin notes. | Cannot manage full org lifecycle or internal admin notes in one view. | Add `TenantAdminNote` model + `/admin/organizations` endpoints + 9-tab `AdminOrganizationsPage` (keeping `/admin/tenants` alias). |
| **Workspaces Operations** | Workspaces exist only nested inside tenant detail; no dedicated cross-platform workspace directory. | Cannot search/filter workspaces across orgs by timezone, credits, agent count, or integration health. | Add `/api/v1/admin/workspaces` & `/admin/workspaces` (`AdminWorkspacesPage`). |
| **Billing, Subscriptions & Credits Ledger** | Plans CRUD works; no platform directory of `Subscription`, `PaymentTransaction`, `Invoice`, `BillingWebhookEvent`, or atomic admin credit adjustments. | Admins cannot audit failed/refunded payments separately from estimated MRR, nor perform idempotent credit adjustments. | Add `/admin/subscriptions`, `/admin/billing`, atomic idempotent `POST /admin/ai-usage/credit-adjustments`, and dedicated UI pages. |
| **Operations (AI Usage, Agents, Workflows, Inbox Monitor, Integrations)** | Only `/ai/providers` and flat `/ai/usage` exist; no global Agent, Workflow/BullMQ DLQ, Delivery/Inbox health, or Integration health views. | Support/ops cannot retry failed workflow executions safely or inspect broken webhook/OAuth integrations without exposing secrets. | Build `/admin/ai-usage`, `/admin/agents`, `/admin/workflows` (with safe idempotent retry/cancel), `/admin/inbox-monitor` (metadata-only, privacy-safe), and `/admin/integrations` (credentials never decrypted). |
| **Security, Support & Controlled Impersonation** | Audit logs exist, but no failed-auth/security summary center, no persistent Support ticket workflow, and `setOverrideOrg` on client has no server-side impersonation audit/expiry/banner/restriction. | Silent client-side `setOverrideOrg` lacks server audit entry/exit, explicit reason, expiry, and high-risk action blocks. | Add `SupportTicket`, `ImpersonationSession`, `PlatformSetting` models; enforce short-lived audited impersonation JWT restrictions + persistent visual banner + `AdminSecurityPage`, `AdminSupportPage`, `AdminSettingsPage`. |
| **System Health** | `/system-health` only returns Postgres `SELECT 1` + process heap; ignores Redis, BullMQ queues, DLQ depth, S3 config check, email delivery & AI failures. | Incomplete operational visibility for staging/production. | Upgrade `/admin/system-health` to aggregate live Postgres, Redis ping, BullMQ queue metrics, S3 env/health status, email delivery failures, and AI errors. |

---

## 3. Preserved Compatibility Contract

- All existing customer routes (`/app/*`, `/api/v1/*` tenant endpoints, `/api/external/v1/*`, `/api/mcp`) and public marketing routes remain untouched in behavior.
- `/api/v1/auth/runtime` and all existing `/api/v1/admin/tenants`, `/users`, `/plans`, `/ai/*`, `/feature-flags`, `/audit-logs`, `/overview`, `/system-health` routes preserve full backwards compatibility with existing Vitest regression tests (`admin-dashboard.test.ts`).
- All existing `/admin/*` UI routes remain valid alongside the new unified `/admin/*` routes.
