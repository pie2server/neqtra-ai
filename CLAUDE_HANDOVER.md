# CLAUDE_HANDOVER.md — Phase 17 Engineering Handover & Acceptance Matrix

**Project**: Neqtra AI (`underfive.ai` full product reconstruction under Neqtra AI branding)  
**Repository Branch / Path**: `master` (`/Users/apple/.gemini/antigravity/scratch/neqtra-ai`)  
**Status**: Reconstructed across Phases 0–17; builds cleanly, passes all `39/39` API integration tests and `0` typecheck errors across all 7 workspace packages. Preserves all pre-existing `/admin/*` Super Admin Console and `/auth/runtime` work.

---

## 1. Completed Modules & Changed Files Summary

### Design System & Core UI (`apps/web/src/`)
- Updated tokens/fonts in `index.html`, `tailwind.config.js`, `src/styles/tokens.css`, `src/index.css`.
- Updated `Button.tsx`, `Input.tsx`, `Primitives.tsx` (`Switch`, `Tabs`), `ProviderIcon.tsx` (11 custom vector icons added).
- Created `components/ui/Modal.tsx` (body-portaled, `role="dialog"`), `Drawer.tsx` (body-portaled, `role="dialog"`), `Popover.tsx`.

### Public Website (`apps/web/src/layouts/PublicLayout.tsx`, `src/pages/public/`)
- `PublicLayout.tsx`, `HomePage.tsx`, `MarketingPages.tsx`, `App.tsx`: Full reconstruction of announcement bar, pill navbar, Hero, 4-card overview, 3-tab workflow switcher, 23-tile integration grid, FAQ accordion, Credit/Infra pricing with Monthly/Annual toggle, Contact form, `/mcp`, `/demo`, `/about`, `/roadmap`, `/privacy`, `/terms`, `/cookies`.

### Application Shell & Authenticated Modules (`apps/web/src/`)
- `layouts/AppShell.tsx`: `#FAF8F5` cream sidebar, `53px` sticky header, live plan/credits badge, notifications popover, Quick Create Workspace modal, navigation updated with `/app/follow-ups` & `/app/meeting-reminders`.
- `pages/app/SettingsPage.tsx`: Left sub-nav (`Profile`, `Workspaces`, `Escalation rules`, `No-show flow`, `Cancellation flow`, `Usage`, `LLM / BYOK`, `Webhooks`) persisted in `Workspace.companyProfile` and backend settings endpoints.
- `pages/app/InboxPage.tsx`: Saved Custom Views (`+ Create view`), View Imports modal, Category + Unread filters, 5s Delayed Send Undo, inline Pending AI Approval banner (`Approve`, `Edit in composer`, `Reject`, `Takeover`).
- `pages/app/AgentsPage.tsx` & `AgentSetupPage.tsx`: Edit hydration (`/app/agents/:id/edit`), Duplicate & Archive actions, Step 3 Sales Playbook `.txt/.md/.csv` upload, Redraft History panel, inline dry-run Playground, Step 4 shareable calendar link.
- `pages/app/LeadsPage.tsx`: Configurable Columns popover, Quick Preview Drawer, `Modal`-based Create Lead & CSV Import dialogs, responsive toolbar wrapping.
- `pages/app/MeetingsPage.tsx`: Timezone input, `Calendar & Booking` vs `Meeting Reminders` tabs, reschedule & mark no-show actions.
- `pages/app/AutomationPage.tsx`: `/app/follow-ups` route awareness, `All`/`Live`/`Drafts` filter, expanded 16-node `NODE_LIBRARY`, `Test Workflow` and `Workflow Settings` Drawers.
- `pages/app/IntegrationsHubPage.tsx` & `MailboxesPage.tsx`: Fixed `email_bison` catalog key mapping, added Close/Attio/GoHighLevel/Firecrawl/Airscale + LinkedIn partner provider matching.

### Backend & Shared Packages (`apps/api/src/`, `packages/integrations/src/`)
- `packages/integrations/src/core/catalog.ts`: Added `EMAIL_BISON`, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`, `GOHIGHLEVEL`, `CLOSE`, `ATTIO`, `FIRECRAWL`, `AIRSCALE`.
- `apps/api/src/modules/ai/ai.routes.ts`: Added `workingHours`/`automationRules`/`escalationRules`/`approvalSettings` persistence, `archived` filter, `/archive`, `/duplicate`, `/redraft-history`.
- `apps/api/src/modules/meetings/meetings.routes.ts` & `apps/api/src/lib/activity.ts`: Added `/no-show`, `/reschedule` (with overlap check), and activity event types `MEETING_NO_SHOW` / `MEETING_RESCHEDULED`.
- `apps/api/src/middleware/api-key.ts`, `modules/external/external.routes.ts`, `modules/mcp/mcp.routes.ts`, `app.ts`: Added `/api/external/v1/*` REST API + `/api/mcp` JSON-RPC 2.0 MCP server + rate-limit skip for read-only `GET /auth/me` and `GET /auth/runtime`.
- `apps/api/src/external-mcp.test.ts`: Added 3 end-to-end test cases covering API key auth, scopes, cross-workspace isolation, External API CRUD, MCP JSON-RPC tools, agent duplication/archive/redraft-history, and meeting reschedule/no-show.

---

## 2. Feature-by-Feature Acceptance Matrix

| Module | Reference Inspected | Impl. Complete | Backend Connected | Automated + Browser Tested | Visual Differences / Remaining Blockers |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Public Website (`/`, `/pricing`, `/integrations`, `/mcp`, `/demo`, `/about`, `/roadmap`, legal) | Yes | Yes | Static / Contact form | Build + Desktop/Mobile Browser QA | Exact copy adapted cleanly for Neqtra AI brand |
| Application Shell & Workspaces | Yes | Yes | Yes (`/workspaces`, `/notifications`, `/auth/runtime`) | Stage 1 + Browser QA (`1280/769/390`) | None blocking |
| Unified Inbox & Inline Approvals | Empty thread in ref | Yes (Saved Views, Delayed Send, Inline Approvals) | Yes (`/conversations`, `/ai/approvals`) | Stage 2/3 + Typecheck | Populated reference thread visual parity limited because ref account had `0` threads |
| Inbox Agents & 4-Step Setup/Edit Wizard | Yes | Yes (Create, Edit, Playbook, Redraft History, Working Hours, Duplicate/Archive) | Yes (`/ai/agents*`, `/knowledge/documents`) | Stage 3 + `external-mcp.test.ts` + Browser Edit QA | None blocking |
| Leads, Columns & Quick Preview Drawer | Table yes; Drawer empty in ref | Yes | Yes (`/leads*`) | Stage 2 + Mobile E2E create/reload/drawer QA | Column toggle persistence in `Workspace.companyProfile` pending |
| Meetings & Meeting Reminders | Yes | Yes (Slots, Book, Reschedule, No-Show, Reminders tab) | Yes (`/meetings*`) | `external-mcp.test.ts` + Browser QA | Live Google/Microsoft Calendar booking requires OAuth client env vars |
| Follow-ups & Visual Workflows | Yes | Yes (`/app/follow-ups`, Filters, 16-node library, Test/Settings Drawers) | Yes (`/workflows*`, `/workflows/sequences`) | Stage 5 + Browser QA | Advanced branch drag-repositioning on canvas can be expanded |
| Integrations Hub & Mailboxes | Yes (Slack blocked at `slack.com`) | Yes (23 providers, honest disconnected states, test/sync) | Yes (`/integrations*`, `/webhooks*`) | Stage 4 + Browser QA | Desktop `1280×800` Integrations 7th tab (`Webhooks`) slightly overflows tab strip; 11 new providers need vendor API adapters + live keys |
| Settings, Usage, BYOK & Billing | Yes | Yes | Yes (`/workspaces`, `/ai/usage`, `/ai/providers`, `/billing`) | Stage 6 + Browser QA | Live Stripe/Razorpay checkout requires merchant env keys |
| External REST API (`/api/external/v1`) & MCP (`/api/mcp`) | Yes (`docs.underfive.ai`) | Core parity (12 routes / 12 MCP tools) | Yes (SHA-256 `APIKey`, scopes, Prisma) | `external-mcp.test.ts` (`3/3` pass) | Remaining extended `docs-public` (`84` ops) / `mcp` (`47` tools) endpoints can be added incrementally |
| Admin Console (`/admin/*`) | N/A (Neqtra extension) | Preserved intact | Yes (`/api/v1/admin/*`) | `admin-dashboard.test.ts` (`1/1` pass) | Uncommitted pre-existing enhancement preserved |

---

## 3. Recommended Next Phase Tasks for Claude Code

1. **Fix `IntegrationsHubPage.tsx` Tab Wrapping/Scroll**: Adjust horizontal tab container spacing on `1280px` desktop so all 7 integration tabs fit without clipping `Webhooks`.
2. **Configure Live External Provider Credentials & Adapters**: Supply `.env` credentials (`GOOGLE_CLIENT_ID/SECRET`, `MICROSOFT_CLIENT_ID/SECRET`, `STRIPE_*`, `OPENAI/GEMINI_API_KEY`) and wire live polling/sync handlers in `packages/integrations/src/` for newly added providers (`EMAIL_BISON`, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`, `CLOSE`, `ATTIO`, `GOHIGHLEVEL`, `FIRECRAWL`, `AIRSCALE`).
3. **Expand `/api/external/v1` and `/api/mcp` Surface**: Add remaining specialized campaign/sender/knowledge endpoints beyond the 12 core tools if external automation clients require them.
4. **Persist Leads Table Column Preferences**: Save `visibleCols` from `LeadsPage.tsx` into `Workspace.companyProfile.leadColumns` via `PATCH /workspaces/:id`.
5. **Review Uncommitted Diff & Prepare Release Commits**: Inspect `git status` and commit logical milestones (`design-system`, `public-site`, `app-modules`, `external-api-mcp`, `admin-console`, `handover-docs`) once production credentials and deployment tests are verified.
