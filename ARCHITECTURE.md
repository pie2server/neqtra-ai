# ARCHITECTURE.md — Neqtra AI System Architecture

## 1. High-Level Topology

```text
  Browser / SPA (React 18 + Vite)           External REST / MCP Clients
  apps/web (port 5173 dev)                  (Cursor, Claude, Custom Backends)
             │                                           │
             │ JWT + X-Organization-Id + X-Workspace-Id  │ X-API-Key / Bearer nq_live_*
             ▼                                           ▼
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ apps/api (Express + TypeScript, port 4000)                              │
  │  ├─ /api/v1/*          Internal SaaS REST routes (22 domain routers)    │
  │  ├─ /api/v1/events     Tenant-scoped SSE real-time stream               │
  │  ├─ /api/external/v1/* API-key scoped external REST parity endpoints    │
  │  └─ /api/mcp           JSON-RPC 2.0 MCP server (12 workspace tools)     │
  └───────────────┬───────────────────────────────┬─────────────────────────┘
                  │                               │
                  ▼                               ▼
  ┌──────────────────────────────┐  ┌───────────────────────────────────────┐
  │ packages/ai-engine           │  │ packages/integrations                 │
  │  - Multi-provider LLM router │  │  - 23-provider catalog metadata       │
  │  - Intent classification     │  │  - Channel adapters + OAuth helpers   │
  │  - Lead scoring + RAG ranker │  │  - HMAC-SHA256 webhook verification   │
  └───────────────┬──────────────┘  └───────────────┬───────────────────────┘
                  │                               │
                  └───────────────┬───────────────┘
                                  ▼
                  ┌───────────────────────────────┐
                  │ packages/database (Prisma)    │
                  │ PostgreSQL 17                 │
                  └───────────────────────────────┘
```

## 2. Multi-Tenant & RBAC Isolation

1. **JWT User Context (`apps/api/src/middleware/auth.ts`)**:
   - `requireAuth` validates the signed JWT Bearer access token and resolves active `User` state.
   - `requireTenantContext` validates `X-Organization-Id` against `OrganizationMember` and (when provided) verifies `X-Workspace-Id` belongs to that organization (`deletedAt: null`) and blocks `SUSPENDED` organizations (except Platform Admins via `/api/v1/admin/*`).
   - `requirePermission(permission)` checks mapped role capabilities (`@neqtra/types`).
   - Rate limiter on `/api/v1/auth` protects mutating auth endpoints (`60 req / 15m` in non-test environments) while skipping `GET /me` and `GET /runtime` so client navigation/revalidation does not falsely trigger `429`.

2. **API Key & MCP Context (`apps/api/src/middleware/api-key.ts`)**:
   - Authenticates callers using `X-API-Key` or `Authorization: Bearer nq_live_...`.
   - Hashes the presented key with SHA-256 (`@neqtra/shared`) and looks up `APIKey.keyHash`.
   - Enforces non-revoked (`revokedAt: null`), non-expired, non-suspended organization status, optional workspace lock (`record.workspaceId`), and explicit scope checks (`hasApiKeyScope`).
   - Rejects cross-workspace spoofing via mismatched `X-Workspace-Id` with `403 ForbiddenError`.

## 3. Frontend Architecture (`apps/web`)

- **Routing (`apps/web/src/App.tsx`)**:
  - **Public site (`PublicLayout`)**: `/`, `/features`, `/agents`, `/integrations`, `/pricing`, `/contact`, `/mcp`, `/demo`, `/about`, `/roadmap`, `/privacy`, `/terms`, `/cookies`, `/login`, `/register`, `/forgot-password`, `/reset-password`.
  - **Authenticated Dashboard (`AppShell`)**: `/app`, `/app/inbox`, `/app/agents`, `/app/agents/new`, `/app/agents/:id/edit`, `/app/leads`, `/app/leads/:id`, `/app/pipeline`, `/app/follow-ups`, `/app/automations`, `/app/meetings`, `/app/meeting-reminders`, `/app/integrations`, `/app/mailboxes`, `/app/knowledge`, `/app/analytics`, `/app/team`, `/app/settings`, `/app/billing`, `/app/api-keys`, `/app/webhooks`.
  - **Platform Admin Console (`AdminLayout`)**: Preserved `/admin/*` management views (`AdminOverviewPage`, `AdminTenantsPage`, `AdminUsersPage`, `AdminPlansPage`, `AdminAIPage`, `AdminFeatureFlagsPage`, `AdminAuditLogsPage`).
- **State & Caching**:
  - `useAuthStore` (`zustand` + `persist` key `neqtra-auth-v1`) holds tokens, active organization/workspace selection, and synced runtime subscription/plan metadata from `/auth/runtime`.
  - TanStack React Query caches server entities keyed by `[resource, activeOrgId, activeWorkspaceId]`.
- **Portaled Overlays (`Modal.tsx`, `Drawer.tsx`, `Popover.tsx`)**:
  - `Modal` and `Drawer` render via `ReactDOM.createPortal(..., document.body)` at `z-[60]` with `role="dialog"`, `aria-modal="true"`, Escape dismissal, and backdrop containment so overlays never collide with `AppShell`'s `sticky top-0 z-30` header or Tailwind `space-y-*` margins.
