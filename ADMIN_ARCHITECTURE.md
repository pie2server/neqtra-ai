# Neqtra AI — Unified Super Admin Control Center Architecture

## 1. Architectural Overview

The Neqtra AI Super Admin Control Center is integrated directly into the existing React + Express + PostgreSQL/Prisma + Redis/BullMQ monorepo (`apps/web`, `apps/api`, `packages/database`, `packages/types`, `packages/shared`) using the Neqtra brand design system (`#141414` charcoal, `#17823E` brand green, `#FAFAFA` / `#F8F9FB` surfaces, `#E5E5E5` hairline borders, `DM Sans` + `Inter` + `Newsreader` typography).

It separates control-plane operations from tenant-scoped workflows:
- **Customer Shell (`/app/*`)**: Strict tenant context (`X-Organization-Id` + `X-Workspace-Id`) with membership RBAC (`ORG_OWNER`, `AGENCY_ADMIN`, `SALES_MANAGER`, `SALES_REP`, `VIEWER`). Platform admins receive **zero implicit tenant permissions** on `/api/v1/*` customer routes (`hasPermission` only evaluates org membership roles).
- **Super Admin Control Center (`/admin/*`)**: Mounted behind `requireAuth` + `requirePlatformAdmin` + granular `requireAdminPermission(permission)` guards (`apps/api/src/middleware/auth.ts`).

---

## 2. Database Schema & Migrations

Migration applied cleanly (`11 migrations found in prisma/migrations`, schema up to date):
- `packages/database/prisma/schema.prisma`
- `packages/database/prisma/migrations/20261212200000_super_admin_control_center/migration.sql`

### Added Models & Columns
1. **`User.adminPermissions` (`String[]`, default `['*']`)**: Stores explicit scoped Super Admin grants evaluated alongside `User.isPlatformAdmin`.
2. **`TenantAdminNote`**: Internal support/account notes authored by platform admins on an organization (`organizationId`, `authorId`, `content`, `createdAt`).
3. **`PlatformSetting`**: Key/value JSON platform configuration store (`key`, `value`, `description`, `isPublicSafe`, `updatedById`, `updatedAt`).
4. **`SupportTicket`**: Customer support issue tracking (`organizationId`, `workspaceId?`, `subject`, `description`, `status`, `severity`, `assignedAdminId?`, `resolvedAt?`, `createdAt`).
5. **`ImpersonationSession`**: Audited time-bounded inspection sessions (`adminUserId`, `targetUserId`, `organizationId`, `reason`, `expiresAt`, `revokedAt?`, `createdAt`).
6. **`AdminCreditAdjustment`**: Atomic, idempotent AI credit ledger (`organizationId`, `adminUserId`, `deltaCredits`, `balanceBefore`, `balanceAfter`, `reason`, `idempotencyKey` unique).

---

## 3. Backend Control Plane (`apps/api`)

Mounted under `/api/v1/admin/*`:
- `apps/api/src/modules/admin/admin.routes.ts`: Core platform admin router (Enforces `requireAuth`, `requirePlatformAdmin`, privilege escalation guards `assertCanManageUser` / `adminCovers`, and final Super Admin protection `LAST_SUPER_ADMIN_PROTECTED`), plus:
  - Executive `/overview` & `/system-health` (DB, `getRedisHealth()`, BullMQ queues, S3 config state, worker telemetry `getWorkerTelemetry()`).
  - `/tenants/*`, `/users/*` (including `/users/:id`, `/revoke-sessions`, `/recover`), `/plans/*`, `/ai/providers/*`, `/ai/usage`, `/feature-flags/*`, `/audit-logs`.
- `apps/api/src/modules/admin/admin-operations.routes.ts`:
  - `/organizations` & `/organizations/:id` (9-tab payload) + `/organizations/:id/notes`
  - `/workspaces` & `PATCH /workspaces/:id`
  - `/subscriptions` & `/billing`
  - `/ai-usage` & atomic idempotent `POST /ai-usage/credit-adjustments`
  - `/agents`, `/workflows`, `/workflows/executions/:id/retry`, `/workflows/executions/:id/cancel`
  - `/integrations`, `/integrations/:id/disable`, `/integrations/:id/mark-reauth`
  - `/inbox-monitor` (privacy-safe aggregate counts and delivery failure diagnostics; omits message body text)
- `apps/api/src/modules/admin/admin-governance.routes.ts`:
  - `/security/events`, `/support/tickets` (`GET`, `POST`, `PATCH`), `/support/impersonate`, `/support/impersonate/:id/end`, `/settings` (`GET`, `PUT`).
- `apps/api/src/modules/auth/auth.routes.ts`:
  - Enforces `signups_enabled` setting on `/register`.
  - Exposes `adminPermissions` and active `impersonation` claims in user DTOs.
  - Provides `POST /api/v1/auth/impersonation/end` to revoke an active impersonation session immediately.
- `apps/api/src/lib/redis.ts`:
  - Uses a shared `sharedConnectPromise` guard in `getRedisCommandClient()` so concurrent dashboard telemetry calls (`/overview` + `/system-health`) do not race during lazy connect.

---

## 4. Frontend Control Center Architecture (`apps/web`)

### Shell & Reusable Primitives
- `apps/web/src/layouts/AdminLayout.tsx`: Collapsible desktop sidebar (240px expanded / 64px collapsed), 5 navigation groups sized to fit inside an 800px desktop viewport, responsive mobile drawer, dynamic `AdminBreadcrumbs`, `Cmd+K` quick-jump search modal, live `DB <N>ms · Redis OK/Offline` status pill, and `User App /app` switcher.
- `apps/web/src/components/admin/AdminPrimitives.tsx`: Shared `AdminBreadcrumbs`, `MetricCard`, `ChartPanel`, `StatusIndicator`, `FilterBar`, `LoadingSkeleton`, `ErrorState`, `ConfirmationDialog`, `AuditTimeline`.
- `apps/web/src/components/admin/AdminDataTable.tsx`: Responsive data table wrapper (`overflow-x-auto`) with sortable columns, server-side pagination footer, and empty/error states.
- `apps/web/src/components/admin/ImpersonationBanner.tsx`: Persistent inspection banner mounted in `AppShell.tsx` and `AdminLayout.tsx` showing target user email, organization name, expiry countdown, audit reason, and one-click exit (`exitImpersonation()`).

### Control Center Pages (`apps/web/src/pages/admin/`)
- `AdminOverviewPage.tsx` (`/admin`, `/admin/overview`)
- `AdminOrganizationsPage.tsx` (`/admin/organizations`, legacy `/admin/tenants` redirect/alias)
- `AdminUsersPage.tsx` (`/admin/users`)
- `AdminWorkspacesPage.tsx` (`/admin/workspaces`)
- `AdminRevenueBillingPage.tsx` (`/admin/subscriptions`, `/admin/billing`)
- `AdminPlansPage.tsx` (`/admin/plans`)
- `AdminAiUsagePage.tsx` (`/admin/ai-usage`)
- `AdminAIPage.tsx` (`/admin/ai`)
- `AdminOperationsPages.tsx` (`/admin/agents`, `/admin/workflows`, `/admin/integrations`, `/admin/inbox-monitor`)
- `AdminGovernancePages.tsx` (`/admin/support`, `/admin/security`, `/admin/system-health`, `/admin/settings`)
- `AdminAuditLogsPage.tsx` (`/admin/audit-logs`)
- `AdminFeatureFlagsPage.tsx` (`/admin/feature-flags`)
