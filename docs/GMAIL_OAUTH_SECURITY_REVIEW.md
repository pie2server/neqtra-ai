# Gmail OAuth security review

- **Revision 3:** 2026-12-17.
- **Method:** code reading, plus read-only database queries (`SELECT` only; no token values printed). No OAuth flow was started and no Google request was made.

## 0. Re-verification of known gaps (revision 3)

Each gap was checked again against the current working tree; none has changed.

| Gap | Still present? | Evidence |
|---|---|---|
| `gmail.send` requested at connect | Yes | `packages/integrations/src/core/catalog.ts:13`, `packages/integrations/src/providers/gmail.ts:7` |
| Callback not bound to the initiating browser session | Yes | `integrations.routes.ts:95-118`: no cookie or session check |
| State consumption not atomic | Yes | `integrations.routes.ts:104` `findUnique`, then `:114` `update` |
| No Google-side revocation | Yes | No reference to `oauth2.googleapis.com/revoke` anywhere in `apps/` or `packages/` |
| Sync reads only the newest 10 INBOX messages | Yes | `sync.service.ts:77` `fetchGmailMessages(creds.accessToken, 10)` |
| Callback returns JSON | Yes | `integrations.routes.ts:213` |
| `APP_URL` on 5174, frontend on 5173 | Yes | `apps/api/.env`, `apps/web/vite.config.ts:32` |

## 1. What is sound

| Control | Evidence |
|---|---|
| PKCE S256 | `packages/integrations/src/providers/gmail.ts:11-30`; verifier stored server-side (`OAuthState.codeVerifier`) |
| Random, expiring state, matched to the provider | 24 random bytes; 10-minute expiry; `integrations.routes.ts:623-635` (create) and `:104-112` (check) |
| Redirect URI fixed by the server | From env or `API_URL`, stored with the state, reused for the exchange (`integrations.routes.ts:600-608, :122`). Never read from the request. |
| Tokens encrypted at rest | AES-256-GCM with a random 12-byte IV and an auth tag (`packages/shared/src/index.ts:~80-86`). The DB shows the `iv:tag:ciphertext` format for the live connection. |
| No tokens in API responses | `stripIntegrationSecrets` on list and get (`integrations.routes.ts:~540, ~570`) |
| Tenant ownership | Integration and token rows carry the org and workspace from the state. Reads, sync, test and delete are filtered by org (and workspace where set). Sync looks up contacts and conversations by `integration.workspaceId` (`sync.service.ts:~95-115`). |
| One token set per integration | No global or shared Gmail token in any path read |
| Connect needs a permission | `requirePermission('integrations:manage')` (`integrations.routes.ts:589`) |
| Refresh works | The live connection's expiry moved forward today; `REQUIRES_REAUTH` is set when sync fails with an auth error (`sync.service.ts:282-287`) |
| Secrets not in Git | `.env` and `apps/api/.env` are ignored (`.gitignore:6`) and not tracked |

## 2. Findings

Each finding lists the current state, evidence, risk, fix and tests.

### S-1: callback not bound to the browser that started the flow (Medium)

| Field | Detail |
|---|---|
| **Current** | `GET /:provider/callback` needs no login and accepts any valid unexpired `state`. `OAuthState.userId` is stored at connect time but never compared at the callback. |
| **Evidence** | `apps/api/src/modules/integrations/integrations.routes.ts:95-118`; `packages/database/prisma/schema.prisma:1043-1057` |
| **Risk** | Account-linking CSRF. A member of org A starts a connect and sends the Google consent link to someone else. If that person approves, their mailbox is synced into org A. Google's consent screen shows the app name, which reduces the risk but doesn't remove it. |
| **Fix** | At connect, set an `httpOnly; SameSite=Lax; Path=/api/v1/integrations` cookie holding `sha256(state)`. At the callback, require the cookie to match, then clear it. (The alternative, finishing the exchange from the web app with an authenticated POST, is larger.) |
| **Tests** | Callback with a valid state but no cookie, or the wrong cookie, gives 400 and no integration. Matching cookie gives success. Cookie cleared after use. |

### S-2: state consumption not atomic (Low)

| Field | Detail |
|---|---|
| **Current** | `findUnique`, then a check in code, then `update({ consumedAt })`. Two parallel callbacks with the same state can both pass. |
| **Evidence** | `integrations.routes.ts:104-118` |
| **Risk** | Low. Google's authorization code is single-use, so a second exchange fails. But the design allows a double integration attempt. |
| **Fix** | Use `updateMany({ where: { stateToken, provider, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })` and continue only when `count === 1`. |
| **Tests** | Two concurrent callbacks with one state: exactly one passes the state check. A reused state gives `INVALID_OAUTH_STATE`. |

### S-3: broader scopes than Phase A (Low now; it matters for testing discipline)

| Field | Detail |
|---|---|
| **Current** | `gmail.send` is requested at connect. The live "guna" connection holds `gmail.send`. |
| **Evidence** | `packages/integrations/src/core/catalog.ts:11-14`; `packages/integrations/src/providers/gmail.ts:5-9`; DB `OAuthToken.scope` |
| **Risk** | Any bug or misuse in the send path can send mail as the connected user. |
| **Fix** | Read-only scopes until Phase B (exact change in `GMAIL_OAUTH_TEST_SETUP.md` §4). Then incremental consent for send. |
| **Tests** | The authorization URL contains exactly `openid`, `userinfo.email` and `gmail.readonly`. A send attempt on a read-only connection gives a typed error and no request to Google's send endpoint (mocked). |

### S-4: callback ends on raw JSON; Google errors passed through (Low)

| Field | Detail |
|---|---|
| **Current** | Success returns `res.json(...)` on `localhost:4000`. Failures go to the global error handler as JSON. A token-exchange failure message includes the first 200 characters of Google's response body. |
| **Evidence** | `integrations.routes.ts:213-216`; `gmail.ts:52-54`; `apps/api/src/middleware/error-handler.ts` |
| **Risk** | No path back into the app. Google error text may reach logs or the response. Google error bodies don't contain tokens, so this isn't a leak today. |
| **Fix** | Redirect to `${APP_URL}/app/mailboxes?gmail=connected`, or `?gmail=error&code=<fixed code>` with a fixed list of codes. Log Google's `error` field only, never the body. Fix `APP_URL` to 5173 first (S-11). |
| **Tests** | Success gives a 302 to the app URL. Each failure gives a 302 with a known code and no Google text. The log line for a failed exchange holds only the error code. |

### S-5: disconnect doesn't revoke at Google (Medium)

| Field | Detail |
|---|---|
| **Current** | `DELETE /integrations/:id` hard-deletes the row; tokens and logs cascade away. Nothing is sent to Google. |
| **Evidence** | `integrations.routes.ts:1080-1097` |
| **Risk** | The grant stays live at Google until the user removes it in their Google account. Neqtra no longer holds the token, but neither does it leave an audit trail of the disconnect. |
| **Fix** | Before deleting, decrypt the refresh token (or access token) and `POST https://oauth2.googleapis.com/revoke`. Write an audit-log entry with the result. If revocation fails, still disconnect locally and tell the user to remove access at Google. |
| **Tests** | Mocked revoke is called with the token, and the audit row is written. A revoke failure still deletes locally and returns a warning. Another tenant gets 404. Live: case A-15. |

### S-6: one encryption key, no rotation (Low)

| Field | Detail |
|---|---|
| **Current** | `encryptSecret(plaintext, env.ENCRYPTION_KEY)` produces `iv:tag:ct`, with no key ID. |
| **Evidence** | `packages/shared/src/index.ts:~78-100` |
| **Risk** | Changing the key makes every stored token and credential unreadable. A leaked key can't be retired without reconnecting everything. |
| **Fix** | Prefix the ciphertext with a key ID (`k1:`), keep a keyring of old keys for decryption, and re-encrypt on read or with a background job. This is later hardening, not before Phase A. |
| **Tests** | Decrypt with an old key ID works after rotation; unknown key ID fails clearly. |

### S-7: reconnect creates duplicate connections (Low, confirmed in code)

| Field | Detail |
|---|---|
| **Current** | Every successful callback runs `integration.create`. Uniqueness is only on `(integrationId, externalAccountId)`. |
| **Evidence** | `integrations.routes.ts:153`; `schema.prisma:1027` |
| **Risk** | Two integrations for the same mailbox in one workspace both sync. Message de-duplication is per integration, so threads could be imported twice, and an old copy keeps a live token. |
| **Fix** | In the callback, find an existing integration with the same workspace, provider and `externalAccountId`; replace its tokens and status instead of creating a new one. |
| **Tests** | Connecting the same account twice leaves one integration with new tokens and the old token rows gone. A different account gives a second integration. |

### S-8: tokens stored when the identity check fails (Low)

| Field | Detail |
|---|---|
| **Current** | If `testGmailConnection` fails, the integration is created with status `ERROR` but valid tokens. |
| **Evidence** | `integrations.routes.ts:143-176` |
| **Risk** | Live tokens tied to an unidentified account. |
| **Fix** | Don't persist tokens when the identity check fails; revoke them and redirect with an error. |
| **Tests** | A mocked failed profile call leaves no token rows and calls the revoke endpoint. |

### S-9: sync jobs stuck in `RUNNING` (Low, new)

| Field | Detail |
|---|---|
| **Current** | 7 Gmail sync jobs have been `RUNNING` since 2026-12-15. |
| **Evidence** | DB `IntegrationSyncJob`; `sync.service.ts` |
| **Risk** | The status doesn't reflect reality, and any "one sync at a time" guard could block future syncs (needs verification). |
| **Fix** | Add a lease or timeout on sync jobs, and mark stale `RUNNING` jobs as `FAILED` with a reason. |
| **Tests** | A job older than its timeout is reaped, and a new sync proceeds. |

### S-10: `invalid_grant` on refresh outside sync (Info, needs verification)

| Field | Detail |
|---|---|
| **Current** | Sync marks `REQUIRES_REAUTH` on auth failures. Other callers of `resolveFreshOAuthAccessToken`, such as the send path, weren't traced. |
| **Evidence** | `apps/api/src/lib/oauth-refresh.ts`; `sync.service.ts:282` |
| **Risk** | A revoked or 7-day-expired grant could produce unclear errors elsewhere. |
| **Fix** | Handle `invalid_grant` in `resolveFreshOAuthAccessToken` itself: set `REQUIRES_REAUTH` and throw a typed error. |
| **Tests** | A mocked `invalid_grant` sets the status and gives a typed error. Live: case A-11. |

### S-11: `APP_URL` port mismatch (Low, config)

| Field | Detail |
|---|---|
| **Current** | `APP_URL=http://localhost:5174`; the web app runs on 5173. |
| **Evidence** | `apps/api/.env`, `apps/web/vite.config.ts:32`, `billing.routes.ts:549-550` |
| **Risk** | Stripe returns to a dead port today; the S-4 redirect would break the same way. |
| **Fix** | Set `APP_URL=http://localhost:5173` in `apps/api/.env` and the root `.env`. This is an env change and needs approval. |
| **Tests** | The S-4 redirect test asserts the 5173 origin. |

### S-12: production origins allowed by the dev API (Info)

| Field | Detail |
|---|---|
| **Current** | `CORS_ORIGINS` includes two `https://…neqtra.com` origins in the dev `.env`. |
| **Evidence** | `apps/api/.env`; `apps/api/src/app.ts:46-54` |
| **Risk** | Low on localhost. Wrong if this `.env` is ever reused for a shared environment. |
| **Fix** | Keep per-environment origin lists; nothing to do for local tests. |
| **Tests** | None for now. |

### S-13: a real mailbox is synced into a dev tenant with send scope (Operational)

| Field | Detail |
|---|---|
| **Current** | Integration `2775f274-…` (org "guna", connected 2026-12-15) syncs a personal Gmail account every cycle and holds `gmail.send`. |
| **Evidence** | DB `Integration`, `OAuthToken`, `IntegrationSyncJob` (671 completed) |
| **Risk** | Personal mail stored in a dev database (53 plain-text bodies, 27 contacts). Send permission is live, and **2 real sends already went out through it on 2026-12-15** (one `AI_AGENT`, one `HUMAN_AGENT`; cause not established). |
| **Decision** | **Q-1: keep it untouched** (your decision, 2026-12-17). No disconnect, revocation, pause or record change. |
| **Fix** | Controls that don't touch the connection, all needing approval: a dev send allowlist for test tenants, protection from test, migration and reaper code, and an investigation of the 2 sends. Full analysis in `docs/NEQTRA_EXISTING_GMAIL_CONNECTION_RISK_REVIEW.md`. |
| **Tests** | Every M2 and M4 test must prove it leaves the guna integration unchanged (cases G-1 to G-4 in the E2E plan). |

## 3. Log redaction

- **What I read:** no path logs a token. The callback logs "Connected <email>" or an error string; `oauth-refresh.ts` logs nothing.
- **Redaction is configured:** pino in `lib/logger.ts:6-20` removes `authorization`, cookies, `*.token`, `*.accessToken`, `*.refreshToken`, `*.password` and `*.secret`.
- **No HTTP request logger:** no `pino-http`, `morgan` or similar in `apps/api/src`, so the callback's `?code=&state=` isn't logged by one.
- **Not verified:** what the global error handler logs, and whether any `debug` line (the dev log level) includes message bodies.
- **Test:** case A-14.

## 4. Tenant isolation checks to run in Phase A

- A user from another tenant gets 404 for the integration and for conversations and contacts synced from it.
- A member without `integrations:manage` gets 403 on connect and disconnect.
- Your test account connected to the QA tenant shares no rows with the "guna" connection.

## 5. Order

| When | Findings |
|---|---|
| Before connecting your test account (milestone M2) | S-1, S-2, S-3, S-4, S-5, S-7, S-8, S-11 |
| During Phase A, as tests | S-9, S-10, log redaction, isolation |
| Later | S-6, S-12 |
| Decided: keep (Q-1); controls proposed | S-13 |
