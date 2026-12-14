# DATABASE.md — PostgreSQL & Prisma Schema Notes

Database schema resides in `packages/database/prisma/schema.prisma`. Detailed legacy ER diagrams also live in `docs/database.md`.

---

## 1. Migrations Status

- **New SQL Migrations Added During Reconstruction**: **None**.
- Existing Prisma schema models already provided flexible JSONB extension columns (`Workspace.companyProfile`, `AgentConfiguration.workingHours`, `automationRules`, `escalationRules`, `approvalSettings`) and enum states (`ApprovalStatus`: `PENDING`, `APPROVED`, `EDITED_AND_APPROVED`, `REJECTED`, `EXPIRED`; `MeetingStatus`: `PROPOSED`, `CONFIRMED`, `RESCHEDULED`, `CANCELLED`, `COMPLETED`, `NO_SHOW`; `AgentStatus`: includes `ARCHIVED`), so zero breaking DDL migrations were needed.
- **Database Sync Command**: `npm run db:generate` regenerates `@prisma/client` (verified v6.19.3 during final build); `npm run db:deploy` applies committed Prisma migrations.

---

## 2. Key Models Used Across Reconstructed Modules

| Model | Key Columns & Purpose | Tenant Keys |
| :--- | :--- | :--- |
| `Organization` / `OrganizationMember` | Top-level tenant boundary, status (`SUSPENDED` enforcement), RBAC role | `id`, `organizationId` |
| `Workspace` | Client/sales workspaces + `companyProfile` JSON (inbox saved custom views, escalation rules, no-show/cancellation policies, company info) | `organizationId`, `id` |
| `AIAgent` & `AgentConfiguration` | Agent lifecycle (`DRAFT`, `ACTIVE`, `PAUSED`, `TESTING`, `ARCHIVED`), `workingHours`, `automationRules`, `escalationRules`, `approvalSettings` | `organizationId`, `workspaceId` |
| `KnowledgeDocument` / `KnowledgeChunk` | Uploaded `.txt`/`.md`/`.csv` sales playbooks & vector/chunk ranking (`READY` filter) | `organizationId`, `workspaceId` |
| `Contact` & `Lead` & `LeadScoreHistory` | Persistent prospect records, pipeline stage assignment, deal value (`dealValueCents`), AI scoring breakdown | `organizationId`, `workspaceId` |
| `Conversation` & `Message` | Persistent email/LinkedIn/WhatsApp threads, `intent`, `unreadCount`, `deliveryStatus`, external message IDs | `organizationId`, `workspaceId` |
| `ApprovalRequest` & `ApprovalDecision` | Pending human-in-the-loop drafts + `APPROVED`/`EDITED_AND_APPROVED`/`REJECTED` history (used by Redraft History tab & External/MCP approvals) | `organizationId`, `workspaceId` |
| `Meeting` | Meeting status (`PROPOSED`, `CONFIRMED`, `RESCHEDULED`, `CANCELLED`, `NO_SHOW`), timezone, start/end overlap detection | `organizationId`, `workspaceId` |
| `Workflow` / `WorkflowVersion` / `WorkflowExecution` / `SalesSequence` | DAG definitions, immutable published versions, step logs, stop-on-reply sequences | `organizationId`, `workspaceId` |
| `IntegrationConnection` & `IntegrationCredential` | Connected provider statuses & AES-256-GCM encrypted credentials (`ENCRYPTION_KEY`) | `organizationId`, `workspaceId` |
| `WebhookEndpoint` & `WebhookDelivery` | HMAC-SHA256 webhook endpoints + delivery status logs | `organizationId`, `workspaceId` |
| `APIKey` | Prefix, SHA-256 `keyHash` (`@unique`), `scopes`, optional workspace lock, `revokedAt`, `expiresAt`, `lastUsedAt` | `organizationId`, `workspaceId` |
| `ActivityEvent` | String `eventType` audit trail (now also records `MEETING_NO_SHOW` and `MEETING_RESCHEDULED`) | `organizationId`, `workspaceId` |
