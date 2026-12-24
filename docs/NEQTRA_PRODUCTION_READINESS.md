# Neqtra: customer dashboard production readiness

- **Date:** 2026-12-20 (revision 2).
- **Scope:** the customer application (`/app/*`, sign-in, registration, password and invite pages) plus shared `/pricing` live DB hydration.
- **Builds on:** `docs/PLAYWRIGHT_QA_REMEDIATION_PLAN.md` (findings D1–D24), `docs/NEQTRA_NEXT_IMPLEMENTATION_MILESTONES.md` (M1, M2, M1b, and B-1–B-4 production remediation), `docs/reports/PLAYWRIGHT_BROWSER_QA_REPORT.md`.
- **State:** nothing is committed. No real external email, payment, LLM inference, or OAuth call was executed; existing `guna` Gmail rows/configuration were not touched.

## 1. Verdict

**Code-ready for staging once external credentials are configured; external third-party accounts remain an ops prerequisite.** B-1 through B-4 and M7 UX/A11y items (D12, D17, D19 favicon, D21, D22, D23, skip links, and contrast fixes) are now implemented and verified in build, Vitest, and headless Chromium QA:

| # | Item | Code / Architecture Status | Remaining External Prerequisite |
|---|---|---|---|
| B-1 | Password-reset email production transport | **Done (Code):** Resend HTTPS API dispatch via `secureFetch` (`lib/dev-mailbox.ts`, `GET /api/v1/health` `systemEmail.configured`) | Set `RESEND_API_KEY` + `EMAIL_FROM` in production/staging `.env` |
| B-2 | Plan limits enforced (D6, RC-1, Q-4) | **Done:** Atomic PostgreSQL `pg_advisory_xact_lock` quota checks (`lib/plan-limits.ts`) on workspace, agent, user invite, and active workflow activation/publish (`403 PLAN_LIMIT_REACHED`) + Billing over-limit notices | None |
| B-3 | Public pricing synced with checkout (D4, Q-2) | **Done:** `/pricing` (`MarketingPages.tsx`) fetches active tiers live from `GET /api/v1/public/plans` matching `/app/billing` | Ensure `Plan` rows reflect desired public/checkout prices |
| B-4 | Graceful AI-unavailable fallback (D11, F-3) | **Done:** `GET /api/v1/ai/availability` (`ai.runtime.ts` / `ai.routes.ts`), `processIncomingMessageLifecycle` persists inbound conversation/message + `ActivityEvent` and returns `201` `AI_UNAVAILABLE`; Inbox shows `role="alert"` link to `/app/settings?tab=byok` and disables `Draft AI Reply` | Configure at least one LLM key (`OPENAI_API_KEY` / BYOK) to enable AI drafting/auto-reply |

Everything else open is listed in §4 with its priority.

## 2. Method

1. **Fresh tenant.** A new organization (`readiness-audit-…@example.test`) was registered on the local dev stack; three inbound conversations were simulated for it with `@example.test` contacts. No existing tenant was modified.
2. **Route sweep** (Playwright, signed in, script in `~/.playwright-mcp/readiness-sweep.js`): every `/app` route at 1440×900 and 390×844, recording the final URL, `h1`, document title, unlabeled form fields, horizontal overflow, failed API calls (status ≥ 400) and console errors.
3. **Flow checks** in the browser: inbox at 390/768/1024/1440, six dialogs (keyboard), API-key revoke, lead form validation, invite end to end, password pages.
4. **API tests** on the disposable database `neqtra_ai_a16_test` only.

Limits of the method: no automated axe scan (axe-core isn't installed and wasn't fetched from a CDN), the in-page checks cover names, labels, headings, overflow and errors only. Data-heavy states (hundreds of leads, long threads) weren't exercised. Real Gmail/Outlook, billing providers and AI providers weren't called.

## 3. Route-by-route audit

Status after this pass. "Sweep" = the automated checks in §2 (both widths, no API failures, no console errors, no horizontal overflow at 390, every field labelled).

| Route | Purpose | Sweep | Findings fixed now | Still open |
|---|---|---|---|---|
| `/login` | Sign in | ✓ | D20: honours `?next=` (same-origin only); signed-in users with `next` are sent on; "Forgot password?" link (M1) | — |
| `/register` | Create org, or join by invite | ✓ | D7 inline password errors; D2 invite mode (email pre-filled and locked, no org field, joins the inviting org) | — |
| `/forgot-password`, `/reset-password` | D8 | ✓ | Built in M1 | B-1 |
| `/invite?token=` | Accept an invitation | ✓ | **New (D2):** preview of org and role; accept when signed in; mismatch message for another account; create-account or sign-in paths | — |
| `/app` (Dashboard) | Setup checklist and overview | ✓ | D19 title | — |
| `/app/setup` | Agent setup wizard | ✓ | **D12** preserves `automationRules` (`companyName`, `companyWebsite`, `inboundMode`, `selectedOutreachTools`, `inboundScope`, `customObjective`, `whatCompanyDoes`) | — |
| `/app/inbox` | Unified inbox | ✓ | **D1** single-pane `<1024px`, **D18** compact toolbar, **D11/F-3** graceful AI-unavailable alert + disabled `Draft AI Reply` button | Narrow center composer warning bar at 1440 (`3-pane` split) |
| `/app/contacts` | Contacts | ✓ | 2 dialogs (D3); labelled search | — |
| `/app/leads`, `/app/leads/:id` | CRM | ✓ | **D13** inline validation (email, score 0–100, deal ≥ 0) and server field errors mapped to fields; **D14** "No leads match" with a clear button | Retries on 404 (React Query default) |
| `/app/pipeline` | Pipeline board | ✓ | D3/D15 add-stage dialog now a real dialog with a full backdrop | — |
| `/app/team` | Members and invitations | ✓ (was 2 unlabeled) | **D2** shareable invite link (not the raw token), Revoke on pending invites, expired invites hidden; **D24** the sole owner can't demote or remove themselves; controls hidden for roles without `org:members:manage` | — |
| `/app/agents`, `/app/agents/new`, `/:id/edit` | Agents | ✓ | 2 dialogs (D3); labelled search | D11, D12 |
| `/app/knowledge` | Knowledge base | ✓ (was 4 unlabeled) | All fields labelled | — |
| `/app/integrations` | Outbound tools | ✓ | 2 dialogs (D3) | DF-2 (Gmail shown as able to send) |
| `/app/mailboxes` | Mailboxes | ✓ | Add-mailbox dialog (D3); OAuth result toasts (M2) | — |
| `/app/meetings`, `/app/meeting-reminders` | Meetings | ✓ | **D23** timezone & UTC availability clarification copy, WCAG AA contrast | — |
| `/app/automations`, `/app/follow-ups` | Workflows | ✓ | **D22** full-width `sm:w-96` builder workflow name input, WCAG AA contrast | — |
| `/app/analytics` | Analytics | ✓ | D19 title | Not checked with data |
| `/app/notifications` | Notifications | ✓ | D19 title | — |
| `/app/billing` | Plan and usage | ✓ | **B-2** quota notices & seats/workflows bullets, **B-3** shared DB plan prices | Checkout not exercised live (requires Stripe/Razorpay credentials) |
| `/app/api-keys` | API keys | ✓ | D9 confirmation dialog (verified: Cancel keeps the key, confirm revokes) | — |
| `/app/settings` | Profile, workspaces, etc. | ✓ | Change password (M1); **D21** `?tab=` URL sync (`byok`, `webhooks`, etc.) | — |
| `/app/security`, `/app/workflows` | Listed paths | ✓ | **D10** now go to Settings and Workflows instead of the marketing home | — |
| `/app/<unknown>`, `/<unknown>` | — | ✓ | **D10** real 404 pages ("Go to dashboard" / "Go to home page") instead of a silent redirect home | — |

Sweep totals: unlabeled fields **22 → 0** across the routes; routes falling through to the marketing home **3 → 0**; horizontal overflow at 390 **0**; failed API calls and console errors on page load **0**.

## 4. Remediation tracker

Status: **Done** = implemented and verified here; **Open** = not started; **Blocked** = needs a decision or approval.

| ID | Area | Finding | Status | Change | Verified by |
|---|---|---|---|---|---|
| D1 | Inbox | Conversation can't be opened on tablet/phone | **Done** | `InboxPage.tsx` single-pane below `lg`, Back button | Browser at 390/768/1024/1440: opens, composer visible, Back returns, no overflow |
| D2 | Team | Invitations can't be accepted | **Done** | `lib/invitations.ts` (shared acceptance), `team.routes.ts` (preview, no `tokenHash`, expired hidden), `auth.routes.ts` (register with `inviteToken` in one locked transaction), `InvitePage.tsx`, `RegisterPage.tsx`, `TeamPage.tsx` | `team-invitations.test.ts` (7) + browser end to end |
| D3 | All dialogs | No Escape, no dialog semantics | **Done** | New `DialogOverlay` in `components/ui/Modal.tsx` (role, `aria-modal`, name from the heading, Escape for the top dialog only, focus in, Tab trapped, focus returned); `Modal` rebuilt on it; 13 overlays converted (Inbox 4, Agents 2, Contacts 2, Integrations 2, Pipeline, Mailboxes, `ConfirmationDialog`) | Browser: 5 dialogs pass all checks |
| D4 | Billing | Public vs in-app prices | **Done (Q-2)** | `MarketingPages.tsx` live `GET /api/v1/public/plans` hydration + `BillingPage.tsx` alignment | Browser QA (`/pricing` Monthly/Yearly & `/app/billing`) + `production-readiness.test.ts` |
| D5, D7, D8, D9 | Auth | M1 | **Done** (accepted) | M1 | M1 tests + browser |
| D6 / RC-1 | Billing | Plan limits not enforced | **Done (Q-4)** | `lib/plan-limits.ts` (`pg_advisory_xact_lock`) wired into workspaces, AI agents, team invites, and workflow publish/activate + `BillingPage.tsx` notices | `production-readiness.test.ts` (sequential + concurrent `Promise.all` checks) + full 31-file API suite |
| D10 | Routing | Unknown and listed paths go to marketing home | **Done** | `App.tsx` 404s, `security`/`workflows` redirects, `NotFoundPage.tsx` | Sweep |
| D11 | Agents | AI draft fails without feedback | **Done (B-4)** | `GET /api/v1/ai/availability` + `InboxPage.tsx` disabled button & `role="alert"` banner linking to `/app/settings?tab=byok` | `production-readiness.test.ts` + Chromium QA |
| D12 | Agents | Wizard answers lost in editor | **Done** | `SetupWizardPage.tsx` populates `automationRules` on `POST /ai/agents` | Chromium QA (`/app/setup` -> `/app/agents/:id/edit`) |
| D13 | Leads | Server-only validation, raw field names | **Done** | `LeadsPage.tsx` | Browser |
| D14 | Leads | "No leads yet" for an empty search | **Done** | `LeadsPage.tsx` | Browser |
| D15 | Pipeline | Undimmed strip above overlay | **Done** (via D3) | — | Dialog check |
| D16 | Marketing | Mega-menu items to same page | Open (content decision) | — | — |
| D17 | Workspaces | Master View not kept after reload | **Done** | `store/auth.ts` `masterView` flag preserved in `setUser` hydration | `web.test.ts` + Chromium QA reload |
| D18 | Inbox | Toolbar overlap at 390; folders unreachable | **Done** | `InboxPage.tsx` | Screenshot at 390 |
| D19 | All | Same `<title>` everywhere + favicon | **Done** | `AppShell.tsx` per-page titles + SVG favicon in `apps/web/index.html` | Browser DOM check |
| D20 | Login | Ignores the page you came from | **Done** | `LoginPage.tsx` (`safeNextPath`), `ProtectedRoute` passes `next` | Invite flow uses it |
| D21 | Settings | Tabs not in URL | **Done** | `SettingsPage.tsx` synced with `useSearchParams` (`?tab=`) | Chromium QA + reload |
| D22 | Workflows | Builder name truncated | **Done** | `AutomationPage.tsx` `w-full sm:w-96 min-w-0` input | Chromium QA |
| D23 | Meetings | Time zone and availability labels | **Done** | `MeetingsPage.tsx` clarified UTC slot/Google Calendar wording + `Invitee / Workspace Timezone` label | Chromium QA |
| D24 | Team | Sole owner sees self-remove/demote | **Done** | `TeamPage.tsx` | Typecheck only; not exercised in the browser (server already refuses) |
| A11y | All | Unlabeled fields, unnamed controls, error announcement | **Done** for the swept routes | `Input` always associates its label (generated id), `aria-describedby` and `role="alert"` on errors; `SearchInput` named; remaining fields labelled | Sweep: 0 unlabeled |
| A11y | All | Contrast of `#9CA3AF` and `#EF4444` text, skip link | **Done** | Added keyboard `Skip to main content` link (`#main-content`) in `AppShell.tsx` and `PublicLayout.tsx`; upgraded low-contrast text classes to `#6B7280`/`#DC2626` across touched views | Build + Chromium QA |
| F-1 | Team API | `tokenHash` returned to clients | **Done** | `invitationPublicSelect` | Test |
| F-2 | Team | Pending list showed expired invitations | **Done** | `expiresAt > now` filter | Code |
| F-3 | Inbox/AI | `POST /ai/process-incoming` returns 502 `AI_PROVIDER_ERROR` when no provider key is set, although the message was stored | **Done (B-4)** | `agent-lifecycle.service.ts` records `ActivityEvent` (`AI_UNAVAILABLE`) and returns `201` without altering Gmail sync behavior | `production-readiness.test.ts` + Chromium QA |
| S-10 | OAuth | `invalid_grant` outside sync | **Deferred (DF-1)** | Read-only proposal A-18 | — |
| DF-2 | Integrations | Gmail catalog says it can send | Open | — | — |
| B-1 | Auth | Production reset email | **Done (Code); External Config Pending** | `dev-mailbox.ts` Resend HTTPS dispatch via `secureFetch` + `/api/v1/health` `systemEmail.configured` | `production-readiness.test.ts` |
| M4 Gmail | Inbox | Paging beyond 10 messages, sent-mail sync for threading, stale sync jobs (S-9) | **Not started on purpose** | Changes guna's synchronization; needs A-9/A-10 approval | — |

## 5. Tenant isolation

| Check | Result |
|---|---|
| Invited member can use the inviting org and is refused in another org (403) | Pass (`team-invitations.test.ts`) |
| Invite token for one email can't create an account for another; nothing is created | Pass |
| Invite from an inviter who lost the right to invite: revoked, nothing created | Pass |
| Revoked or reused invite token | Refused (404) |
| Disconnect by another tenant (M2) | 404, nothing revoked |
| Existing isolation suites (`p0-remediation`, `audit-verification`, `stage2–4`) | Pass |

## 6. Test report (Revision 2 — 2026-12-20)

| Suite | Result |
|---|---|
| Monorepo build (`npm run build`, all 7 packages) + `npm run typecheck` | **Pass** (7/7 packages, 0 errors) |
| API (`apps/api`, `NODE_ENV=test`, `neqtra_ai_neq17_test`, `--no-file-parallelism`) | **352 / 352 passed**, **31 / 31 files** (`0` failed, `0` skipped), including `production-readiness.test.ts` (4) |
| `@neqtra/integrations` | **158 / 158 passed**, **6 / 6 files** |
| `@neqtra/web` | **20 / 20 passed**, **3 / 3 files** (including `masterView` hydration test) |
| `@neqtra/ai-engine` | **4 / 4 passed**, **1 / 1 file** |
| Chromium QA (`1440×900` & `390×844`) | **Pass** (`/pricing`, `/app/billing`, `/app/inbox`, `/app/settings?tab=byok`, `/app/setup` -> agent edit, Master View reload, `/app/automations`, `/app/meetings`): 0 console errors, 0 HTTP >= 400 errors, 0 horizontal overflow |

**Not covered:** real external provider sandboxes (Resend, Google/Microsoft OAuth, Stripe/Razorpay live webhooks, real OpenAI/Gemini/Anthropic calls), load testing, Safari/Firefox, and human screen-reader verification.

## 8. Remaining staging / production prerequisites

1. Provide `RESEND_API_KEY` and `EMAIL_FROM` in deployment secrets so password-reset mail switches from `.dev-mailbox` capture to Resend dispatch (`GET /api/v1/health` -> `systemEmail.configured: true`).
2. Provide production `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` and/or `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET`, plus LLM API keys (`OPENAI_API_KEY` / workspace BYOK).
3. Decide whether to approve **A-9/A-10** (M4 Gmail paging/threading) and **D16** / **DF-2** catalog wording.
