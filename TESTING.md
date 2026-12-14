# TESTING.md — Build, Typecheck, Automated Suite & Browser QA Results

All results below were observed directly against the final code state on `2026-12-12`.

---

## 1. Automated Build & Typecheck

- **Command**: `npm --prefix /Users/apple/.gemini/antigravity/scratch/neqtra-ai run build && npm --prefix /Users/apple/.gemini/antigravity/scratch/neqtra-ai run typecheck`
- **Outcome**: **PASS (`exit code 0`)**
- **Packages Verified**:
  - `@neqtra/types` (`build` + `typecheck`)
  - `@neqtra/shared` (`build` + `typecheck`)
  - `@neqtra/database` (`prisma generate` + `build` + `typecheck`)
  - `@neqtra/integrations` (`build` + `typecheck`)
  - `@neqtra/ai-engine` (`typecheck`)
  - `@neqtra/api` (`build` + `typecheck`)
  - `@neqtra/web` (`tsc -b && vite build` — 2,118 modules transformed, `0` errors + `typecheck`)

---

## 2. Automated Integration Test Suite (Vitest + Supertest + Live PostgreSQL)

- **Command**: `npm --prefix /Users/apple/.gemini/antigravity/scratch/neqtra-ai run test`
  *(Note: executed outside the restricted terminal sandbox because PostgreSQL runs on host TCP `localhost:5433`.)*
- **Outcome**: **PASS — `8 passed (8)` test files, `39 passed (39)` tests**, duration `2.02s`
- **Test Files Covered**:
  1. `apps/api/src/stage1.test.ts` (`8/8`): Health DB connectivity, AES-256-GCM encryption + tamper rejection, Tenant A/B registration, refresh token rotation, cross-tenant isolation, RBAC enforcement, multi-workspace creation.
  2. `apps/api/src/stage2.test.ts` (`6/6`): Contact CRUD, Lead CRUD/CSV/merge/activity, Pipeline weighted revenue, Unified Inbox conversation + honest channel connection checks + notes/assignments, Team invites, cross-tenant SSE isolation.
  3. `apps/api/src/stage3.test.ts` (`6/6`): AI agents, RAG knowledge chunking, approval center flows, tools, safety, budget enforcement.
  4. `apps/api/src/stage4.test.ts` (`6/6`): Integration hub, OAuth/PKCE, signed webhooks, CRM mappings, calendar slots, isolation.
  5. `apps/api/src/stage5.test.ts` (`5/5`): Condition evaluator + secret redaction, 15 workflow templates + cloning + versioning + execution, approval gate pause/resume, persistent Delay node, opt-out sequence suppression (`422`) & isolation.
  6. `apps/api/src/stage6.test.ts` (`4/4`): Analytics, revenue intelligence, usage metering, billing webhooks, reports, Super Admin suspension/reactivation.
  7. `apps/api/src/admin-dashboard.test.ts` (`1/1`): Platform Admin overview, tenant plan/credit overrides, OmniRoute AI, feature flags reflected in `/auth/runtime`.
  8. `apps/api/src/external-mcp.test.ts` (`3/3` — **newly added**): Missing/invalid/revoked API key rejection on `/api/external/v1` and `/api/mcp`; least-privilege API key scope enforcement (`403`) + cross-workspace spoofing prevention (`403`); External REST `/me` + lead creation; MCP JSON-RPC manifest (`12` tools), `tools/list`, `tools/call` (`create_lead`); agent `duplicate`/`archive`/`redraft-history`; meeting `reschedule` + `no-show`.

---

## 3. Browser Visual, Responsive & E2E Smoke Verification

Executed against live local dev servers (`http://localhost:5173` + `http://localhost:4000` + PostgreSQL 17):
- **Public Pages (`/`, `/pricing`, `/integrations`)** at `1280×800` and `390×844`: `200 OK`, `0` console errors, `0` failed requests, `0` horizontal overflow, loaded `DM Sans`/`Gloock`/`Inter`/`Newsreader`/`JetBrains Mono`, working 3-tab workflow switcher and FAQ accordion.
- **Authenticated App (12 routes)** across `1280×800`, `769×812`, `390×844`:
  - `/app`, `/app/inbox`, `/app/agents`, `/app/agents/new`, `/app/leads`, `/app/follow-ups`, `/app/meeting-reminders`, `/app/integrations`, `/app/mailboxes`, `/app/automations`, `/app/settings`, `/app/billing`.
  - Zero `500` errors and zero console errors.
  - **Mobile `390×844` Re-verification After Fixes**:
    - `/app/leads` action toolbar wraps cleanly across 2 rows with `0` horizontal overflow.
    - `"Create Lead"` modal renders with `role="dialog"` above the `53px` sticky header backdrop.
    - Created `"E2E Lead"` (`POST /api/v1/leads` -> `201`), reloaded page, verified DB persistence in table, and opened Lead Quick Preview Drawer (`role="dialog"`).
  - **Desktop `1280×800` Re-verification After Fixes**:
    - `/app/agents` -> `"Edit"` hydrated `/app/agents/:id/edit` wizard cleanly from DB.
    - Navigation across `/app/meeting-reminders`, `/app/automations`, `/app/integrations` produced `0` `429` errors and `0` `500` errors.
