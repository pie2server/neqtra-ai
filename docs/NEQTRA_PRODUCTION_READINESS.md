# Neqtra: customer dashboard production readiness

- **Date:** 2026-12-18 (revision 1).
- **Scope:** the customer application (`/app/*`, sign-in, registration, password and invite pages). Admin (`/admin`) and marketing pages are out of scope except where they share code.
- **Builds on:** `docs/PLAYWRIGHT_QA_REMEDIATION_PLAN.md` (findings D1–D24), `docs/NEQTRA_NEXT_IMPLEMENTATION_MILESTONES.md` (M1, M2, M1b accepted), `PLAYWRIGHT_BROWSER_QA_REPORT.md`.
- **State:** nothing is committed. No real email was sent, no OAuth connection was started, and the guna integration was not touched.

## 1. Verdict

**Not yet production-ready.** The core customer flows now work at every tested width, and auth and tenant boundaries are covered by tests. Four things still block a launch; each needs a decision or approval rather than more code from me:

| # | Blocker | Why it blocks | Needs |
|---|---|---|---|
| B-1 | Password-reset email has no production transport | Users can't reset a forgotten password in production | Mail provider, sender domain, approval to send (see milestones doc) |
| B-2 | Plan limits not enforced (D6, RC-1) | Customers can exceed paid limits; revenue and abuse issue | **Q-4** decision (recommended: block new creates only) |
| B-3 | Public prices contradict checkout prices (D4) | Customers see one price and are charged another | **Q-2** decision (which prices are correct) |
| B-4 | No AI provider configured → inbound processing returns 502 and drafting fails (D11, F-3) | The product's main promise doesn't work without it; errors look like crashes | Provider key decision (A-14); clearer degraded mode |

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
| `/app/setup` | Agent setup wizard | ✓ | — | D12 (answers lost in editor) |
| `/app/inbox` | Unified inbox | ✓ (was: no h1, 1 unlabeled) | **D1** one pane at a time below 1024 with a labelled Back button; **D18** compact toolbar at 390, folder menu below 1280, filter chips scroll instead of overlapping; folder rail only where three columns fit (composer 136 → 348 px at 1024); `h1`; labelled search, reply and tag fields; 4 dialogs (D3) | D11/F-3 AI drafting without a provider; composer is 272 px at 1440 with the contact panel open (usable, tight) |
| `/app/contacts` | Contacts | ✓ | 2 dialogs (D3); labelled search | — |
| `/app/leads`, `/app/leads/:id` | CRM | ✓ | **D13** inline validation (email, score 0–100, deal ≥ 0) and server field errors mapped to fields; **D14** "No leads match" with a clear button | Retries on 404 (React Query default) |
| `/app/pipeline` | Pipeline board | ✓ | D3/D15 add-stage dialog now a real dialog with a full backdrop | — |
| `/app/team` | Members and invitations | ✓ (was 2 unlabeled) | **D2** shareable invite link (not the raw token), Revoke on pending invites, expired invites hidden; **D24** the sole owner can't demote or remove themselves; controls hidden for roles without `org:members:manage` | — |
| `/app/agents`, `/app/agents/new`, `/:id/edit` | Agents | ✓ | 2 dialogs (D3); labelled search | D11, D12 |
| `/app/knowledge` | Knowledge base | ✓ (was 4 unlabeled) | All fields labelled | — |
| `/app/integrations` | Outbound tools | ✓ | 2 dialogs (D3) | DF-2 (Gmail shown as able to send) |
| `/app/mailboxes` | Mailboxes | ✓ | Add-mailbox dialog (D3); OAuth result toasts (M2) | — |
| `/app/meetings`, `/app/meeting-reminders` | Meetings | ✓ (was 3 unlabeled) | Fields labelled via `Input` | D23 (time zone labels, "live availability" without a calendar) |
| `/app/automations`, `/app/follow-ups` | Workflows | ✓ (was 3 unlabeled) | Labelled JSON config and step body | D22 (builder name truncated) |
| `/app/analytics` | Analytics | ✓ | D19 title | Not checked with data |
| `/app/notifications` | Notifications | ✓ | D19 title | — |
| `/app/billing` | Plan and usage | ✓ | D19 title | B-2, B-3; checkout not exercised (no provider calls) |
| `/app/api-keys` | API keys | ✓ | D9 confirmation dialog (verified: Cancel keeps the key, confirm revokes) | — |
| `/app/settings` | Profile, workspaces, etc. | ✓ (was 3 unlabeled) | Change password (M1); labels | D21 (tabs not in the URL) |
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
| D4 | Billing | Public vs in-app prices | **Blocked (Q-2)** | — | — |
| D5, D7, D8, D9 | Auth | M1 | **Done** (accepted) | M1 | M1 tests + browser |
| D6 / RC-1 | Billing | Plan limits not enforced | **Blocked (Q-4)** | — | — |
| D10 | Routing | Unknown and listed paths go to marketing home | **Done** | `App.tsx` 404s, `security`/`workflows` redirects, `NotFoundPage.tsx` | Sweep |
| D11 | Agents | AI draft fails without feedback | **Open (B-4)** | — | — |
| D12 | Agents | Wizard answers lost in editor | Open | — | — |
| D13 | Leads | Server-only validation, raw field names | **Done** | `LeadsPage.tsx` | Browser |
| D14 | Leads | "No leads yet" for an empty search | **Done** | `LeadsPage.tsx` | Browser |
| D15 | Pipeline | Undimmed strip above overlay | **Done** (via D3) | — | Dialog check |
| D16 | Marketing | Mega-menu items to same page | Open (content decision) | — | — |
| D17 | Workspaces | Master View not kept after reload | Open | — | — |
| D18 | Inbox | Toolbar overlap at 390; folders unreachable | **Done** | `InboxPage.tsx` | Screenshot at 390 |
| D19 | All | Same `<title>` everywhere | **Done** (app); favicon still open | `AppShell.tsx` | Sweep shows per-page titles |
| D20 | Login | Ignores the page you came from | **Done** | `LoginPage.tsx` (`safeNextPath`), `ProtectedRoute` passes `next` | Invite flow uses it |
| D21 | Settings | Tabs not in URL | Open | — | — |
| D22 | Workflows | Builder name truncated | Open | — | — |
| D23 | Meetings | Time zone and availability labels | Open | — | — |
| D24 | Team | Sole owner sees self-remove/demote | **Done** | `TeamPage.tsx` | Typecheck only; not exercised in the browser (server already refuses) |
| A11y | All | Unlabeled fields, unnamed controls, error announcement | **Done** for the swept routes | `Input` always associates its label (generated id), `aria-describedby` and `role="alert"` on errors; `SearchInput` named; remaining fields labelled | Sweep: 0 unlabeled |
| A11y | All | Contrast of `#9CA3AF` and `#EF4444` text, skip link | Open | — | — |
| F-1 | Team API | `tokenHash` returned to clients | **Done** | `invitationPublicSelect` | Test |
| F-2 | Team | Pending list showed expired invitations | **Done** | `expiresAt > now` filter | Code |
| F-3 | Inbox/AI | `POST /ai/process-incoming` returns 502 `AI_PROVIDER_ERROR` when no provider key is set, although the message was stored | Open (B-4) | Not changed: the same lifecycle runs for Gmail sync, so changing it affects guna | Reproduced on the dev API |
| S-10 | OAuth | `invalid_grant` outside sync | **Deferred (DF-1)** | Read-only proposal A-18 | — |
| DF-2 | Integrations | Gmail catalog says it can send | Open | — | — |
| B-1 | Auth | Production reset email | **Blocked** | — | — |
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

## 6. Test report

| Suite | Result |
|---|---|
| API (`apps/api`, vitest, disposable DB, `--no-file-parallelism`), outbox flag off | **348 / 348**, 30 files |
| API, outbox flag on | **348 / 348** |
| New in this pass: `team-invitations.test.ts` | 7 / 7 |
| From M1/M2 (still green): `account-security.test.ts` 23, `gmail-oauth-hardening.test.ts` 21, outbound guard 36 | Pass |
| `packages/integrations` | **158 / 158** |
| `npm run typecheck` (all workspaces) | Pass |
| Web production build (into a scratch folder) | Pass |
| Browser: route sweep (23 paths × 2 widths) | 0 API failures, 0 console errors, 0 overflow, 0 unlabeled fields |
| Browser: inbox at 4 widths | Pass |
| Browser: 5 dialogs (role, name, focus in, trap, Escape, focus return) | Pass |
| Browser: D9 revoke, D13, D14, D2 end to end, forgot/reset pages | Pass |

**Not covered:** an automated axe scan; real providers (Google, Microsoft, Stripe/Razorpay, AI); load and large-data states; Safari and Firefox; screen-reader testing by a person.

## 7. Data created on the dev database during this pass

All under new `@example.test` addresses; no existing record was changed:

- Organization "Readiness Audit Org" with its owner, 3 contacts and conversations (simulated inbound), 1 API key (created then revoked), 1 member who joined by invitation (signed out afterwards), and the invitation rows.
- The dev DB backup taken before the D8 migration is at `../neqtra-ai-db-backups/` (outside the repo).

The audit tenant's generated password is in the session scratchpad, not in the repo.

## 8. Recommended next steps

1. Decide **Q-2** and **Q-4**; then M5 (prices from one source, plan limits with a concurrency test) can be implemented.
2. Decide the AI provider (A-14) and make inbound processing succeed without AI (store, mark "AI unavailable", return 201) — this touches the Gmail sync path, so it needs its own approval because of guna.
3. Choose a mail provider for B-1.
4. Approve A-9/A-10 for Gmail paging and threading, or keep them deferred.
5. Remaining low items: D12, D17, D21, D22, D23, contrast, skip link, favicon.
