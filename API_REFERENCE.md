# API_REFERENCE.md — Internal REST v1 & External REST v1

The public API documentation is at **`/docs.html`** (`/api/docs` leads there), as JSON at **`GET /api/docs.json`** and as text for AI assistants at **`GET /api/docs/llms.txt`**.

---

## 1. Internal SaaS API (`/api/v1/*`)

Requires `Authorization: Bearer <accessToken>`, `X-Organization-Id: <uuid>`, and optional `X-Workspace-Id: <uuid>`.

- **Auth (`/api/v1/auth`)**: `POST /register`, `POST /login`, `POST /refresh`, `GET /me`, `GET /runtime` (`/me` & `/runtime` exempted from write rate limiting).
- **Workspaces (`/api/v1/workspaces`)**: `GET /`, `POST /`, `GET /:id`, `PATCH /:id` (top-level merges `companyProfile` JSON cleanly without clobbering sibling keys such as `leadColumns` vs `inboxViews`), `DELETE /:id`.
- **AI & Autonomous Lifecycle (`/api/v1/ai`)**: `GET /agents?archived=true|false`, `POST /agents`, `PATCH /agents/:id`, `POST /agents/:id/activate`, `POST /agents/:id/pause`, `POST /agents/:id/archive`, `POST /agents/:id/duplicate`, `GET /agents/:id/redraft-history`, `POST /agents/:id/test`, `POST /process-incoming` (end-to-end inbound message -> classify -> score -> RAG -> calendar slots -> safety/escalation -> approval/delivery), `POST /replies/generate`, `POST /replies/:id/regenerate`, `GET /approvals`, `POST /approvals/:id/approve`, `POST /approvals/:id/reject`, `GET /usage`, `GET /costs`, `GET|PUT /budgets`, `GET /tools`, `POST /tools/:id/execute`.
- **Integrations (`/api/v1/integrations`)**: `GET /catalog`, `GET /`, `GET /:id`, `POST /:provider/connect`, `POST /:id/test` (auto OAuth token refresh + resilient HTTP tests), `POST /:id/sync` (OAuth email + CRM/outbound adapter sync with `ExternalRecordMapping` deduplication), `GET /:id/resources` (live campaigns & mailboxes), `POST /:id/rotate-credentials`, `GET|PATCH /:id/mappings`, `POST /inbound/:provider` (HMAC signed + idempotent `WebhookEvent` + normalized inbox ingestion).
- **Meetings (`/api/v1/meetings`)**: `GET /`, `GET /availability`, `POST /`, `POST /:id/cancel`, `POST /:id/no-show`, `POST /:id/reschedule` (overlap check + activity event logging).
- **Workflows & Workers (`/api/v1/workflows`)**: `GET /metrics`, `GET /templates`, `POST /templates/:key/clone`, `GET /worker-status`, `POST /worker-tick`, `POST /sequences/:id/cancel`, CRUD, `POST /:id/publish`, `POST /:id/execute` (`useDraft: true` option runs unsaved/draft canvas changes without overwriting active production version), `/approvals/*`.
- **Billing (`/api/v1/billing`)**: `GET /plans`, `GET /subscription`, `GET /entitlements`, `GET /invoices`, `GET /payments`, `POST /checkout` (real Stripe Session / Razorpay Order when configured; `422` otherwise), `POST /cancel`, `POST /webhooks/stripe`, `POST /webhooks/razorpay`.

---

## 2. External REST API (`/api/external/v1/*`) — 24+ Operations

Authenticates with `X-API-Key: nq_live_...` or `Authorization: Bearer nq_live_...` (`apps/api/src/middleware/api-key.ts`). Enforces non-revoked/non-expired key, organization status, workspace lock, and explicit per-route scope. Paginated endpoints accept `?page=1&limit=25` and return `meta: { page, limit, total }`.

| Method & Path | Scope | Purpose |
| :--- | :--- | :--- |
| `GET /api/external/v1/me` | Valid Key | Authenticated org, locked workspaceId & key scopes |
| `GET /api/external/v1/workspaces` | `workspaces:read` | Accessible workspaces |
| `GET /api/external/v1/inbox-managers` | `agents:read` | List workspace AI inbox agents |
| `GET /api/external/v1/inbox-managers/:id` | `agents:read` | Single agent details & config |
| `POST /api/external/v1/inbox-managers/:id/activate` | `agents:write` | Activate agent |
| `POST /api/external/v1/inbox-managers/:id/pause` | `agents:write` | Pause agent |
| `GET /api/external/v1/pending-approvals` | `inbox:read` | Paginated `PENDING` approvals |
| `GET /api/external/v1/replies` | `inbox:read` | Paginated AI replies (`?status=`) |
| `POST /api/external/v1/replies/generate` | `inbox:reply` | Run autonomous AI lifecycle on an inbound message |
| `POST /api/external/v1/replies/:id/approve` | `inbox:approve` | Approve (`editedReply` optional) & dispatch via channel adapter |
| `POST /api/external/v1/replies/:id/reject` | `inbox:approve` | Reject draft with `reason` |
| `POST /api/external/v1/replies/:id/redraft` | `inbox:reply` | Regenerate `proposedReply` via tenant LLM |
| `GET /api/external/v1/threads` | `inbox:read` | Paginated search (`?search=`, `?channel=`) |
| `GET /api/external/v1/threads/:id` | `inbox:read` | Full thread & message history |
| `POST /api/external/v1/threads/:id/messages` | `inbox:reply` | Send outbound reply inside thread |
| `GET /api/external/v1/contacts` | `leads:read` | Paginated contacts list |
| `GET /api/external/v1/leads` | `leads:read` | Paginated leads (`?status=`, `?search=`) |
| `GET /api/external/v1/leads/:id` | `leads:read` | Single lead record |
| `POST /api/external/v1/leads` | `leads:write` | Create/upsert contact & lead |
| `PATCH /api/external/v1/leads/:id` | `leads:write` | Update lead status, score, deal value |
| `GET /api/external/v1/meetings` & `POST /meetings` | `meetings:read` / `write` | List or create workspace meetings |
| `GET /api/external/v1/workflows` & `POST /:id/execute` | `workflows:read` / `write` | List or trigger workflows |
| `GET /api/external/v1/knowledge` | `knowledge:read` | List workspace knowledge docs |
| `GET /api/external/v1/integrations/campaigns` | `integrations:read` | Retrieve campaigns across connected outbound integrations |
| `GET /api/external/v1/analytics/summary` | `analytics:read` | Real DB aggregate KPIs |
