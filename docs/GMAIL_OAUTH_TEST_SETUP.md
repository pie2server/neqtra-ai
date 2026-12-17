# Gmail OAuth test setup

- **Status (2026-12-17, revision 3):** the designated test Gmail account is **not connected and not authorized for connection**. No authorization was started for it.
- **Already connected:** a *different* Gmail account was connected on 2026-12-15 in the "guna" org and is still syncing (see §2). **Decision Q-1: keep it untouched.** Its risks are in `docs/NEQTRA_EXISTING_GMAIL_CONNECTION_RISK_REVIEW.md`.
- **Re-checked in revision 3:** the configuration facts in §1 were checked again against the current code and `.env`, and are unchanged.
- **Nothing was changed:** no code, `.env`, database or Google Cloud setting. The database was only read, with `SELECT` queries; no token or secret values were printed.

## 1. Existing client configuration

The secrets were checked for format and compared between files by hash; their values weren't printed.

| Check | Result | Evidence |
|---|---|---|
| `GOOGLE_CLIENT_ID` present | Yes | `apps/api/.env` and the root `.env` |
| Client ID format | Valid shape: 72 characters, ends in `.apps.googleusercontent.com`, not a placeholder | Format check |
| `GOOGLE_CLIENT_SECRET` present | Yes, with the `GOCSPX-` prefix | Format check |
| Same values in both env files | Yes: client ID, secret and redirect URI hash the same | Hash comparison |
| Which file the running API uses | `apps/api/.env`. The API process (port 4000) runs with working directory `apps/api`, and `config/env.ts` loads `dotenv/config` from there. | `lsof` on the process |
| Running API started after the last `.env` edit | Yes: `.env` last modified 2026-12-12 00:40; API started 2026-12-15 22:08 | `stat`, `ps` |
| `GOOGLE_REDIRECT_URI` | `http://localhost:4000/api/v1/integrations/gmail/callback`, matching the expected URI | `.env` |
| Callback matches the real route | **Yes.** The router is mounted at `/api/v1/integrations` (`apps/api/src/app.ts:132`), and the route is `GET /:provider/callback` (`integrations.routes.ts:95`). The provider is upper-cased to `GMAIL`. | Code |
| Redirect URI the running API actually sends | The same URI. All 3 `OAuthState` rows (2026-12-15 ×2 and 2026-12-17 ×1) store exactly this URI. | DB read |
| Gmail provider uses the same client | Yes. The connect route, the callback and `lib/oauth-refresh.ts` all read `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. There is no second Google client in the code. | Code |
| `APP_URL` | **Wrong:** `http://localhost:5174`. The web app runs on **5173** (`apps/web/vite.config.ts:32`, and the listening port). | `.env` |
| Effect of the wrong `APP_URL` today | Low. It's used only for the Stripe success and cancel URLs (`billing.routes.ts:549-550`), not by the Gmail flow. It will matter once the callback redirects into the app (fix S-7). | Code |
| `CORS_ORIGINS` | Includes 5173 and 5174 plus two `neqtra.com` origins. The dev API accepts browser calls from the production domains; review before any shared deployment. | `.env` |
| `GOOGLE_CALENDAR_REDIRECT_URI` | Not set. Calendar would fall back to `${API_URL}/api/v1/integrations/google_calendar/callback`, which must also be registered before calendar tests. | `.env`, code |

## 2. Evidence from the database (read-only)

| Fact | Value |
|---|---|
| Completed Google authorizations | **1**, on 2026-12-15 (one consumed `OAuthState`). There is one unconsumed expired state from 2026-12-15, and one from 2026-12-17: that is the QA agent's click, abandoned on Google's page as planned. |
| Gmail integrations | **1, status `CONNECTED`**, created 2026-12-15 10:16 in the organization named **"guna"** |
| Connected Gmail account | **Not your test account.** It is another address, shown to you in chat and not written here. |
| Scopes granted to it | `gmail.readonly`, `gmail.send`, `userinfo.email`, `openid` |
| Token storage | Access token in the AES-GCM `iv:tag:ciphertext` format; refresh token present (encrypted) |
| Token refresh | Working. The access token's expiry was moved forward today (2026-12-17 13:15). |
| Sync activity | 671 completed, 225 failed, 7 stuck in `RUNNING` since 2026-12-15. Last success 2026-12-17 12:30. 46 email threads in that workspace. |
| Failure causes | `getaddrinfo ENOTFOUND oauth2.googleapis.com` (186), `The operation was aborted` (31), `ENOTFOUND gmail.googleapis.com` (8). These are network and DNS outages on this machine, not Google refusals. |

What this proves, and what it doesn't:

| Question | Answer |
|---|---|
| Redirect URI registered on the client | **Very likely yes.** A full authorization with this client and this redirect URI succeeded on 2026-12-15, and the env files haven't changed since 2026-12-12. Still confirm in the Console (step 5 below), because the client could have been edited since. |
| Gmail API enabled | **Very likely yes, as of 2026-12-17 12:30.** Hundreds of successful syncs read `gmail.googleapis.com`, which fails if the API is disabled. Confirm in the Console (step 2). |
| Your test account is a test user | **Unverified.** Nothing local can show this. The other account was allowed, which means either it is a listed test user or the app isn't in Testing mode. |
| Publishing status, user type | **Unverified.** Only the Console shows them. |

**The running API is syncing a real personal mailbox into a dev tenant** about once a minute, with send permission granted. You decided to keep it (Q-1); it stays untouched. Its exposure and the controls recommended for it are in `docs/NEQTRA_EXISTING_GMAIL_CONNECTION_RISK_REVIEW.md`.

**What the Google Cloud project is:** the project that owns the client ID in `apps/api/.env`. Locally I can only see the client ID, not the project name. The number before the first `-` in the client ID is the project number; match it in the Console's project picker.

## 3. Google Cloud Console checklist

Do this yourself; I won't change anything there. Names follow the current console. If yours differs, use the left menu of "Google Auth Platform".

1. **Find the project.**
   - Go to console.cloud.google.com → top project picker → **APIs & Services → Credentials**.
   - Under **OAuth 2.0 Client IDs**, find the client whose ID matches the one in `apps/api/.env`.
   - Compare the first and last few characters only, and don't paste it anywhere public. The number before the first `-` is the project number.
   - Open that client's project.
2. **Gmail API.**
   - Go to **APIs & Services → Enabled APIs & services**.
   - Check that **Gmail API** is in the list. If it isn't, tell me; don't enable anything you're unsure of.
3. **Branding** (Google Auth Platform → **Branding**).
   - Note the app name and support email.
4. **Audience** (Google Auth Platform → **Audience**).
   - **User type** should be **External**.
   - **Publishing status** should be **Testing**. If it says *In production*, tell me before going further: Gmail read scopes in production need Google verification.
   - **Test users:** check that your test Gmail account is listed. Testing mode allows up to 100.
5. **Redirect URIs.**
   - Go to Google Auth Platform → **Clients** (or APIs & Services → Credentials), open the client.
   - Under **Authorized redirect URIs**, check that this exact entry exists, with no trailing slash and `http`, not `https`: `http://localhost:4000/api/v1/integrations/gmail/callback`
   - For later calendar tests, note whether `http://localhost:4000/api/v1/integrations/google_calendar/callback` is there.
6. **Data access** (Google Auth Platform → **Data access**).
   - Note which scopes are listed. For Phase A, the expected ones are `openid`, `.../auth/userinfo.email` and `.../auth/gmail.readonly`.
   - `.../auth/gmail.send` is probably listed too, because the current code requests it.
   - Don't change anything yet; report what you see.

**Reply with these answers only.** No secrets, codes or passwords:

- **Step 1:** client found, yes or no.
- **Step 2:** Gmail API enabled, yes or no.
- **Step 4:** External or Internal; Testing or In production; your test account listed, yes or no.
- **Step 5:** exact Gmail callback URI listed, yes or no.
- **Step 6:** the scopes listed.

## 4. Scope review

| | Scopes |
|---|---|
| Requested by the code today | `gmail.readonly`, `gmail.send`, `userinfo.email` (`packages/integrations/src/core/catalog.ts:11-14`; the fallback `GMAIL_SCOPES` in `packages/integrations/src/providers/gmail.ts:5-9` is the same) |
| Granted to the existing connection | Those three plus `openid`, which Google adds automatically for userinfo scopes |
| Phase A target | `openid`, `userinfo.email`, `gmail.readonly` |

**The minimum change** (not made; needs approval):

1. In `catalog.ts:13`, remove `'https://www.googleapis.com/auth/gmail.send'` and add `'openid'`.
2. In `gmail.ts:7`, make the same change to `GMAIL_SCOPES`, so the fallback agrees.
3. Check that nothing assumes send permission at connect time. The send path in the outbox would then fail with a permission error for Gmail. That is the desired Phase A behaviour, but the UI must show it clearly, not as a crash.
4. Phase B later adds send back through incremental consent (`include_granted_scopes=true`), only when approved.

The existing connection keeps `gmail.send` until it is disconnected and revoked. Changing the code doesn't shrink scopes that were already granted.

## 5. Manual authorization, when approved

1. **Before starting:**
   - The pre-Phase-A fixes in `docs/NEQTRA_NEXT_IMPLEMENTATION_MILESTONES.md` (M2) are approved, done and tested.
   - The Console checklist answers are back.
   - The weak QA account password has been rotated.
2. **Tenant:** a dedicated `@example.test` test tenant (for example the existing "QA Org"), not "guna".
3. **Start:** I open Mailboxes → Connect Gmail in a browser you can see. The app opens Google's page.
4. **Your part:**
   - You choose your test account and sign in yourself.
   - In Testing mode you'll see an "unverified app" screen; continue only if the app name matches step 3 of the checklist.
   - Check that the consent screen lists read-only Gmail access and your email address. Approve only if **send is not listed**.
5. **My part:** I don't type into any Google page, and I don't see or handle your password or any codes.
6. **Verification:** test cases A-1 to A-4 in `docs/NEQTRA_E2E_TEST_PLAN.md`, then the rest of Phase A.
7. **Token lifetime:** in Testing mode Google expires the refresh token after 7 days, so expect to reconnect weekly.

## 6. Test-account preparation requirements

All of these must be true before you're asked to approve connecting the designated test account. None is done yet.

| # | Requirement | How it's checked |
|---|---|---|
| P-1 | **A dedicated test tenant.** Use a new `@example.test` org (recommended) or the existing "QA Org", with its weak owner password rotated first. | Read-only query: the org has only `@example.test` members, no integrations, and isn't "guna" |
| P-2 | **Not a real customer's org.** It was created for testing, has no paid subscription and no real contacts. | Same query: 0 paid invoices; contacts all `@example.test` or none |
| P-3 | **Read-only scopes ready.** The authorization URL requests exactly `openid`, `userinfo.email` and `gmail.readonly` (M2, S-3). | Unit test on the generated URL, plus manual review of the consent screen |
| P-4 | **Token isolation.** The new integration's token rows belong to the test org. Nothing in the code picks "any connected Gmail" across workspaces. The guna integration is unaffected. | Integration tests from M2; after connecting, a read-only query shows guna's token row unchanged (same `updatedAt` pattern, same scope) |
| P-5 | **The UI shows the correct connected account.** Mailboxes shows the test account's address and the test org's workspace, and never the guna account. | Playwright check after connecting (case A-3) |
| P-6 | **M2 security fixes are in and tested:** S-1, S-2, S-4, S-5, S-7, S-8 and S-11. | Their tests pass |
| P-7 | **Your explicit approval** to start authorization (approval A-6). | In chat |
