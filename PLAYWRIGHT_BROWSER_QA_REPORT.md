# Playwright browser QA report — neqtra-ai

- **Date:** 2026-12-17
- **App under test:** http://localhost:5173 (Vite dev server), API http://localhost:4000. Both were already running; neither was restarted.
- **Method:** a Playwright browser agent drove the real UI (Chromium) at 1440×900, 1024×768, 768×1024 and 390×844. It read accessibility snapshots, console output and network requests. The coordinator spot-checked findings independently (marked **[re-verified]**).
- **Evidence:** 200 screenshots in `qa/playwright-2026-12-17/`. One screenshot (`api-keys-created.png`) was left out because it shows an API key. The original set, including that file, is in `/Users/apple/neqtra-qa/`. The key has been revoked.
- **Scope rules followed:** only `@example.test` accounts. No messages sent, no meetings booked, no checkout, no other tenant's data touched. No source code was changed.

## 1. Overall assessment

The product is broad and mostly real on desktop. Public site, auth basics, setup wizard, leads, pipeline, contacts, agents, workflows, knowledge and API keys work end to end. Empty states are honest. No fake metrics are presented as real. Tenant isolation and admin refusal held under direct API probing.

It is **not release-ready**:

- **The inbox doesn't work on tablet or phone.** On those screens a conversation can't be opened at all.
- **Team invitations can't be accepted.**
- **There is no password reset, and no way to change a password.**
- **Access tokens survive logout.**
- **Weak passwords are accepted.**
- **The workspace plan limit isn't enforced.**
- **Public pricing and credits contradict the in-app plans.**
- **Most custom dialogs ignore Escape and lack dialog semantics.**

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 2 |
| Medium | 11 |
| Low | 11 |

## 2. Routes inspected

**Public:** `/`, `/about`, `/features`, `/pricing`, `/integrations`, `/ai-agents`, `/mcp`, `/demo`, `/contact`, `/roadmap`, `/privacy`, `/terms`, `/cookies`, `/login`, `/register`, and an unknown route.

**App:**

| Group | Routes |
|---|---|
| Core | `/app`, `/app/setup`, `/app/inbox`, `/app/agents`, `/app/agents/new`, `/app/agents/:id/edit` |
| Leads and sales | `/app/leads`, `/app/leads/:id`, `/app/contacts`, `/app/pipeline` |
| Meetings and follow-ups | `/app/meetings`, `/app/meeting-reminders`, `/app/follow-ups` |
| Automation | `/app/automations`, `/app/knowledge` |
| Connections | `/app/mailboxes`, `/app/integrations` |
| Insights | `/app/analytics`, `/app/notifications` |
| Account | `/app/team`, `/app/billing`, `/app/api-keys`, `/app/settings` (all 8 tabs) |
| Redirect to the marketing home (D10) | `/app/overview`, `/app/inbox-monitor`, `/app/workflows`, `/app/workspaces`, `/app/security`, `/app/support`, unknown `/app/*` |

**Admin:** `/admin` and its sub-routes, checked only for refusal of a normal user.

## 3. Features tested

| Feature | Result |
|---|---|
| Public pages (14 plus an unknown route) | Pass: all load; no placeholder text, broken images or page overflow |
| Public nav, footer, mega-menu, mobile menu | Pass, see D16 and D19 |
| Demo and Contact forms | Empty-submit validation only. Full submit not tested (it would send a message) |
| Register: empty, invalid email, 3-character password, duplicate email (case-insensitive) | Pass |
| Register: weak password | **Fail (D7)** |
| Login: wrong password, unknown user | Pass: same generic message for both |
| Login: valid | Pass, see D20 |
| Logout and back button; signed-out `/app` URLs | Pass (redirect to `/login`); server-side see **D5** |
| Forgot or reset password | **Missing (D8)** |
| Setup wizard (9 steps) creating an agent | Pass, with data loss (D12) |
| Dashboard empty state | Pass: sample visual is labelled "Sample" |
| Inbox on desktop: folders, filters, search, time filter, palette, new thread, log inbound | Pass |
| Inbox on tablet and phone | **Fail (D1, D18)** |
| Inbox dialogs and Escape | **Fail (D3)** |
| Draft AI Reply | **Fail (D11)** |
| Leads: list, search, filter, columns, CSV export, import dialog, create, detail, stage, note | Pass, see D13 and D14 |
| Pipeline: totals, weighted revenue, drag-and-drop | Pass |
| Contacts | Pass |
| Agents: list, tabs, grid/list, 6-step edit, save | Pass, see D12 and D21 |
| Workflows: templates, builder, save, settings, publish | Pass, see D22 |
| Knowledge: ingest, retrieval test | Pass |
| Meetings and reminders | Pages render; booking not tested; see D23 |
| Mailboxes and Integrations dialogs | Open; Escape fails (D3) |
| Team invite | **Fail end-to-end (D2)**; see D24 |
| Billing | Renders; not paid; contradictions (D4) |
| API keys: create, masked after reload, revoke | Pass; revoke has no confirmation (D9) |
| Settings → create workspace | Quota not enforced (D6) |
| Workspace switcher | Pass; Master View not kept (D17) |
| Admin for a normal user | Pass: UI redirects to `/app`; API returns 403 "Platform Super Admin access required" |
| Tenant isolation | Pass: the second account gets 404 for the first account's lead, conversation and agent; a spoofed org header gets 403 |

## 4. Defects

Reproduced at least twice unless marked otherwise. Screenshot names refer to files in `qa/playwright-2026-12-17/`.

### High

**D1 — Inbox can't open a conversation on tablet or phone** **[re-verified from screenshots]**

- **Route:** `/app/inbox`
- **Steps:** resize to 390×844 or 768×1024, open `/app/inbox`, tap a conversation row.
- **Expected:** the thread and composer open.
- **Actual:** nothing changes. No thread, no Reply or Takeover. At 1024 px the thread pane is about 216 px wide: warning text is cut off, the contact panel is hidden and the "Pending approval" chip is clipped.
- **Evidence:** `resp-390-inbox-thread-open.png`, `resp-390-inbox-thread-click-2.png`, `resp-768-inbox-thread-click.png`, `resp-1024-inbox.png`
- **Reproducible:** yes

**D2 — Team invitations can't be accepted**

- **Route:** `/app/team`
- **Steps:**
  1. Invite `qa-member-x92@example.test` as Sales Rep.
  2. Sign out.
  3. Register that address, and also try `/register?invite=<token>`.
- **Expected:** the user joins the inviting organization.
- **Actual:**
  - The UI shows only a raw "one-time invitation token": no link, no instructions.
  - `/accept-invite`, `/invite`, `/invitations/accept` and `/join` all redirect to the marketing home.
  - Registering creates a new organization with the invitee as owner, and the invitation stays pending.
  - Pending invitations can't be revoked.
  - The invite API response includes `tokenHash`.
- **Evidence:** `team-invite-created.png`, `member-after-register.png`
- **Reproducible:** once (only one spare test account)

### Medium

**D3 — Escape doesn't close most custom dialogs; no dialog semantics**

- **Routes:** `/app/inbox`, `/app/leads`, `/app/mailboxes`, `/app/integrations`
- **Steps:** open any of these dialogs: Inbox Shortcuts, New Conversation, Lead Imports, Create Inbox View, Add mailbox, Add outbound tool. Press Escape.
- **Expected:** the dialog closes and focus returns to the opener.
- **Actual:**
  - The dialogs stay open. A backdrop click doesn't close Shortcuts either.
  - They have no `role="dialog"`, focus isn't moved into them, and the Shortcuts close button has no name.
  - Shortcuts itself lists "Esc — Close popovers".
  - For contrast, the Lead, Import CSV and command-palette dialogs do close on Escape.
- **Evidence:** `inbox-modal-stuck.png`, `inbox-new-thread.png`, `mailboxes-connect.png`, `integrations-add-tool.png`
- **Reproducible:** yes
- **Severity:** Medium; High for keyboard-only users.

**D4 — Pricing and credits contradict each other** **[re-verified from screenshots]**

- **Routes:** `/pricing`, app header, `/app/billing`
- **Actual:**

  | Where | What it says |
  |---|---|
  | Public site | "50 free credits"; Professional $60 / 200 credits, Growth $150 / 500, Business $250 / 1,000, Agency $500 / 2,500 |
  | App header for a new trial | "Starter \| 1000 credits" |
  | `/app/billing` | Starter $49 / 1,000, Growth $149 / 10,000, Agency $399 / 50,000, Enterprise $999 / 250,000 |

- **Expected:** one consistent plan catalogue.
- **Evidence:** `public-pricing-desktop.png`, `app-billing-full.png`
- **Reproducible:** yes

**D5 — Access token keeps working after logout (security)** **[re-verified]**

- **Route:** API `/api/v1/auth/*`
- **Steps:**
  1. Log in.
  2. `POST /api/v1/auth/logout` returns 200.
  3. `GET /api/v1/auth/me` with the same access token.
- **Expected:** 401.
- **Actual:** 200. Re-verified by the coordinator with curl: 200 before logout, logout 200, 200 after.
- **Related:**
  - The access JWT lives about 15 minutes.
  - Access and refresh tokens are kept in `localStorage` (`neqtra-auth-v1`).
  - The SSE URL puts the JWT in the query string (`/api/v1/events/stream?token=…`), so it can end up in logs.
- **Reproducible:** yes

**D6 — Workspace quota not enforced**

- **Route:** `/app/settings` → Workspaces
- **Steps:** with Billing showing "Workspaces 1 / 1 (100%)", create a second workspace.
- **Expected:** refused, or an upgrade prompt.
- **Actual:** 201 Created. Billing then shows "2 / 1 (200%)", with no warning.
- **Evidence:** `settings-create-workspace.png`
- **Reproducible:** yes

**D7 — Weak passwords accepted (security)**

- **Route:** `/register`
- **Steps:** register with password `password`.
- **Expected:** rejected as too weak.
- **Actual:** account created; the only rule is a minimum of 8 characters.
- **Evidence:** `auth-register-weak-pw-8.png`
- **Reproducible:** yes

**D8 — No way to reset or change a password**

- **Routes:** `/login`, `/forgot-password`, `/reset-password`, Settings → Profile, `/app/security`
- **Actual:**
  - `/login` has no "Forgot password" link.
  - `/forgot-password` and `/reset-password` redirect to `/`.
  - Settings → Profile is read-only.
  - `/app/security` redirects to the marketing home.
- **Reproducible:** yes

**D9 — API key revoked with no confirmation**

- **Route:** `/app/api-keys`
- **Steps:** click "Revoke API key".
- **Expected:** a confirmation step, since revoking can't be undone.
- **Actual:** `DELETE` is sent at once (200).
- **Reproducible:** once (one key)

**D10 — Listed or unknown routes send signed-in users to the marketing home**

- **Routes:** `/app/overview`, `/app/inbox-monitor`, `/app/workflows`, `/app/workspaces`, `/app/security`, `/app/support`, any unknown `/app/*`, and unknown public routes.
- **Expected:** the page, or an in-app 404.
- **Actual:** a silent redirect to `/`.
- **Evidence:** `app-unknown-route-redirects-to-marketing.png`
- **Reproducible:** yes

**D11 — "Draft AI Reply" fails without clear feedback**

- **Route:** `/app/inbox`, thread view
- **Steps:** click "Draft AI Reply" (clicked once only, per the testing rules).
- **Actual:**
  - `POST /api/v1/ai/replies/generate` returns 502: `AI_PROVIDER_ERROR`, "AI provider OPENAI failed: API key is not configured".
  - No draft appears and no error was visible about 12 s later; a short-lived toast may have been missed.
  - Providers & Models shows the platform providers as AWAITING_CREDENTIALS, and Gemini as ERROR "Missing Gemini API key".
- **Expected:** a persistent, clear message that AI drafting isn't configured, or the button disabled.
- **Reproducible:** once (by rule)

**D12 — Setup wizard answers lost or overwritten in agent edit**

- **Routes:** `/app/setup`, `/app/agents/:id/edit`
- **Steps:**
  1. Enter company "QA Org" in the setup wizard.
  2. Open the agent's edit page.
  3. Save without changes.
- **Actual:** the company name, description and website fields are empty, and saving replaced the description with "Schedule me…".
- **Expected:** the wizard's answers are kept.
- **Reproducible:** yes

**D13 — Lead form: server-only validation and raw field names**

- **Route:** `/app/leads`, create dialog
- **Steps:** enter an invalid email, score 150 and deal value −500, then submit.
- **Actual:**
  - The form submits; the server returns 400.
  - The only feedback is a toast: "Request validation failed: email, score, dealValueCents". No inline errors.
  - The visible labels aren't linked to their inputs.
- **Evidence:** `lead-create-invalid.png`
- **Reproducible:** yes
- **Severity:** Low/Medium

### Low

| ID | Route | Defect | Evidence |
|---|---|---|---|
| D14 | `/app/leads` | A search with no matches shows "No leads yet / Create your first lead" | — |
| D15 | `/app/pipeline` "Add Custom Stage" | Dialog overlay leaves an undimmed strip about 20 px tall at the top | `pipeline-add-stage.png` |
| D16 | Public mega-menu | "Agencies", "Sales & SDR teams", "Founders", "vs email automation", "vs shared inbox tools" all link to `/features`; "vs hiring an SDR" goes to `/pricing` | — |
| D17 | Workspace switcher | "Master View (All)" reverts to "Primary Sales Workspace" after a reload; a specific workspace does persist | — |
| D18 | `/app/inbox` at 390 px | The "Any time" select overlaps "Focus"; the folder list (Pending approvals, Drafts…) can't be reached | `resp-390-inbox.png` |
| D19 | All pages | The same `<title>` on every page; `/favicon.ico` returns 404 | console |
| D20 | `/login` | After login you land on `/app`, not the page you came from; `/login` still shows the form when signed in | — |
| D21 | Agents, Workflows, Analytics, Settings tabs | Tabs don't change the URL, so they can't be linked or bookmarked | — |
| D22 | Workflow builder | Name field truncated ("…→ U"); second node clipped at the canvas edge; canvas much shorter than the node library | `workflow-from-template.png` |
| D23 | `/app/meetings` | "Date (UTC)" shown beside an Asia/Calcutta time zone; slots presented as "live availability" with no calendar connected; Schedule stays disabled after picking a slot, with no hint why | — |
| D24 | `/app/team` | The only org owner has an enabled "Remove" button and role dropdown for themselves. **Suspected** lockout; not clicked | — |

## 5. Visual and responsive findings

- **1440 and 1024:** no page-level horizontal overflow. At 1024 the inbox is cramped (D1). Integration, analytics and pipeline tab rows scroll inside their containers, which is acceptable.
- **768:** the sidebar becomes a hamburger drawer and works. The inbox thread doesn't open (D1).
- **390:** no page overflow; the drawer works; the lead table scrolls inside its card; the public mobile menu opens and closes, and closes on Escape. The inbox fails (D1, D18).
- **Visual defects:** D15, D18, D22 and D23.

## 6. Accessibility findings

- **Controls with no accessible name:**
  - Inbox: composer send button, archive icon, tag "+" button, Shortcuts close button.
  - Lead detail: back-arrow link and both selects.
  - Agent edit: one icon button.
- **Inputs labelled only by placeholder:**
  - Demo and Contact forms (including the select), setup step 2, Team invite email and role.
  - Knowledge and Meetings fields, inbox search.
  - The lead dialog's visible labels aren't linked to their inputs.
- **Errors not announced:** the login error has no `role="alert"` or `aria-live`. Register errors use visible text and `aria-invalid`.
- **Toggles without state:** setup-wizard option cards and Contact chips have no `aria-pressed`; the mobile nav and sidebar groups have no `aria-expanded`.
- **Headings:** `/app/inbox` has no `h1`; the dashboard jumps from `h1` to `h3`.
- **Contrast below 4.5:1:**
  - Grey `#9CA3AF` text: 2.5:1 (step numbers, inbox dates).
  - "|" separators: 1.4:1.
  - Green "Sent by agents": 3.8:1.
  - "Needs reply" and tab labels: 4.2–4.4:1.
- **Dialogs:** see D3. The command palette and the Lead dialog behave correctly.
- **Keyboard:** focus is visible; there is no skip link (about 14 tabs before page content); pipeline cards can't be dragged by keyboard, but a lead's stage can be changed from its detail page.

## 7. Console and network errors

| Request or message | Status | Notes |
|---|---|---|
| `GET /favicon.ico` | 404 | Every page |
| `POST /api/v1/ai/replies/generate` | 502 | D11 |
| `POST /api/v1/leads` | 400 | D13: validation errors shown only as a toast |
| `GET /api/v1/events/stream?token=…` | net::ERR_ABORTED | The SSE connection closing on navigation. The query-string token is a concern (D5) |
| A lead fetch returning 404 | 404 ×3 | Retried 3 times |
| `POST /api/v1/auth/login` | 401 | Expected (wrong-password tests) |
| `/api/v1/admin/*` | 403 | Expected (refusal test) |
| Cross-tenant fetches | 404 | Expected (isolation test) |
| `POST /api/v1/auth/register` | 409 | Expected (duplicate email) |

There were no CORS or WebSocket errors, no CSP violations and no JavaScript exceptions from this app.

## 8. Placeholder honesty

- **Honest empty or placeholder states:**
  - Dashboard ("Sample" disclosed) and Inbox (empty, with a clear warning that no email integration is connected).
  - Leads, Contacts, Pipeline, Meetings, Reminders.
  - Notifications, Approval Center, Workflows, Analytics (zeros).
  - Mailboxes, Integrations, Webhooks.
- **Looks functional but isn't:**
  - The team invite (D2).
  - The quota display (D6).
  - Draft AI Reply with no provider configured (D11).
  - "Live availability" with no calendar (D23).
  - Public pricing and credits versus the in-app plans (D4).
  - The reply composer's Send button is enabled while "No connected email integration" is shown. It was not clicked.
- **No fake metrics or sample data presented as real were found.**

## 9. Not tested, and why

- **External accounts, payments and sends (excluded by the rules):**
  - OAuth connections: Gmail, Outlook, Google and Microsoft calendars.
  - Stripe and Razorpay checkout.
  - Outbound sends.
  - Activating the agent, booking a meeting, creating a sequence.
- **Would send a message:** full Demo and Contact form submissions.
- **Needs a file upload, or an AI or external call:** CSV import with a file, "Fill from website", Playground "Run".
- **Blocked by D2:** behaviour of the Sales Rep role (the invite can't be accepted).
- **No tool available:** screen-reader testing.
- **Not present in the app:** j/k thread navigation (not implemented and not advertised).

**One external navigation happened.** Clicking "Connect Google Workspace mailbox" sends the browser to accounts.google.com. The agent stopped on that page, entered nothing and navigated back.

## 10. Test data left in the dev database

- **`qa-weak-x92@example.test`, password `password`:**
  - Created by the weak-password test (D7).
  - Owns org "QA Org" with workspaces "Primary Sales Workspace" and "QA Second WS".
  - That org also holds:
    - a draft agent;
    - a lead and contact "QA TestLead", with one note;
    - a conversation "QA test thread (no send)";
    - two knowledge documents;
    - a published "Inbox Triage" workflow;
    - a pending invitation;
    - a revoked API key.
- **`qa-member-x92@example.test`:** owns a separate org, "QA Member Org", because of D2.

If this database is shared, delete or rotate both accounts.

## 11. Verification status

- Every defect above was observed in the browser by the QA agent.
- **D1, D4 and D5 were independently re-verified** by the coordinator (screenshots, and a curl reproduction for D5).
- D24 is suspected, not verified.
- No source code, configuration or database schema was changed. Nothing was staged or committed.
