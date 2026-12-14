# MCP_REFERENCE.md — Streamable HTTP JSON-RPC MCP Server (`/api/mcp`)

Implemented in `apps/api/src/modules/mcp/mcp.routes.ts` and mounted at `/api/mcp`.

---

## 1. Discovery & Authentication

- **`GET /api/mcp`**: Public discovery manifest returning `name: "neqtra-mcp-server"`, `version: "1.1.0"`, `protocolVersion: "2024-11-05"`, `toolsCount: 20`.
- **`POST /api/mcp`**: Authenticates via `requireApiKey` (`X-API-Key` or `Authorization: Bearer nq_live_...`). Supports JSON-RPC 2.0 methods:
  - `initialize`
  - `notifications/initialized`
  - `ping`
  - `tools/list`
  - `tools/call` (independently enforces `hasApiKeyScope(ctx.scopes, tool.requiredScope)` and strict `organizationId`/`workspaceId` tenant isolation for every single tool call)

---

## 2. Complete 20-Tool Inventory & Required Scopes

| # | Tool Name | Required Scope | Capability |
| :---: | :--- | :--- | :--- |
| 1 | `list_workspaces` | `workspaces:read` | List active workspaces accessible to key |
| 2 | `list_inbox_managers` | `agents:read` | List workspace AI inbox agents |
| 3 | `update_inbox_manager_status` | `agents:write` | Activate or pause an AI agent (`ACTIVE` / `PAUSED`) |
| 4 | `list_threads` | `inbox:read` | List recent conversations with contact & latest preview |
| 5 | `search_conversations` | `inbox:read` | Search threads by subject, contact email, or channel |
| 6 | `get_thread` | `inbox:read` | Fetch full message thread & contact profile |
| 7 | `draft_reply` | `inbox:reply` | Trigger `processIncomingMessageLifecycle` for grounded draft/approval |
| 8 | `list_pending_approvals` | `inbox:read` | List pending human approval drafts |
| 9 | `approve_reply` | `inbox:approve` | Approve (`editedReply` optional) & dispatch reply |
| 10 | `reject_reply` | `inbox:approve` | Reject pending draft with reason |
| 11 | `list_leads` | `leads:read` | List CRM leads in workspace |
| 12 | `create_lead` | `leads:write` | Create/upsert contact + lead |
| 13 | `update_lead` | `leads:write` | Update lead pipeline status, score, or `dealValueCents` |
| 14 | `list_meetings` | `meetings:read` | List workspace meetings |
| 15 | `create_meeting` | `meetings:write` | Schedule/propose a meeting |
| 16 | `list_workflows` | `workflows:read` | List workspace workflows |
| 17 | `trigger_workflow` | `workflows:write` | Trigger a workflow execution with `triggerData` |
| 18 | `list_knowledge_documents` | `knowledge:read` | List uploaded knowledge documents |
| 19 | `search_knowledge` | `knowledge:read` | Rank & retrieve relevant workspace knowledge chunks |
| 20 | `get_analytics_summary` | `analytics:read` | Return live PostgreSQL counts across workspace |
