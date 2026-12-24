# Neqtra AI — Admin UI & UX QA Report

## 1. Environment & Methodology
- **Frontend Target**: `http://localhost:5173` (Vite dev server wired to live local API at `http://localhost:4000`, PostgreSQL on `localhost:5433`, Redis on `127.0.0.1:6379`).
- **Viewports Audited**:
  - Desktop (`1280x800`)
  - Mobile (`390x844`)
- **Tooling**: Live browser inspection via `browser` subagent across authenticated Super Admin routes (using an ephemeral test Super Admin removed after QA), plus runtime console/network monitoring and bounding-box overflow checks.
- **Host-Verified Browser Artifact**: `/Users/apple/.gemini/antigravity/brain/8005c228-119c-4d2e-bcc2-fae8a0a52d53/browser_evidence/9d7356ef-59fa-4770-bdf0-47c2b3b9e48e/final_step_68.png` (preceded by `/Users/apple/.gemini/antigravity/brain/8005c228-119c-4d2e-bcc2-fae8a0a52d53/browser_evidence/9d7356ef-59fa-4770-bdf0-47c2b3b9e48e/final_step_62.png` and `/Users/apple/.gemini/antigravity/brain/8005c228-119c-4d2e-bcc2-fae8a0a52d53/browser_evidence/9d7356ef-59fa-4770-bdf0-47c2b3b9e48e/final_step_32.png`).

---

## 2. Routes & Interactive Workflows Verified

Every route below loaded with HTTP `200`, **0 JavaScript console errors**, **0 failed 4xx/5xx API requests**, and **0px horizontal page overflow** (`html`/`body`/`main` bounding widths matched `1280px` desktop / `390px` mobile):

1. **`/login` -> `/admin` (`/admin/overview`)**: Login redirected Super Admin cleanly into Executive Platform Overview. Verified `7d` / `30d` / `90d` selector, DB-backed KPIs, live header telemetry badge (`DB <N>ms · Redis OK`), collapsible sidebar toggle, and `Cmd+K` Quick-Jump Search modal.
2. **`/admin/organizations` & 9-Tab Detail Drawer**: Verified search/status/plan filters and opened the Organization Detail Drawer across all 9 tabs (`Overview` + internal note form, `Members`, `Workspaces`, `Subscription`, `Billing`, `AI Usage`, `Integrations`, `Activity`, `Security`).
3. **`/admin/users` & Inspect Drawer**: Verified search, role/status filter tabs, and User Inspect drawer (Platform Role, Refresh Sessions count, Revoke Sessions / Trigger Recovery Workflow actions, and recent activity).
4. **`/admin/workspaces`**: Rendered multi-tenant workspace rows, timezones, CRM/Ops counts, and credits.
5. **`/admin/subscriptions` & `/admin/plans`**: Rendered subscription filters and plan catalog.
6. **`/admin/billing`**: Rendered Revenue KPIs, `Payment Transactions`, `Invoices`, and `Billing Webhooks` tabs.
7. **`/admin/ai-usage`**: Rendered model/org usage panels, credit ledger, and opened the `Atomic AI Credit Adjustment` modal.
8. **`/admin/agents` & `/admin/workflows`**: Rendered agent status list, workflow definitions, executions, sequence enrollments, and live BullMQ status.
9. **`/admin/integrations`**: Rendered provider registry status without exposing secrets.
10. **`/admin/inbox-monitor`**: Verified aggregate counts and failure diagnostics only — **no private message bodies rendered**.
11. **`/admin/support`**: Verified Support Tickets table, `Create Customer Support Ticket` modal, and `Start Audited Customer Inspection (Impersonation)` modal.
12. **`/admin/security`, `/admin/audit-logs`, `/admin/settings`, `/admin/feature-flags`, `/admin/ai`**: Rendered cleanly with no errors.
13. **`/admin/system-health`**: Rendered PostgreSQL connectivity, Redis ping, BullMQ queue depths, honest unconfigured S3 config indicator, and API worker telemetry.

---

## 3. Defects Found During QA & Fixed Immediately

All isolated defects spotted in Pass 1 were fixed in source, rebuilt, and **re-verified PASS** in Pass 2 & Pass 3:

| Defect Found in Pass 1 | Root Cause & Fix Applied | Pass 2/3 Verification |
|---|---|---|
| Transient `Redis Offline` on initial `/admin/overview` concurrent load | `apps/api/src/lib/redis.ts` (`getRedisCommandClient()`) lacked a shared in-flight connect lock (`sharedConnectPromise`), allowing parallel `/overview` + `/system-health` requests to observe `status: 'connect'` before ready | **PASS** — Header pill (`Redis OK`), `Live Infrastructure`, and `BullMQ` cards agree on reload |
| Missing numeric count on `/admin/system-health` (`" ticks"`) | `AdminGovernancePages.tsx` referenced non-existent `d.worker.totalRecoveryTicks`; updated to match `getWorkerTelemetry()` (`bullmqRunning` / `running` + `recoveredStalledExecutions`) | **PASS** — Renders `"BullMQ Active · 0 stalled recovered"` |
| Raw 36-char org UUIDs on `/admin/ai-usage` (`Usage by Organization`) | Historical `AIUsageRecord` rows whose org no longer existed fell back to raw UUID in `admin-operations.routes.ts`; formatted fallback as `Archived Org (<8-char>)` | **PASS** — Zero raw 36-char UUIDs rendered |
| Action buttons wrapping on `/admin/users` (`Orgs (1)`, `Revoke Admin`) | Added `whitespace-nowrap` on the Actions flex container in `AdminUsersPage.tsx` | **PASS** — Single-line aligned action buttons |
| Mobile `Super Admin` breadcrumb wrapping at `390x844` | Added `whitespace-nowrap overflow-hidden` and `truncate` on terminal breadcrumb item in `AdminPrimitives.tsx` | **PASS** — Single-line mobile breadcrumb with `0px` horizontal overflow |
| Bottom desktop sidebar items (`Feature Flags`, `Platform Settings`) clipped behind sticky footer at `800px` viewport height | Tightened sidebar vertical padding/spacing in `AdminLayout.tsx` (`py-1.5 space-y-2`, `py-[3px]`, slimmed footer) | **PASS** — Pass 3 confirmed `Feature Flags` (`y=554..575`) and `Platform Settings` (`y=576..597`) fit completely inside `<nav>` (`y=56..706.5`) |

---

## 4. Minor Cosmetic Items Noted (Non-Blocking)
- Native `<select>` dropdown height/baseline padding on macOS Chromium shows minor vertical top alignment variance relative to `<input>` controls (`AdminOrganizationsPage.tsx`, `AdminGovernancePages.tsx`).
- Two adjacent inline `<Badge>` elements on `AdminAIPage.tsx` concatenate without whitespace if inspected via raw `DOM.textContent` (`UnknownCONNECTED`), though visually separated by Tailwind flex `gap-2`.
- Descriptive helper strings in `AdminPlansPage.tsx` / `AdminFeatureFlagsPage.tsx` contain literal backticks around `/app`.
