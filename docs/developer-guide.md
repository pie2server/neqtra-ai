# Neqtra AI — Developer Guide

Guide for engineers onboarding onto `neqtra-ai`. Covers multi-tenancy, authentication, API modules, frontend architecture, AI inbox agents, and monorepo build rules.

---

## 1. Architecture & Request Lifecycle

### Authentication & Runtime Context
- **Auth Endpoints (`/api/v1/auth`)**:
  - `POST /register` — Creates `User`, `Organization`, `OrganizationMember` (`ORG_OWNER`), default `Workspace`, default `Pipeline` stages, and returns JWT access + refresh tokens.
  - `POST /login` — Validates credentials and issues JWT access/refresh tokens (`isPlatformAdmin` is included on the user DTO).
  - `GET /me` — Returns current user, organizations, and workspaces.
  - `GET /runtime` — Returns tenant runtime state (organization status, plan code, remaining credits, and merged global + organization `FeatureFlag` values).
- **Middleware (`apps/api/src/middleware/auth.ts`)**:
  - `requireAuth`: Verifies Bearer JWT and attaches `req.auth`.
  - `requireTenantContext`: Resolves `X-Organization-Id` (or user's default org) and optional `X-Workspace-Id`, verifies `OrganizationMember`, and attaches `req.tenant`.
  - `requirePermission('<scope>:<action>')`: Enforces role-based permissions via `@neqtra/types` (`hasPermission`).
  - `requirePlatformAdmin`: Restricts `/api/v1/admin/*` strictly to `isPlatformAdmin === true` users.

### Multi-Tenancy Rules
- **Strict Tenant Isolation**: Every query against tenant-owned models (`Lead`, `Contact`, `Conversation`, `Message`, `AIAgent`, `Workflow`, `KnowledgeDocument`, `Integration`, `WebhookEndpoint`, etc.) MUST filter by `organizationId: req.tenant!.organizationId`.
- **Workspace Scoping**: Most operational entities also scope by `workspaceId`. When `X-Workspace-Id` is omitted (e.g., Master View on the dashboard), endpoints either aggregate across the organization (`analytics.routes.ts`) or fall back to the organization's earliest active workspace via `resolveWorkspaceId(req)`.
- **Cross-Workspace Integrity**: Never accept a client-supplied `organizationId` in request bodies; always read it from `req.tenant`.

---

## 2. Backend API Map (`apps/api/src/app.ts`)

All endpoints are mounted under `/api/v1` (public API docs at `/docs.html`, their source at `/api/docs.json`):

| Mount Path | Router File | Responsibilities |
|---|---|---|
| `/api/v1/health` | `app.ts` | Database connectivity check (`SELECT 1`) |
| `/api/v1/auth` | `modules/auth/auth.routes.ts` | Register, login, refresh, logout, `/me`, `/runtime` |
| `/api/v1/organizations` | `modules/organizations/organizations.routes.ts` | Org profile & member roles |
| `/api/v1/workspaces` | `modules/workspaces/workspaces.routes.ts` | Client workspaces & `companyProfile` JSON settings |
| `/api/v1/analytics` | `modules/analytics/analytics.routes.ts` | Dashboard funnel, sales, leads, revenue, AI, automation & team metrics |
| `/api/v1/contacts` | `modules/contacts/contacts.routes.ts` | Contact CRUD & deduplication |
| `/api/v1/leads` | `modules/leads/leads.routes.ts` | Leads CRM, CSV import/export, duplicate merge & scoring |
| `/api/v1/pipelines` | `modules/pipelines/pipelines.routes.ts` | Pipelines & stages management |
| `/api/v1/conversations` | `modules/inbox/inbox.routes.ts` | Unified Inbox threads, messages, lifecycle status & assignments |
| `/api/v1/team` | `modules/team/team.routes.ts` | Team invitations & seat management |
| `/api/v1/ai` | `modules/ai/ai.routes.ts` | Encrypted AI providers, Agents CRUD/versioning/duplicate/archive, Playground `/test`, approvals & budgets |
| `/api/v1/knowledge` | `modules/knowledge/knowledge.routes.ts` | Knowledge docs, URL extraction (`/extract-url`) & RAG chunks |
| `/api/v1/integrations` | `modules/integrations/integrations.routes.ts` | Encrypted connector vault, OAuth/PKCE Gmail & Outlook, outreach/CRM/calendar adapters |
| `/api/v1/webhooks` | `modules/webhooks/webhooks.routes.ts` | Outbound webhook endpoints, `X-Neqtra-Signature` HMAC signing & secret rotation |
| `/api/v1/meetings` | `modules/meetings/meetings.routes.ts` | Calendar availability & booked meetings |
| `/api/v1/workflows` | `modules/workflows/workflows.routes.ts` | Visual DAG workflows, immutable versions, templates, executions, approvals & sequences |
| `/api/v1/notifications` | `modules/notifications/notifications.routes.ts` | In-app notifications & preferences |
| `/api/v1/usage` | `modules/usage/usage.routes.ts` | Usage metering, quota limits & 70%/85%/100% alerts |
| `/api/v1/billing` | `modules/billing/billing.routes.ts` | Subscriptions & HMAC-verified Stripe / Razorpay webhooks |
| `/api/v1/reports` | `modules/reports/reports.routes.ts` | Saved reports & CSV export |
| `/api/v1/api-keys` | `modules/apikeys/apikeys.routes.ts` | SHA-256 hashed workspace API keys |
| `/api/v1/admin` | `modules/admin/admin.routes.ts` | Platform Super Admin console APIs (`requirePlatformAdmin`) |
| `/api/v1/events` | `lib/realtime.ts` | Server-Sent Events (SSE) real-time stream |

---

## 3. Frontend Architecture (`apps/web/src/`)

### State & API Client
- **Auth Store (`store/auth.ts`)**: Persisted Zustand store tracking `user`, `accessToken`, `refreshToken`, `activeOrgId`, `activeWorkspaceId`, `runtime` flags, and `overrideOrg`.
- **API Helper (`lib/api.ts`)**: Automatically injects `Authorization: Bearer ...`, `X-Organization-Id`, and `X-Workspace-Id` headers, calls `/api/v1/...` (proxied by Vite to `http://localhost:4000`), and handles transparent token refresh on `401`.
- **Real-time (`hooks/useRealtimeEvents.ts`)**: Subscribes to `/api/v1/events/stream` via `EventSource`.

### Route Map (`App.tsx`)
- **Public (`PublicLayout.tsx`)**: `/`, `/features`, `/ai-agents`, `/integrations`, `/pricing`, `/contact`, `/privacy`, `/terms`, `/login`, `/register`.
- **Full-Screen Setup Wizards**:
  - `/app/agents/new` — Create Inbox Agent (6-step wizard)
  - `/app/agents/:id/edit` — Edit Inbox Agent (hydrates existing `AIAgent` + `AgentConfiguration`)
- **Authenticated Workspace (`AppShell.tsx`, `/app/*`)**:
  - `/app` (`OverviewPage`), `/app/setup` (`SetupWizardPage`), `/app/agents` (`AgentsPage`), `/app/inbox` (`InboxPage`), `/app/automations` (`AutomationPage`), `/app/leads` (`LeadsPage`), `/app/leads/:id` (`LeadDetailsPage`), `/app/pipeline` (`PipelinePage`), `/app/contacts` (`ContactsPage`), `/app/meetings` (`MeetingsPage`), `/app/integrations` (`IntegrationsHubPage`), `/app/mailboxes` (`MailboxesPage`), `/app/knowledge` (`KnowledgePage`), `/app/api-keys` (`ApiKeysPage`), `/app/analytics` (`AnalyticsPage`), `/app/notifications` (`NotificationsPage`), `/app/billing` (`BillingPage`), `/app/team` (`TeamPage`), `/app/settings` (`SettingsPage`).
- **Platform Super Admin (`AdminLayout.tsx`, `/admin/*`)**:
  - `/admin`, `/admin/tenants`, `/admin/users`, `/admin/plans`, `/admin/ai`, `/admin/feature-flags`, `/admin/audit-logs`.

---

## 4. AI Inbox Agent Architecture

- **Models (`packages/database/prisma/schema.prisma`)**:
  - `AIAgent`: Core identity, `type`, `executionMode` (`SUGGEST_ONLY` | `APPROVAL_REQUIRED` | `AUTONOMOUS`), `status` (`DRAFT` | `TESTING` | `ACTIVE` | `PAUSED` | `ARCHIVED`), `currentVersion`, `testedAt`, `dailyBudgetUsd`.
  - `AgentConfiguration`: Stores prompt settings plus structured JSON columns:
    - `workingHours`: `{ enabled, start, end, timezone }`
    - `automationRules`: Inbound mode, outreach tools, reply logic, intent categories, Smart Follow-up, WhatsApp fallback, reply delay, qualification flag, Email/LinkedIn writing notes, standing instructions, calendar options, attached workflows, and company/knowledge metadata.
    - `escalationRules`: Subject/campaign trigger keywords, match mode, human-takeover domains/emails, and complaint escalation flag.
    - `approvalSettings`: `approveEverything`, per-category `categoryApprovals` (`needs_approval` | `auto_send`), notification channels, and CRM push target.
  - `AgentVersion`: Immutable snapshot created on every `POST /ai/agents` and `PATCH /ai/agents/:id`.
  - `AgentTestSession` / `AgentTestMessage`: Strictly isolated Playground runs (`POST /ai/agents/:id/test`); sets `testedAt` so the agent is eligible for `POST /ai/agents/:id/activate`.

---

## 5. Workspace Settings Persistence (`SettingsPage.tsx`)
Workspace-level preferences for **Escalation Rules** (`companyProfile.escalationRules`) and **No-Show & Cancellation Flows** (`companyProfile.meetingFlows`) are stored in `Workspace.companyProfile` via `PATCH /api/v1/workspaces/:id`, while outbound webhooks are persisted in `WebhookEndpoint` via `/api/v1/webhooks`.

---

## 6. Key Engineering Conventions
1. **ESM `.js` extensions in backend/shared imports**: `apps/api` and `packages/*` use NodeNext/ESM module resolution (`"type": "module"`). Always include `.js` on relative TypeScript imports (e.g. `import { env } from '../../config/env.js'`).
2. **Build order matters**: `apps/api` and `apps/web` import compiled outputs from `packages/*`. After modifying `packages/types`, `packages/shared`, or `packages/database`, run `npm run build` (or build the specific workspace package first) so `tsc` sees updated `.d.ts` files.
3. **Never expose secrets in API responses**: AI provider keys (`encryptedApiKey`) and webhook secrets (`encryptedSecret`) are encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`) and stripped before serialization (return boolean flags like `hasApiKey` instead).
4. **Preserve Prisma enum alignment**: When mapping `Conversation.intent` or `Lead` statuses in analytics/filters, verify exact enum members in `packages/database/prisma/schema.prisma` (e.g., `IntentCategory` uses `REQUESTING_PRICING`, `REQUESTING_INFO`, `PARTNERSHIP_INQUIRY`, etc.).
