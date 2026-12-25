# NEQTRA AI — REAL CHANNEL DELIVERY REPORT (PHASE 1)

> **Date:** 2026-12-12  
> **Scope:** Removal of synthetic `SENT` responses from `BaseChannelAdapter.sendMessage()`, real provider-specific outbound delivery for **Gmail, Microsoft Outlook, Smartlead, Instantly, and Lemlist**, delivery-status webhooks, and bounded worker retries.

---

## 1. Root Cause Fixed

Previously, `apps/api/src/lib/adapters.ts:129-150` checked only whether a workspace `Integration` row had `status: 'CONNECTED'`, then immediately fabricated `{ delivered: true, externalMessageId: 'ext_' + req.idempotencyKey, deliveryStatus: 'SENT' }` without decrypting credentials or issuing any vendor API request.

### Current Production Behavior
1. **No Synthetic `SENT` Path Exists:** `BaseChannelAdapter.sendMessage()` (`apps/api/src/lib/adapters.ts`) validates recipient/body payloads, checks `Message.idempotencyKey` for prior completed deliveries, decrypts `IntegrationCredential` / refreshes `OAuthToken` via shared `resolveFreshOAuthAccessToken()` (`apps/api/src/lib/oauth-refresh.ts`), and dispatches strictly through `ProviderAdapter.sendMessage()` in `packages/integrations`.
2. **Missing Credentials Rejected:** Connected integrations lacking decrypted tokens/keys fail honestly (`requiresConnection: true, deliveryStatus: 'FAILED', failureCode: 'MISSING_CREDENTIALS'`).
3. **Unimplemented Providers Blocked:** Providers lacking an official outbound send adapter (`SMTP_IMAP`, `EMAIL_BISON`, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`, `LINKEDIN_PARTNER`, `WHATSAPP_BUSINESS`, `WEBHOOK`) log `IntegrationLog` (`SEND_NOT_IMPLEMENTED`) and return `deliveryStatus: 'FAILED'` (`501 NOT_IMPLEMENTED` via `inbox.routes.ts`).

---

## 2. Prioritized Provider Implementations

| Provider | Official Endpoint & Auth Used | Required Context / Inputs | External ID Captured | Status Classification |
| :--- | :--- | :--- | :--- | :--- |
| **GMAIL** | `POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send` (OAuth2 Bearer + PKCE refresh) | `accessToken`, `to`, `subject`, `bodyText`/`bodyHtml`, optional `threadId` | Gmail `id` (`{ id, threadId }`) | **Implemented + Mock-Tested** (No live Google OAuth sandbox) |
| **OUTLOOK** | `POST https://graph.microsoft.com/v1.0/me/sendMail` (Microsoft Graph OAuth2 Bearer + refresh) | `accessToken`, `to`, `subject`, `bodyText`/`bodyHtml`, optional `threadId` (`conversationId`) | Graph `request-id` / `client-request-id` header (`202 Accepted`) | **Implemented + Mock-Tested** (No live M365 sandbox) |
| **SMARTLEAD** | `POST https://server.smartlead.ai/api/v1/campaigns/{campaign_id}/reply-email-thread?api_key=...` | `apiKey`, `campaignId`, `emailStatsId` (`threadId`), `email_body` | Returned `message_id` / `id` | **Implemented + Mock-Tested** (Requires campaign reply context; standalone cold email not supported via this endpoint) |
| **INSTANTLY** | `POST https://api.instantly.ai/api/v2/emails/reply` (Bearer v2 API key) | `apiKey`, `eaccount` (`fromEmail` / `senderEmail`), `reply_to_uuid` (`threadId`), `subject`, `body` | Returned `id` / `uuid`; flags `send_outcome_unknown: true` as non-retryable | **Implemented + Mock-Tested** (No live Instantly sandbox) |
| **LEMLIST** | `POST https://api.lemlist.com/api/inbox/email` (Basic Auth `:${apiKey}`) | `apiKey`, `contactId` (or resolves via `GET /api/leads/{email}`), `subject`, `message`, optional `replyToActivityId` | Returned `_id` / `id` | **Implemented + Mock-Tested** (No live Lemlist sandbox) |

---

## 3. Rate Limiting, Auth Failures, Idempotency, Webhooks & Retries

- **Shared Transport Guard (`packages/integrations/src/core/http.ts`):** `resilientFetch` enforces per-provider in-process sliding-window rate limits (`25 req / 10s`), `15s` timeouts, and up to `2` exponential-backoff retries **only on HTTP `429` (respecting `Retry-After`) and `5xx`**. Permanent `400`/`401`/`403`/`404`/`422` responses NEVER retry.
- **Auth Failure Handling (`apps/api/src/lib/adapters.ts`):** HTTP `401`/`403` responses mark `Integration.status = 'ERROR'` with `lastError` and log `MESSAGE_SEND_FAILED`.
- **Visible Failure Persistence (`apps/api/src/modules/inbox/inbox.routes.ts`):** Connected send failures persist `Message` with `deliveryStatus: 'FAILED'` + `metadata` (`failureCode`, `providerHttpStatus`, `retryable`), emit `MESSAGE_FAILED` activity events and `message.failed` SSE events, and return HTTP `429`/`501`/`502`.
- **Duplicate Send Prevention:** Pre-send `Message.idempotencyKey` lookup prevents re-calling provider HTTP APIs when a completed `SENT` or `DELIVERED` row already exists.
- **Delivery-Status Webhooks (`packages/integrations/src/providers/tier-adapters.ts`, `apps/api/src/modules/integrations/integrations.routes.ts`):** Signed webhooks (`email.delivered`, `bounced`, `failed`) transition `Message.deliveryStatus` (`DELIVERED` / `BOUNCED` / `FAILED`), persist reason metadata, and emit `message.status_updated` SSE events.
- **Bounded Sequence Retries (`apps/api/src/workers/scheduler.ts`):** Retryable transient errors schedule up to `3` exponential-backoff attempts (`1m`, `2m`, `4m`) via `[retry=N/3]` without advancing `currentStep`; permanent failures fail immediately to `FAILED_DELIVERY`.

---

## 4. Modified Files (Phase 1)

- `packages/integrations/src/core/types.ts`
- `packages/integrations/src/core/adapter.ts`
- `packages/integrations/src/core/http.ts`
- `packages/integrations/src/providers/gmail.ts`
- `packages/integrations/src/providers/outlook.ts`
- `packages/integrations/src/providers/tier-adapters.ts`
- `apps/api/src/lib/oauth-refresh.ts` *(new shared token refresh helper)*
- `apps/api/src/lib/adapters.ts`
- `apps/api/src/lib/activity.ts`
- `apps/api/src/lib/realtime.ts`
- `apps/api/src/modules/inbox/inbox.routes.ts`
- `apps/api/src/modules/integrations/integrations.routes.ts`
- `apps/api/src/workers/scheduler.ts`
- `apps/api/src/modules/ai/ai.routes.ts`, `agent-lifecycle.service.ts`, `apps/api/src/modules/external/external.routes.ts` *(forwarding `threadId`)*
