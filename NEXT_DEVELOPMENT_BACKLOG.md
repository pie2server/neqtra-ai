# NEQTRA AI — NEXT DEVELOPMENT BACKLOG (POST-AUDIT ROADMAP)

Prioritized from real defects and unverified gaps observed during Audits 1–6.

---

## P0 — Critical Blockers (Required Before Staging/Production Launch)

1. **Wire Real Vendor Channel Transport Into `BaseChannelAdapter.sendMessage()`**
   - **Location:** `apps/api/src/lib/adapters.ts:129-165`, `apps/api/src/modules/ai/agent-lifecycle.service.ts:418-426`, `apps/api/src/workers/scheduler.ts:236-244`.
   - **Issue:** Currently returns synthetic `delivered: true` / `ext_<idempotencyKey>` whenever an `Integration` row has `status: 'CONNECTED'`, without decrypting credentials or invoking `sendGmailMessage()`, `sendOutlookMessage()`, SMTP, or third-party sending APIs.
   - **Fix:** Decrypt latest `OAuthToken`/`IntegrationCredential` inside `BaseChannelAdapter`, refresh OAuth access tokens via `resolveFreshOAuthAccessToken()`, dispatch real messages, handle bounce/rate errors honestly, and include `EMAIL_BISON`/`PLUSVIBE` and Tier 2 LinkedIn partner senders (`HEYREACH`, etc.).

2. **Remove Hardcoded Billing Webhook Fallback Secrets & Use Raw Body Verification**
   - **Location:** `apps/api/src/modules/billing/billing.routes.ts:191-278`.
   - **Issue:** Falls back to `'whsec_test_stripe_secret'` / `'whsec_test_razorpay_secret'` when env vars are missing and computes HMAC over `JSON.stringify(req.body)` instead of raw HTTP bytes.
   - **Fix:** Capture `rawBody` in `express.json({ verify })` for webhook paths; require non-empty `STRIPE_WEBHOOK_SECRET` / `RAZORPAY_WEBHOOK_SECRET` outside `NODE_ENV === 'test'`.

3. **Decrement `Subscription.creditsRemaining` on Real AI Usage**
   - **Location:** `apps/api/src/modules/ai/ai.runtime.ts:151-185` (`recordAIUsage`), `enforceAIUsageBudget`.
   - **Issue:** Usage telemetry logs `estimatedCostUsd`, and `/api/v1/billing/entitlements` reads `creditsRemaining`, yet `creditsRemaining` is never decremented or enforced during AI classification/generation.
   - **Fix:** Atomically decrement `Subscription.creditsRemaining` per AI request inside `recordAIUsage()` and enforce remaining credit balance before AI calls.

4. **Per-Integration Vendor Webhook Secrets & Signature Formats**
   - **Location:** `apps/api/src/modules/integrations/integrations.routes.ts:247-315` (`POST /inbound/:provider`).
   - **Issue:** Uses a single global secret (`INBOUND_WEBHOOK_SECRET || env.JWT_SECRET`) across all workspaces and providers.
   - **Fix:** Scope inbound webhook URLs to `:integrationId` with per-integration encrypted signing secrets and vendor-native signature verification (HubSpot, Slack, Smartlead, etc.).

---

## P1 — High-Priority Reliability & Product Parity

5. **Distributed Worker Queue (BullMQ / Redis) + Retry Backoff on `FAILED_DELIVERY`**
   - **Location:** `apps/api/src/workers/scheduler.ts`, `packages/integrations/src/core/http.ts:31`, `apps/api/src/lib/realtime.ts`.
   - **Fix:** Migrate `startDurableWorker`, rate-limit buckets, and SSE pub/sub to Redis + BullMQ; add exponential retry backoff before marking `WorkflowEnrollment` terminally `FAILED_DELIVERY`; wire or remove unused `FollowUp` model (`schema.prisma:1856`).

6. **Real External Calendar Event Creation & FreeBusy Sync in `meetings.routes.ts` & `agent-lifecycle.service.ts`**
   - **Location:** `apps/api/src/modules/meetings/meetings.routes.ts:104-168`, `apps/api/src/modules/ai/agent-lifecycle.service.ts:33-69`, `packages/integrations/src/providers/gmail.ts:3-7` & `outlook.ts:3`.
   - **Fix:** Include calendar OAuth scopes (`calendar.events`, `Calendars.ReadWrite`) when connecting calendar providers, query connected calendar FreeBusy slots during `MEETING_REQUEST` drafting, and call `createCalendarEvent()` automatically on meeting creation/reschedule.

7. **Complete Tier 1–5 Integration Read/Write/Sync Operations**
   - **Location:** `packages/integrations/src/providers/tier-adapters.ts`.
   - **Fix:** Implement HubSpot contact lookup-before-create (fix duplicate POST 409s) + deal sync; add `listContacts`/`upsertContact`/`listMessages` to `SALESFORCE`, `ATTIO`, `GOHIGHLEVEL`, `PIPEDRIVE`, `CLOSE`, `SMARTLEAD`, `LEMLIST`, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`; wire `postSlackNotification()` to `ApprovalRequest` creation; connect `FIRECRAWL` in `knowledge.routes.ts` and `WHATSAPP_BUSINESS` send.

8. **Timezone-Aware Business Hours & Working Hours**
   - **Location:** `apps/api/src/workers/scheduler.ts:30-44` (`isBusinessHourUtc`), `apps/api/src/modules/ai/agent-lifecycle.service.ts:14-31` (`isWithinWorkingHours`).
   - **Fix:** Evaluate local hour/weekday against `Workspace.timezone` / `WorkflowSchedule.timezone` rather than UTC.

---

## P2 — Security Hardening & Sandbox Verification

9. **Live Provider Sandbox Smoke-Test Harness**
   - **Scope:** Verified integration tests in staging against real sandbox accounts for Gmail, Outlook, Google Calendar, HubSpot, Stripe, Razorpay, OpenAI, Gemini, Anthropic, and Slack.
10. **Granular Workspace API Key Scopes & SavedReport Scoping**
    - **Location:** `apps/api/src/modules/reports/reports.routes.ts:69`, `apikeys.routes.ts:55-95`.
    - **Fix:** Filter workspace-owned `SavedReport` rows by `workspaceId` and warn/restrict `workspaceId: null` API keys to `ORG_OWNER`.
11. **Standup Unit Test Suites for `@neqtra/ai-engine`, `@neqtra/integrations`, and `@neqtra/web`**
    - **Fix:** Add Vitest unit suites so root `npm run test` exercises all workspace packages plus Vite bundle code-splitting (`manualChunks`) to clear the >500 kB warning.

---

## P3 — Minor UI / Accessibility Polish

12. **Add `role="dialog"` & `aria-modal="true"` to Contacts Modal**
    - **Location:** `apps/web/src/pages/app/ContactsPage.tsx` (`Add Contact` dialog caught in Audit 6).
13. **Mobile (`390px`) Channel Filter Tab Layout on Unified Inbox**
    - **Location:** `apps/web/src/pages/app/InboxPage.tsx` (allow wrap or compact scroll indicator so `Create view` isn't scrolled off-screen).
