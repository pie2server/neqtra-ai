# Neqtra AI — Admin RBAC Permission Matrix

## 1. Permission Model (`packages/types/src/index.ts`)

Every administrative user carries:
- `User.isPlatformAdmin: boolean` (gateway flag)
- `User.adminPermissions: string[]` (array of granular scopes; `['*']` or `['admin:*']` grants full Super Admin access; domain wildcards such as `'admin:orgs:*'` grant read + manage within that domain).

Evaluated by `hasAdminPermission(isPlatformAdmin, adminPermissions, required)`:
- Returns `false` if `!isPlatformAdmin` or `!adminPermissions?.length`.
- Always returns `false` inside `requireAuth` when an `impersonation` session claim is active (`isPlatformAdmin = false`, `adminPermissions = []`).

---

## 2. Granular `AdminPermission` Scopes (`ALL_ADMIN_PERMISSIONS`)

| Permission Scope | Covered API Operations | Primary Admin Routes |
|---|---|---|
| `admin:overview:read` | `GET /overview`, `GET /system-health` | `/admin/overview`, `/admin/system-health`, header health pill |
| `admin:orgs:read` | `GET /organizations`, `GET /organizations/:id`, `GET /tenants`, `GET /tenants/:id` | `/admin/organizations`, 9-tab Detail Drawer, `/admin/tenants` |
| `admin:orgs:manage` | `POST /organizations/:id/notes`, `POST /tenants`, `PATCH /tenants/:id`, `POST /tenants/:id/suspend`, `POST /tenants/:id/reactivate` | Org creation, internal notes, suspension/reactivation |
| `admin:users:read` | `GET /users`, `GET /users/:id` | `/admin/users`, User Inspect Drawer |
| `admin:users:manage` | `PATCH /users/:id`, `POST /users/:id/revoke-sessions`, `POST /users/:id/recover`, `POST /users/:id/memberships`, `DELETE /users/:id/memberships/:orgId` | Admin grant/revoke, disable/enable user, session revocation, org membership editing |
| `admin:workspaces:read` | `GET /workspaces` | `/admin/workspaces` |
| `admin:workspaces:manage` | `PATCH /workspaces/:id` | Workspace rename & IANA timezone management |
| `admin:billing:read` | `GET /subscriptions`, `GET /billing`, `GET /plans` | `/admin/subscriptions`, `/admin/billing`, `/admin/plans` |
| `admin:billing:manage` | `PATCH /tenants/:id/subscription`, `POST /plans`, `PATCH /plans/:id` | Plan creation/editing & subscription tier/quota changes |
| `admin:ai:read` | `GET /ai-usage`, `GET /ai/providers`, `GET /ai/usage` | `/admin/ai-usage`, `/admin/ai` |
| `admin:ai:manage` | `POST /ai-usage/credit-adjustments`, `POST/PATCH/DELETE /ai/providers*`, `POST /ai/providers/:id/test` | Atomic credit adjustment ledger & platform AI provider config |
| `admin:operations:read` | `GET /agents`, `GET /workflows`, `GET /inbox-monitor` | `/admin/agents`, `/admin/workflows`, `/admin/inbox-monitor` |
| `admin:operations:manage` | `POST /workflows/executions/:id/retry`, `POST /workflows/executions/:id/cancel` | Safe execution retry & job cancellation |
| `admin:integrations:read` | `GET /integrations` | `/admin/integrations` |
| `admin:integrations:manage` | `POST /integrations/:id/disable`, `POST /integrations/:id/mark-reauth` | Integration disable & reauth flagging |
| `admin:security:read` | `GET /security/events`, `GET /audit-logs` | `/admin/security`, `/admin/audit-logs` |
| `admin:security:manage` | Reserved for future destructive security policy controls | — |
| `admin:support:read` | `GET /support/tickets` | `/admin/support` |
| `admin:support:manage` | `POST /support/tickets`, `PATCH /support/tickets/:id` | Ticket creation & resolution |
| `admin:impersonate` | `POST /support/impersonate`, `POST /support/impersonate/:id/end` | Explicit audited 30-minute customer inspection |
| `admin:settings:manage` | `GET /settings`, `PUT /settings`, `GET/POST/PATCH/DELETE /feature-flags*` | `/admin/settings`, `/admin/feature-flags` |

---

## 3. Non-Admin & Scoped Enforcement Matrix

| Actor Type | Customer `/api/v1/*` | Scoped Support Admin Routes | Billing / Credit / Admin Routes | Impersonate Start | Tested In |
|---|---|---|---|---|---|
| Regular Customer / Org Owner | Allowed (own org only) | Denied (`403`) | Denied (`403`) | Denied (`403`) | `admin-control-center.test.ts`, `super-admin-security.test.ts` |
| Scoped Admin (`admin:support:read` only) | Membership-based only | `GET /support/tickets` (`200`) | Denied (`403`) | Denied (`403`) | `admin-control-center.test.ts` |
| Active Impersonation Token (`customer org A`) | Org A read/standard ops allowed; Org B `403`; API key/billing checkout/webhook rotation `403` | Denied (`403`) | Denied (`403`) | Denied (`403`) | `admin-control-center.test.ts` |
| Full Super Admin (`*`) | Membership-based only | Allowed (`200`) | Allowed (`200`/`201`) | Allowed (`201`) | `admin-control-center.test.ts`, `admin-dashboard.test.ts` |
