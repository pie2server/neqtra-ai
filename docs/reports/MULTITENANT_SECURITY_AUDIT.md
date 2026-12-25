# NEQTRA AI — MULTI-TENANT SECURITY AUDIT (AUDIT 3)

> **Scope:** Server-side enforcement across Leads, Contacts, Unified Inbox, CRM Pipelines, Integrations, Webhooks, Workflows, AI Agents/Classifications/Approvals, Knowledge Base, Meetings, API Keys/MCP, Real-time SSE, and Billing.  
> **Verification Evidence:** `apps/api/src/stage1.test.ts`, `apps/api/src/external-mcp.test.ts`, and freshly executed `apps/api/src/audit-verification.test.ts` (`4/4 passed`, verifying intra-organization workspace isolation between `ws1` & `ws2` and cross-org isolation `Org B -> Org A`).

---

## 1. Critical Intra-Organization Workspace Isolation Defect Discovered & Fixed

### Finding Summary
Neqtra AI supports **multiple isolated Workspaces within a single Organization** (`X-Organization-Id` + `X-Workspace-Id` headers). While list endpoints (`GET /api/v1/leads`, `GET /api/v1/workflows`, `GET /api/v1/integrations`, etc.), `apps/api/src/lib/realtime.ts` (SSE), `external.routes.ts`, and `mcp.routes.ts` scoped queries by both `organizationId` and `workspaceId`, **individual `:id` endpoints across 10 route modules filtered only by `{ id, organizationId }`**.

An authenticated member of Organization A switched to Workspace 2 (`X-Workspace-Id: ws2`) could previously read, update, trigger, pause, cancel, or delete records belonging to Workspace 1 (`ws1`) by supplying their UUIDs.

### Patched Endpoints Verified by `audit-verification.test.ts`
Added `...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {})` (preserving legacy omitted-header calls while strictly locking active workspace context) in:

| File Path | Routes Patched | Verified `404` Cross-Workspace Test |
| :--- | :--- | :--- |
| `apps/api/src/modules/leads/leads.routes.ts` | `GET /:id`, `PATCH /:id`, `POST /:id/notes`, `DELETE /:id` | `GET` & `PATCH /api/v1/leads/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/contacts/contacts.routes.ts` | `GET /:id`, `PATCH /:id`, `DELETE /:id` | `GET /api/v1/contacts/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/inbox/inbox.routes.ts` | `GET /:id`, `POST /:id/messages`, `POST /:id/notes`, `POST /:id/assign`, `PATCH /:id` | `GET` & `PATCH /api/v1/conversations/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/knowledge/knowledge.routes.ts` | `DELETE /documents/:id` | `DELETE /api/v1/knowledge/documents/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/meetings/meetings.routes.ts` | `POST /:id/cancel`, `POST /:id/no-show`, `POST /:id/reschedule` | `POST /api/v1/meetings/:id/cancel` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/ai/ai.routes.ts` | `GET/PATCH/DELETE /agents/:id`, `/test`, `/activate`, `/pause`, `/archive`, `/duplicate`, `/executions`, `/redraft-history`, `/classifications/:id`, `/replies/generate`, `/replies/:id/regenerate`, `/approvals/:id/approve`, `/approvals/:id/reject` | `GET` & `POST /pause` `/api/v1/ai/agents/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/integrations/integrations.routes.ts` | `GET /:id`, `POST /:id/test`, `POST /:id/sync`, `GET/PATCH /:id/mappings`, `GET /:id/resources`, `POST /:id/rotate-credentials`, `DELETE /:id` | `GET` & `POST /test` `/api/v1/integrations/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/webhooks/webhooks.routes.ts` | `POST /:id/rotate-secret`, `POST /:id/test`, `GET /:id/deliveries` (via `endpoint: { workspaceId }`), `DELETE /:id` | `POST /api/v1/webhooks/:id/rotate-secret` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/workflows/workflows.routes.ts` | `/executions/:executionId*`, `/approvals/:approvalId*`, `/sequences/:sequenceId/enroll` (+ contact `workspaceId` match!), `/sequences/:id/cancel`, `GET/PATCH/DELETE /:id`, `/:id/publish`, `/:id/execute` | `GET` & `POST /publish` `/api/v1/workflows/:id` (`ws2 -> ws1` = `404`) |
| `apps/api/src/modules/pipelines/pipelines.routes.ts` | `POST /:id/stages` | Protected alongside org check |

---

## 2. Verified Workspace & API Key / MCP Isolation

- **Cross-Organization Rejection:** User B requesting `/api/v1/leads` with `X-Organization-Id: orgA` or `X-Workspace-Id: ws1` consistently receives **`403 Forbidden`** (`middleware/auth.ts` `requireTenantContext` validates `OrganizationMember` and verifies `Workspace.organizationId`).
- **API Key & MCP Scopes:** `audit-verification.test.ts` verified that a key scoped to `ws1` calling `GET /api/external/v1/leads` never receives `ws2` leads, and calling MCP tool `get_thread` with a `ws2` conversation ID returns **`404`**.

---

## 3. Remaining Open Multi-Tenant / Security Risks

| Finding | File & Route / Function | Evidence | Severity | Recommended Correction |
| :--- | :--- | :--- | :---: | :--- |
| Hardcoded test fallback secrets in payment webhooks | `apps/api/src/modules/billing/billing.routes.ts:193, 234` (`POST /webhooks/stripe`, `POST /webhooks/razorpay`) | Uses `process.env.STRIPE_WEBHOOK_SECRET || 'whsec_test_stripe_secret'` and `process.env.RAZORPAY_WEBHOOK_SECRET || 'whsec_test_razorpay_secret'`. In a misconfigured deployment without env vars, anyone knowing the fallback string can forge webhook events. | **Critical** | Fail closed (`503` / `401`) outside `NODE_ENV === 'test'` whenever `STRIPE_WEBHOOK_SECRET` or `RAZORPAY_WEBHOOK_SECRET` is unset, and verify HMAC over raw unparsed request body bytes. |
| Single global secret for all provider inbound webhooks + body-supplied workspace routing | `apps/api/src/modules/integrations/integrations.routes.ts:251-308` (`POST /inbound/:provider`) | All 27 providers verify `X-Neqtra-Signature` with `INBOUND_WEBHOOK_SECRET || env.JWT_SECRET`, and `targetWorkspaceId` can be read from `req.body.workspaceId`. | **High** | Bind inbound webhook routes to per-integration encrypted webhook secrets (`integrations/:integrationId/inbound`) and remove fallback to `env.JWT_SECRET`. |
| Org-wide `SavedReport` and `APIKey` nullable `workspaceId` | `apps/api/src/modules/reports/reports.routes.ts:69`, `apikeys/apikeys.routes.ts:90` | `APIKey` with `workspaceId: null` grants org-wide access across all workspaces; `GET /reports/:id/export` filters `organizationId` only. | **Medium** | Require explicit workspace selection when creating API keys unless an `ORG_OWNER` explicitly requests org-wide scope, and scope workspace reports to `workspaceId`. |
| Organization-level RBAC vs per-workspace permissions | `packages/database/prisma/schema.prisma` (`OrganizationMember`, `Role`) | Roles (`ORG_OWNER`, `ADMIN`, `MANAGER`, `AGENT`, `VIEWER`) apply per organization rather than per individual workspace (`IntegrationPermission` / workspace roles are not yet differentiated per team member). | **Medium** | Add optional `WorkspaceMembership` role overrides if strict workspace-level member partitioning is required. |
| AI credits not deducted from `Subscription.creditsRemaining` | `apps/api/src/modules/ai/ai.runtime.ts:151-185` (`recordAIUsage`) vs `billing.routes.ts:475` | `creditsRemaining` stays static (`1000`) while `AIUsageRecord` logs USD spend (`AIUsageBudget` checks daily/monthly USD, not plan credits). | **High** | Atomically decrement `Subscription.creditsRemaining` inside `recordAIUsage()` and enforce quota exhaustion cleanly. |
