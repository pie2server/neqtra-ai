# Playwright QA remediation plan

- **Source:** `docs/reports/PLAYWRIGHT_BROWSER_QA_REPORT.md` (2026-12-17) and the screenshots in `qa/playwright-2026-12-17/`.
- **Status:** plan only. Nothing here is fixed. No source, database or environment files were changed to write it.
- **Counts, checked against the report:** 0 Critical, 2 High (D1, D2), 11 Medium (D3–D13), 11 Low (D14–D24).
  - The medium finding missing from the brief's list is **D13** (lead form: server-only validation and raw field names).
  - D11 is in the brief's list; D13 is the eleventh.

How the root causes below were reached:

- **Confirmed in code:** read in the current source; file and line are given.
- **Likely:** consistent with the code, but not proven by a test.
- **Needs verification:** neither the code nor the QA run settles it.

---

## 1. Shared root causes

| ID | Root cause | Findings it explains |
|---|---|---|
| RC-1 | **Plan limits are display-only.** `usage.routes.ts:53-64` reads `maxWorkspaces`, `maxAgents` and the other limits to draw the usage bars. No create endpoint checks them: grep finds no use outside the usage, billing and admin routes. | D6; probably agents, seats and workflows as well (needs verification) |
| RC-2 | **Hand-built dialogs.** `components/ui/Modal.tsx` and `Drawer.tsx` already handle Escape and have `role="dialog"`. Twelve overlays across six pages are hand-built with `fixed inset-0` instead: Inbox ×4, Agents ×2, Contacts ×2, Integrations ×2, Mailboxes, Pipeline. One more is in `components/sales/SalesPrimitives.tsx`. | D3, D15 and part of the accessibility list |
| RC-3 | **The access JWT is stateless and logout only revokes the refresh token.** `auth.routes.ts:410-421` revokes the refresh row only. `middleware/auth.ts:61-64` already rejects tokens issued before `user.sessionsRevokedAt`, but logout never uses that check. | D5 |
| RC-4 | **Two price catalogues.** Public prices are hard-coded in `pages/public/HomePage.tsx` and `MarketingPages.tsx`. App prices come from the `Plan` table, seeded at $49 / $149 / … in `packages/database/prisma/seed.ts`. | D4 |
| RC-5 | **The catch-all route and missing routes.** `App.tsx:254` has `path="*" → <Navigate to="/">`. Several sidebar or listed paths have no route under `/app`, so they fall through to the marketing home. | D10 and the accept-invite part of D2 |
| RC-6 | **No account self-service in auth.** The only auth routes are register, login, refresh, logout and me. There is no reset, change-password or invite-accept page in the web app. | D2, D7, D8 |
| RC-7 | **Inbox panes are always laid out side by side.** In split mode the list is `w-full lg:w-[340px] shrink-0` (`InboxPage.tsx:965`). Below `lg`, the full-width list leaves no room for the reading pane, even when a conversation is selected. | D1, D18 |
| RC-8 | **The setup wizard and the agent editor store company data in different places.** The wizard writes the organization name and website (`SetupWizardPage.tsx:159`). The agent editor reads `rules.companyName` from the agent (`AgentSetupPage.tsx:392`). | D12 |

## 2. Security items needing immediate attention

1. **D5: logout doesn't end the session.** Confirmed with curl: 200 before logout, logout 200, 200 after. Access and refresh tokens sit in `localStorage`, and the SSE URL puts the JWT in the query string.
2. **D7: weak passwords accepted.** The only rule is a minimum of 8 characters (`auth.routes.ts:25-27`).
3. **D8: no way to recover or change a password.** Any account whose password leaks can't be secured by its owner.
4. **D2: the invite token is shown raw** in the UI (`TeamPage.tsx:157`) and returned once in the API response (`team.routes.ts:290-296`). The QA agent also saw `tokenHash` in the response; the hash alone can't be used to accept, but it shouldn't be returned. There is also no revoke button in the UI, although `DELETE /team/invitations/:id` exists (`team.routes.ts:304`).
5. **Gmail OAuth:** see `docs/GMAIL_OAUTH_SECURITY_REVIEW.md`. The main item is that the OAuth state isn't bound to the browser or user that started it.

## 3. Findings

Each finding has a "Fields" table covering evidence, reproduction steps, root cause, frontend, backend, database, recommended fix, tests (Vitest and Playwright), security, risks and acceptance criteria. Screenshot names refer to `qa/playwright-2026-12-17/`.

### High

#### D1: inbox can't open a conversation on tablet or phone

| Field | Detail |
|---|---|
| Evidence | `resp-390-inbox-thread-click-2.png` (re-verified: the list is unchanged after a tap), `resp-768-inbox-thread-click.png`, `resp-1024-inbox.png` |
| Reproduce | Set the viewport to 390×844 or 768×1024, open `/app/inbox`, tap a row. The thread doesn't open. |
| Root cause | RC-7, confirmed. Clicking sets `selectedId`, but in split mode below 1024px the list stays visible at full width with `shrink-0`, so the reading pane gets zero width. At 1024px the folder column (212px), the list (340px) and the app sidebar leave about 216px for the thread. |
| Frontend | `pages/app/InboxPage.tsx` (thread list at about line 961; reading pane at about line 1028; contact panel `hidden xl:flex` at about line 1323) |
| Backend / DB | None |
| Fix | Below `lg`, show one pane at a time: when a conversation is selected, hide the list and show the thread with a back button. The focus-mode code already has this back button (line 1034). Above `lg`, keep split. At 1024–1279px, collapse the folder column into a menu. |
| Tests | Playwright at 390, 768, 1024 and 1440: open a conversation, see the composer, go back, see the list. Check `scrollWidth <= innerWidth` at each size. |
| Security | None |
| Risks | The composer state when going back must not lose a draft. |
| Done when | At every tested width a conversation opens, Reply and Takeover are visible, back returns to the same list position, and there is no horizontal overflow. |

#### D2: team invitations can't be accepted

| Field | Detail |
|---|---|
| Evidence | `team-invite-created.png`, `member-after-register.png`. Reproduced once. |
| Reproduce | Invite an address as Sales Rep, sign out, register that address. A new organization is created and the invitation stays pending. |
| Root cause | Confirmed. The backend accept endpoint exists (`POST /team/invitations/accept`, `team.routes.ts:46-160`) and checks email match, expiry, that the inviter is still allowed, and the owner lock. No web route calls it (RC-5, RC-6). Registration always creates a new org (`auth.routes.ts:~160-230`). The UI shows only the raw token. |
| Frontend | New route `/invite/accept?token=…`. `TeamPage.tsx`: show a copyable link instead of the raw token, and add a revoke button. `RegisterPage.tsx` and `LoginPage.tsx`: carry the invite token through sign-up and sign-in. |
| Backend | `auth.routes.ts` register: when a valid invite token for that email is supplied, create the user, accept the invite in the same transaction, and don't create an org. `team.routes.ts:290`: return the link, never `tokenHash`. |
| DB | No schema change expected; `TeamInvitation` has what's needed. |
| Fix | Two paths. (a) Existing user: sign in, then `/invite/accept` calls the endpoint. (b) New user: register with the token and join the inviting org only. Email delivery of the link is Phase B work, not part of this fix. |
| Tests | Integration: register with an invite joins the org with the invited role and creates no org; wrong email gets 403; expired, revoked or reused token is refused; inviter demoted gets refused (already covered). Playwright: full invite, accept and sidebar showing the inviting org's workspace. |
| Security | The token is single-use and email-bound (already). It must not appear in logs or analytics; the link should use a fragment or POST so the token isn't logged by proxies. |
| Risks | Changes the register transaction; existing sign-up tests must keep passing. |
| Done when | An invitee ends up only in the inviting org with the invited role, the invite is marked accepted, a pending invite can be revoked, and no response contains `tokenHash`. |

### Medium

#### D3: Escape doesn't close most custom dialogs; no dialog semantics

| Field | Detail |
|---|---|
| Evidence | `inbox-modal-stuck.png`, `inbox-new-thread.png`, `mailboxes-connect.png`, `integrations-add-tool.png` |
| Reproduce | Open Inbox Shortcuts, New Conversation, Lead Imports, Create View, Add mailbox or Add tool, and press Escape. |
| Root cause | RC-2, confirmed. The house `Modal` handles Escape and has `role="dialog"`; these screens use their own overlays. |
| Frontend | `InboxPage.tsx` (4 overlays), `MailboxesPage.tsx`, `IntegrationsHubPage.tsx`, `AgentsPage.tsx`, `ContactsPage.tsx`, `PipelinePage.tsx`. Possibly extend `Modal.tsx` with focus-in and focus-return if it lacks them (needs verification). |
| Backend / DB | None |
| Fix | Replace each hand-built overlay with the shared `Modal`. Add initial focus, a focus trap, focus return and a labelled close button to `Modal` once. |
| Tests | Playwright, for each dialog: open it, check focus is inside, Escape closes it, focus returns to the opener. axe check on the open dialog. |
| Security | None |
| Risks | Visual differences between custom overlays and `Modal`. |
| Done when | Every dialog closes on Escape, has `role="dialog"`, `aria-modal` and an accessible name, and returns focus. |

#### D4: public pricing and credits contradict the app

| Field | Detail |
|---|---|
| Evidence | `public-pricing-desktop.png`, `app-billing-full.png` (re-verified) |
| Root cause | RC-4, confirmed. |
| Frontend | `HomePage.tsx`, `MarketingPages.tsx` (pricing), `BillingPage.tsx` |
| Backend | `billing.routes.ts:448` (plan list). Possibly a public, unauthenticated read-only plans endpoint. |
| DB | The `Plan` rows. Changing prices is a data change. |
| Fix | One source of truth: the `Plan` table, read by both pages. **Which prices are correct is a business decision for you**; this plan doesn't choose prices. |
| Tests | Unit: the public pricing renders from the API response. Playwright: public and billing pages show the same names, prices and credits. |
| Security | The public endpoint must expose only display fields. |
| Risks | Stripe and Razorpay price IDs must match the chosen prices before checkout is enabled. |
| Done when | Both pages render from the same data, and the credits in the header match the plan. |

#### D5: access token works after logout

| Field | Detail |
|---|---|
| Evidence | Re-verified with curl on 2026-12-17: `/auth/me` returned 200 before logout, logout returned 200, `/auth/me` returned 200 after. |
| Root cause | RC-3, confirmed. |
| Backend | `auth.routes.ts:410` (logout), `middleware/auth.ts:39-64`, `lib/jwt.ts`. |
| DB | Smallest option: none. Logout stamps the access token's `jti` into the existing Redis (`lib/redis.ts`) with a TTL equal to the token's remaining life, and `requireAuth` checks it. Alternative: a `sessionId` claim tied to the refresh family, with the family checked as revoked; this costs one DB read per request. |
| Frontend | `store/` auth store: call logout with the refresh token (it does) and clear storage (it does). |
| Fix | Redis denylist by `jti` (the access token needs a `jti`). If Redis is down, `requireAuth` must refuse authenticated requests rather than skip the check. That is a decision to confirm. |
| Tests | Integration: after logout, `/auth/me` returns 401 for both tokens, and refresh fails. Logout of device A doesn't log out device B. SSE stream with a logged-out token is refused. |
| Security | Separately, consider moving the refresh token to an `httpOnly` cookie and the SSE token to a short-lived stream ticket. That is a larger change and is listed, not planned here. |
| Risks | Redis becomes part of the auth path. |
| Done when | A logged-out access token gets 401 on every API and SSE endpoint within one request. |

#### D6: workspace quota not enforced

| Field | Detail |
|---|---|
| Evidence | `settings-create-workspace.png`. Billing went from 1/1 to 2/1. |
| Root cause | RC-1, confirmed: there is no limit check in `workspaces.routes.ts`. |
| Backend | `workspaces.routes.ts` (create). The same check is needed for agents (`ai.routes.ts` / `agent-lifecycle.service.ts`), seats (`team.routes.ts` invite and accept) and active workflows (`workflows.routes.ts` publish). Each needs verification. |
| Fix | One small `assertPlanLimit(tx, orgId, kind)` that reuses the counting in `usage.routes.ts`, called inside the create transaction. It returns 402 or 409 `PLAN_LIMIT_REACHED`, and the UI shows an upgrade prompt. |
| Tests | Integration for each kind: at the limit, create is refused; below the limit, allowed; two concurrent creates at limit−1 leave exactly one created (row lock or serializable). |
| Security | Entitlement bypass, a revenue issue. |
| Risks | **Existing orgs already over their limit** (the QA org is at 2/1). Decide whether they are grandfathered: block new creates only, never delete. |
| Done when | No create path can exceed a plan limit, and the UI explains the refusal. |

#### D7: weak passwords accepted

| Field | Detail |
|---|---|
| Evidence | `auth-register-weak-pw-8.png`. The password `password` was accepted. |
| Root cause | Confirmed: `auth.routes.ts:25-27` only checks a minimum of 8 characters. |
| Fix | Keep the minimum, add a denylist of common passwords (a bundled small list, no new service), and reject passwords containing the email's local part. No composition rules. The same check runs on change-password and reset. |
| Tests | Unit for the validator. Integration: register is refused for `password`, `12345678` and the email name. Playwright: the inline error is announced. |
| Done when | Common passwords are refused on register, change and reset, and the error is shown inline. |

#### D8: no password reset or change

| Field | Detail |
|---|---|
| Evidence | Report §4 D8. `/forgot-password` redirects to `/`; Settings → Profile is read-only. |
| Root cause | RC-6, confirmed. |
| Backend | New routes: `POST /auth/password/forgot` (always 200, rate-limited), `POST /auth/password/reset` (single-use hashed token, about 30 min expiry), `POST /auth/password/change` (requires the current password). Reset and change set `sessionsRevokedAt = now()`, which the middleware already honours, to end other sessions. |
| DB | **A schema change:** a `PasswordResetToken` table (hash, userId, expiresAt, usedAt), or reuse an existing token table if one fits (needs verification). This needs approval before any migration. |
| Email | Reset needs an outbound email. That falls under Phase B rules: no sends until you approve. Until then the flow can be built and tested against a dev mail catcher only. |
| Frontend | `/forgot-password`, `/reset-password`, and a change-password form in Settings → Profile. Route `/app/security` to it (part of D10). |
| Tests | Integration: token single-use, expiry, wrong token, no email enumeration, other sessions ended. Playwright: change password, then old password fails and new works. |
| Done when | A user can change and reset their password, the reset token can't be reused, and responses don't reveal whether an email exists. |

#### D9: API key revoked without confirmation

| Field | Detail |
|---|---|
| Root cause | Confirmed: `ApiKeysPage.tsx:106` calls `revokeMutation.mutate` directly. |
| Fix | A confirmation using the shared `Modal`, naming the key. |
| Tests | Playwright: cancel leaves the key active; confirm revokes it. |
| Done when | Revoking needs an explicit confirmation. |

#### D10: listed and unknown routes go to the marketing home

| Field | Detail |
|---|---|
| Evidence | `app-unknown-route-redirects-to-marketing.png` |
| Root cause | RC-5, confirmed: `App.tsx:254`. Each path needs checking: `/app/overview`, `/app/inbox-monitor`, `/app/workflows`, `/app/workspaces`, `/app/security` and `/app/support` are declared in route lists but end at `/`. Possibly they are nested under the admin layout only (needs verification). |
| Fix | Add an in-app not-found page for `/app/*` and a public 404. Map each listed path to its real page or remove its links. |
| Tests | Playwright: every sidebar and link target lands on a page with an `h1`; an unknown `/app/x` shows the in-app 404. |
| Done when | No in-app link lands on the marketing home. |

#### D11: "Draft AI Reply" fails without clear feedback

| Field | Detail |
|---|---|
| Evidence | `POST /ai/replies/generate` returned 502 `AI_PROVIDER_ERROR` ("API key is not configured"). |
| Root cause | Partly confirmed. `InboxPage.tsx:~486` does show an error toast. The QA agent checked about 12s later and may have missed it, so "silent" **needs verification**. The real gap is that the button is offered with no provider configured. |
| Backend | The AI routes could expose a cheap "is drafting available" status, or the inbox data could include it. |
| Fix | Disable the button with an explanation when no provider is configured. On failure, show a persistent inline error in the composer, not only a toast. Production must keep failing loudly and never fall back to a fake provider. |
| Tests | Integration: no provider gives a typed error code. Playwright: with the provider unset, the button is disabled with the reason shown; a forced 502 shows the inline error. |
| Done when | A user always sees why a draft wasn't produced. |

#### D12: setup wizard answers lost in the agent editor

| Field | Detail |
|---|---|
| Root cause | RC-8, likely. The wizard writes to the organization; the editor reads agent `rules`. The overwrite of the description with "Schedule me…" needs tracing in `AgentSetupPage.tsx:~523-531`. |
| Fix | The editor falls back to the org profile when agent fields are empty, and the wizard writes the agent fields too. Saving with no edits must not change stored data. |
| Tests | Integration or component test: run the wizard, open the editor, see the company fields filled. Save unchanged and see identical data. |
| Done when | Wizard answers appear in the editor, and an unchanged save is a no-op. |

#### D13: lead form validation is server-only, with raw field names

| Field | Detail |
|---|---|
| Evidence | `lead-create-invalid.png`. The toast read "Request validation failed: email, score, dealValueCents". |
| Fix | Client-side validation that mirrors the server's zod schema (email format, score 0–100, deal value ≥ 0). Map server field errors to inline messages. Link labels with `htmlFor`. |
| Tests | Playwright: invalid input shows inline errors with no request sent; a server error is mapped to the right field. |
| Done when | Each invalid field shows a readable inline error. |

### Low

| ID | Finding | Root cause, file | Fix | Verify |
|---|---|---|---|---|
| D14 | "No leads yet" shown for an empty search | `LeadsPage.tsx` empty-state branch ignores the active query | Separate "no matches" state with a clear-search button | Playwright |
| D15 | Overlay leaves an undimmed strip at the top | RC-2 (`PipelinePage.tsx` custom overlay) | Use `Modal` | Screenshot |
| D16 | Mega-menu items point to the same page | Links in `layouts/PublicLayout.tsx` | Remove items without their own page, or build the pages (content decision) | Link check |
| D17 | Master View not kept after reload | Workspace store persistence; Master View probably isn't serialised (needs verification) | Persist the "all" selection | Playwright reload |
| D18 | Inbox toolbar overlaps at 390px; folders unreachable | RC-7 | Wrap the toolbar; folders in a menu below `md` | Screenshot at 390 |
| D19 | Same `<title>` everywhere; favicon 404 | No per-route title; no `public/favicon.ico` | Set titles per route; add the favicon | Console, tab title |
| D20 | Login ignores the page you came from; `/login` shows the form when signed in | `LoginPage.tsx` | Honour `?next=` (same-origin paths only, to avoid an open redirect); redirect signed-in users | Playwright |
| D21 | Tabs don't change the URL | Tab state is local | Sync tabs to `?tab=` | Playwright deep link |
| D22 | Workflow builder name truncated; node clipped | Builder layout | Wider name field; fit the view on load | Screenshot |
| D23 | Meetings: "Date (UTC)" beside a local time zone; "live availability" with no calendar; Schedule disabled with no hint | `MeetingsPage.tsx` | Show the time zone used; label slots as not calendar-backed until a calendar is connected; explain why Schedule is disabled | Playwright |
| D24 | Sole owner sees enabled Remove and role controls for themselves | **Server already refuses** removing or demoting the last owner (`lib/org-ownership.ts:43-44`). The lockout isn't possible on the server; this is UI only. | Disable those controls for the sole owner, with a reason | Integration test for the existing guard; Playwright for the disabled state |

### Accessibility list (from report §6)

This list overlaps with D3:

- **Name icon buttons.** Inbox send, archive, tag "+" and Shortcuts close; lead-detail back link and selects; one agent-edit button.
- **Link labels to inputs.** Demo and Contact forms, setup step 2, Team invite, Knowledge, Meetings, inbox search, lead dialog.
- **Announce the login error.** Use `role="alert"`.
- **Expose toggle state.** `aria-pressed` on option cards and chips; `aria-expanded` on the nav groups.
- **Fix headings.** Add an `h1` on the inbox; remove the dashboard heading skip.
- **Raise contrast.** `#9CA3AF` text should be at least `#6B7280` on white. Separators and tab labels need at least 4.5:1, or 3:1 for non-text.
- **Add a skip link.**

Verify with an axe scan on each key page in Playwright (no serious or critical violations) plus a keyboard-only pass.

## 4. Needs further verification

- D2: reproduce a second time after the fix, with a new invite.
- D6 for agents, seats and workflows (RC-1).
- D10: why each listed path falls through.
- D11: whether the error toast appeared.
- D12: the exact overwrite path.
- D17: the persistence key.
- D24: covered by a server test, and the UI is wrong.
- The 3× retried lead 404 (report §7): it is React Query's retry default; decide whether 404s should not retry.

## 5. Missing test coverage and required regression tests

| Area | Today | Needed |
|---|---|---|
| Logout revocation | No test for the access token after logout | Integration test (D5) |
| Password rules, reset, change | None | Unit and integration (D7, D8) |
| Invite end to end | API accept tests exist; no web flow | Integration register-with-invite; Playwright E2E (D2) |
| Plan limits | None on create paths | Integration per resource, including a concurrency case (D6) |
| Responsive inbox | None | Playwright at 4 widths (D1, D18) |
| Dialog accessibility | None | Playwright and axe per dialog (D3) |
| Route map | `admin-navigation.test.ts` covers admin only | Playwright link-target sweep (D10) |
| Pricing consistency | None | Playwright compare (D4) |

**Regression gate before calling any finding fixed:**

1. The existing API and web suites pass: `pnpm test` (or the repo's runner).
2. Typecheck and lint pass.
3. A new Playwright suite runs against a local stack seeded with `@example.test` data, at 1440, 1024, 768 and 390.
4. The original QA steps for that finding are rerun, and the screenshot is re-captured.

## 6. Implementation order (after approval)

| Priority | Theme | Findings | Schema change? |
|---|---|---|---|
| 1 | Auth and security | D5, D7, D8, D9, OAuth fixes from the security review, tenant isolation tests | Yes for D8 (reset tokens): needs approval |
| 2 | Core function | D2, D1, D18; Gmail retrieval and threading (see Gmail docs) | No (expected) |
| 3 | Business logic | D4 (needs your price decision), D6 and RC-1 | Possibly plan data only |
| 4 | Agent experience | D11, D12 | No |
| 5 | UI and accessibility | D3, D10, D13–D17, D19–D24, the accessibility list | No |

## 7. Architecture gaps (recorded, not part of this task)

- **AI actions:** decide in code, not prompts. Outbound sends already go through `modules/messaging/outbox.service.ts` with a policy in `modules/ai/reply-policy.ts`. Keep the rule that the model proposes and application code authorises (tenant, tool, approval, spend). Every new agent action must go through the same gate.
- **Usage metering:** exists (`lib/credit-ledger.ts`), but plan limits aren't enforced (RC-1). Execution budgets per agent run aren't visible in the inspected code (needs review).
- **Auth tokens in `localStorage`, and the JWT in the SSE query string:** a larger hardening change to plan separately.
- **Integrations:** a single `ENCRYPTION_KEY` with no key ID, so there is no rotation path.
