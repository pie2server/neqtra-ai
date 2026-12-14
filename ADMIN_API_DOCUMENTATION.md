# Neqtra AI — Admin API Documentation

Base URL: `/api/v1/admin`
Authentication: `Authorization: Bearer <accessToken>`
Router-level guard (`admin.routes.ts`): `requireAuth` + `requirePlatformAdmin` (rejects non-admin users and active impersonation sessions with HTTP `403`). Every individual handler enforces `requireAdminPermission(<scope>)`.

---

## 1. Platform Overview & Health

| Method | Path | Permission | Query / Body | Purpose |
|---|---|---|---|---|
| `GET` | `/overview` | `admin:overview:read` | `?days=7\|30\|90` | Real DB-backed KPIs, estimated MRR/ARR, collected revenue, AI token/cost totals, agent/workflow counts, Redis & BullMQ status, recent tenants/users. |
| `GET` | `/system-health` | `admin:overview:read` | — | Live PostgreSQL connectivity & ping latency, Redis health, BullMQ queue depth (`wait`/`active`/`delayed`/`failed`), S3 configuration check, 24h email/webhook failure counts, process & worker telemetry. |

---

## 2. Organizations & Tenants

| Method | Path | Permission | Request | Purpose |
|---|---|---|---|---|
| `GET` | `/organizations` | `admin:orgs:read` | `?page&limit&search&status&planCode&sortBy&sortDir` | Paginated, filterable organization directory with owner, scale counts, subscription info. |
| `GET` | `/organizations/:id` | `admin:orgs:read` | `:id` (UUID) | Full 9-tab organization payload (Overview, Members, Workspaces, Subscription, Billing, AI Usage, Integrations, Activity, Security, Admin Notes). |
| `POST` | `/organizations/:id/notes` | `admin:orgs:manage` | `{ content: string }` | Appends audited internal platform-admin note (`TenantAdminNote`). |
| `GET` | `/tenants` | `admin:orgs:read` | Legacy filter params | Preserved tenant listing endpoint for backward compatibility. |
| `GET` | `/tenants/:id` | `admin:orgs:read` | `:id` (UUID) | Preserved tenant detail endpoint. |
| `POST` | `/tenants` | `admin:orgs:manage` | Org + workspace + owner email payload | Provisions a new customer organization, default workspace, pipeline stages, subscription, and owner link. |
| `PATCH` | `/tenants/:id` | `admin:orgs:manage` | `{ name?, billingEmail?, status? }` | Updates core organization metadata (`AuditLog` persisted). |
| `POST` | `/tenants/:id/suspend` | `admin:orgs:manage` | `{ reason: string (>=3 chars) }` | Marks organization `SUSPENDED` non-destructively (retains all customer data). |
| `POST` | `/tenants/:id/reactivate` | `admin:orgs:manage` | `{}` | Restores organization status to `ACTIVE`. |
| `PATCH` | `/tenants/:id/subscription` | `admin:billing:manage` | `{ planId?, status?, creditsRemaining?, creditsLimit? }` | Updates organization plan/subscription limits with audit trail. |

---

## 3. Users & Access Control

| Method | Path | Permission | Request | Purpose |
|---|---|---|---|---|
| `GET` | `/users` | `admin:users:read` | `?search&filter` | Lists platform users, organization memberships, roles, status, and admin flags. |
| `GET` | `/users/:id` | `admin:users:read` | `:id` (UUID) | Detailed user profile, active refresh token session count, memberships, recent audit activity. |
| `PATCH` | `/users/:id` | `admin:users:manage` | `{ isPlatformAdmin?, adminPermissions?, disabled? }` | Updates user privileges/status. Enforces self-demotion guard, anti-escalation (`assertCanManageUser`), and `LAST_SUPER_ADMIN_PROTECTED`. |
| `POST` | `/users/:id/revoke-sessions` | `admin:users:manage` | `{}` | Deletes active `RefreshToken` rows and records security audit event. |
| `POST` | `/users/:id/recover` | `admin:users:manage` | `{}` | Triggers audited account recovery workflow (`revokeSessions` + recovery audit log). |
| `POST` | `/users/:id/memberships` | `admin:users:manage` | `{ organizationId, role }` | Assigns/updates user role in an organization (respecting ownership locks). |
| `DELETE` | `/users/:id/memberships/:orgId` | `admin:users:manage` | `:id`, `:orgId` | Removes user membership while preventing orphaned org without owner. |

---

## 4. Workspaces, Subscriptions, Plans & Billing

| Method | Path | Permission | Request | Purpose |
|---|---|---|---|---|
| `GET` | `/workspaces` | `admin:workspaces:read` | `?page&limit&search` | Paginated workspace directory across tenants with CRM/Ops counts and timezones. |
| `PATCH` | `/workspaces/:id` | `admin:workspaces:manage` | `{ name?, timezone? }` | Validates IANA timezone via `isValidIanaTimeZone` and updates workspace. |
| `GET` | `/subscriptions` | `admin:billing:read` | `?status&planCode&search` | Directory of customer subscriptions with plan pricing & credit balances. |
| `GET` | `/billing` | `admin:billing:read` | `?days=7\|30\|90` | Collected cash totals, MRR estimate, failed payments, refunds, invoices, webhook log statuses. |
| `GET` | `/plans` | `admin:billing:read` | — | Lists subscription plan catalog. |
| `POST` | `/plans` | `admin:billing:manage` | Plan metadata & quotas | Creates a subscription plan tier. |
| `PATCH` | `/plans/:id` | `admin:billing:manage` | Plan metadata updates | Updates existing subscription plan pricing or limits. |

---

## 5. AI Usage, Credit Adjustments & Providers

| Method | Path | Permission | Request | Purpose |
|---|---|---|---|---|
| `GET` | `/ai-usage` | `admin:ai:read` | `?days=7\|30\|90` | Aggregated request volume, token breakdown, latency, by-model & by-organization usage, credit adjustment ledger, recent AI records. |
| `POST` | `/ai-usage/credit-adjustments` | `admin:ai:manage` | `{ organizationId, deltaCredits, reason, idempotencyKey }` | Atomic PostgreSQL transaction updating `Subscription.creditsRemaining`; blocks negative balances (`NEGATIVE_CREDIT_BALANCE`) and deduplicates by `idempotencyKey`. |
| `GET` | `/ai/providers` | `admin:ai:read` | — | Lists platform and organization AI providers with masked/non-secret metadata (`hasApiKey` boolean only). |
| `POST` | `/ai/providers` | `admin:ai:manage` | Provider config | Creates encrypted platform AI provider record. |
| `PATCH` | `/ai/providers/:id` | `admin:ai:manage` | Provider partial config | Updates provider settings/enable/default state. |
| `POST` | `/ai/providers/:id/test` | `admin:ai:manage` | — | Tests provider connection and model discovery. |
| `DELETE` | `/ai/providers/:id` | `admin:ai:manage` | `:id` | Deletes AI provider configuration. |
| `GET` | `/ai/usage` | `admin:ai:read` | — | Legacy usage summary endpoint consumed by `AdminAIPage.tsx`. |

---

## 6. Operations (Agents, Workflows, Integrations, Inbox Monitor)

| Method | Path | Permission | Purpose |
|---|---|---|---|
| `GET` | `/agents` | `admin:operations:read` | Lists AI agents across organizations (status filterable) plus recent executions. |
| `GET` | `/workflows` | `admin:operations:read` | Lists workflow definitions, recent executions, sequence enrollments, and live BullMQ failed/waiting job counts. |
| `POST` | `/workflows/executions/:id/retry` | `admin:operations:manage` | Idempotent retry of a failed/cancelled workflow execution. |
| `POST` | `/workflows/executions/:id/cancel` | `admin:operations:manage` | Cancels running/pending workflow execution with audit event. |
| `GET` | `/integrations` | `admin:integrations:read` | Lists provider integrations across orgs/workspaces (no decrypted secrets/tokens). |
| `POST` | `/integrations/:id/disable` | `admin:integrations:manage` | Sets integration status to `DISABLED`. |
| `POST` | `/integrations/:id/mark-reauth` | `admin:integrations:manage` | Flags integration as `REQUIRES_REAUTH`. |
| `GET` | `/inbox-monitor` | `admin:operations:read` | Privacy-safe delivery aggregate counters and failed/bounced metadata (never returns message bodies). |

---

## 7. Security, Support, Impersonation & Platform Settings

| Method | Path | Permission | Purpose |
|---|---|---|---|
| `GET` | `/security/events` | `admin:security:read` | Security audit events, webhook failures, impersonation session log, API key metadata, Super Admin roster. |
| `GET` | `/audit-logs` | `admin:security:read` | Searchable platform `AuditLog` stream. |
| `GET` | `/support/tickets` | `admin:support:read` | Lists customer support tickets filterable by status. |
| `POST` | `/support/tickets` | `admin:support:manage` | Creates an administrative customer support ticket. |
| `PATCH` | `/support/tickets/:id` | `admin:support:manage` | Updates ticket status/severity/assignee (sets `resolvedAt` when `RESOLVED`). |
| `POST` | `/support/impersonate` | `admin:impersonate` | Creates audited 30-minute `ImpersonationSession` targeting a non-admin customer org/user and mints scoped JWT without admin privileges. |
| `POST` | `/support/impersonate/:id/end` | `admin:impersonate` | Immediately revokes an active `ImpersonationSession`. |
| `GET` | `/settings` | `admin:settings:manage` | Returns platform operational settings (`maintenance_mode`, `signups_enabled`, `default_plan_code`, `default_trial_days`, `default_ai_credit_limit`). |
| `PUT` | `/settings` | `admin:settings:manage` | Updates and audits a platform setting. |
| `GET/POST/PATCH/DELETE` | `/feature-flags*` | `admin:settings:manage` | Manages global and per-organization feature flags. |

Plus customer-exit endpoint outside `/admin`:
- `POST /api/v1/auth/impersonation/end` (accessible with the active impersonation JWT to terminate inspection immediately).
