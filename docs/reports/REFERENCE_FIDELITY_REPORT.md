# REFERENCE_FIDELITY_REPORT.md — Parity & Verification Report

This report documents verified visual, layout, responsive, and functional parity checks run directly against the Neqtra AI dev build (`http://localhost:5173` + `http://localhost:4000`) compared with the Underfive.ai target tokens and layout specifications.

---

## 1. Visual & Design-Token Verification (`http://localhost:5173`)

| Dimension | Verified Behavior in Browser Inspection | Status |
| :--- | :--- | :--- |
| Public Typography | `DM Sans`, `Gloock` loaded (`<link>` in `index.html`); crisp hierarchy | Verified |
| App Typography | `Inter`, `Newsreader`, `JetBrains Mono` loaded & applied | Verified |
| Color & Surfaces | `#FFFFFF` canvas, `#FAF8F5` cream sidebar, `#141414` primary, `#17823E` green accent | Verified |
| Public Chrome | `32px` top announcement bar + `60px` floating `.uf-nav-pill` (`1152px` wide at `1280×800`) | Verified |
| Hero & Interactions | `hero-sales-ai.jpg` (`534×400.5px`), interactive 3-tab switcher, working FAQ accordion (`aria-expanded`) | Verified |
| Public Routes Checked | `/` (`47/47` requests OK), `/pricing`, `/integrations` — `0` console errors, `0` failed requests | Verified |

---

## 2. Multi-Viewport Responsive Checks

Tested at **Desktop (`1280×800`)**, **Tablet (`769×812`)**, and **Mobile (`390×844`)**:

- **Desktop (`1280×800`)**:
  - `256×800` fixed/sticky cream sidebar (`#FAF8F5`), `1024px` main content, `53px` top utility bar.
  - `/app/agents/new` & `/app/agents/:id/edit` switch cleanly into full-screen `896px` centered wizard (`65px` top bar, no sidebar).
  - Zero page-level horizontal overflow across all 12 tested routes.
- **Tablet (`769×812`)**:
  - Sidebar collapses behind `"Open menu"` button; opening menu renders slide-over drawer cleanly at `x: 0`.
  - All 12 tested routes rendered at `bodyWidth = 769`, `0` horizontal overflow.
- **Mobile (`390×844`)**:
  - Header simplifies to menu trigger, Notifications, and user avatar pill.
  - `/`, `/pricing`, `/integrations`, and all 12 `/app/*` routes rendered at `bodyWidth = 390`, `0` horizontal overflow.
  - **Defect Found & Fixed During QA**: On `/app/leads` at `390×844`, the 4-button action bar wrapped awkwardly inside buttons and the inline Create Lead modal rendered without `role="dialog"` behind the sticky `53px` header. Fixed by portaling `Modal.tsx` and `Drawer.tsx` to `document.body` at `z-[60]` (`role="dialog"`, `aria-modal="true"`), converting `LeadsPage.tsx` modals to `<Modal>`, and adding `flex-wrap` to the toolbar. Re-verified in browser at `390×844`.
  - **Minor Visual Observation**: On `/app/integrations` at `1280×800`, the 7-item horizontal sub-tab strip scrolls horizontally so the 7th tab (`Webhooks`) slightly clips at the right edge (`We...`) unless scrolled. Recorded honestly in `KNOWN_ISSUES.md`.

---

## 3. Honest Data & Functional Parity Checks

- `/app`: Live onboarding `1/4` state + honest empty analytics cards (`Demo Sales Agent` real DB row).
- `/app/inbox`: Real empty state (`"No conversations found"`); 5s delayed send + undo + approval banner wired to real `ApprovalRequest` & `conversations` endpoints.
- `/app/leads`: Created `"E2E Lead"` (`e2e-verify@neqtra.local`) via modal (`POST /api/v1/leads` -> `201`), reloaded page, verified DB persistence in table, and opened Quick Preview Drawer (`role="dialog"`).
- `/app/agents` -> `/app/agents/:id/edit`: Verified Edit Wizard hydration against PostgreSQL record.
- `/app/integrations`, `/app/mailboxes`, `/app/follow-ups`, `/app/meeting-reminders`, `/app/automations`, `/app/billing`: All displayed real DB counts/trial quotas (`0/1000` credits, `2/2` AI agents, `"NONE CONNECTED"`).
- **Rate-Limit Defect Found & Fixed During QA**: Rapid consecutive SPA route loads triggered HTTP `429` on `GET /api/v1/auth/me` and `GET /api/v1/auth/runtime`. Updated `apps/api/src/app.ts` to skip rate limiting on read-only `/me` and `/runtime` GET checks while keeping brute-force protection on login/register/refresh. Re-verified `0` `429`/`500` responses in follow-up browser QA.
