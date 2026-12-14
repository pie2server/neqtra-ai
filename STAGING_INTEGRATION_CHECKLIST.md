# STAGING INTEGRATION CHECKLIST — NEQTRA AI

**Purpose:** Live third-party sandbox and OAuth verification plan to execute immediately after deploying to controlled staging (`https://staging-api.example.com`).  
**Honesty Guard:** None of the 10 live vendor sandboxes below have been tested over external internet from this workspace. All credentials below must be injected via secret manager into staging `.env`, never committed to Git.

---

## 1. Gmail (OAuth2 PKCE, Send & Sync)
- **Required Env / Credentials:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (plus workspace `OAuthToken` via flow).
- **Required OAuth Scopes (`GMAIL_SCOPES`):** `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.send`, `https://www.googleapis.com/auth/userinfo.email`.
- **Callback & Webhook URLs:**
  - Callback: `${API_URL}/api/v1/integrations/oauth/callback` (registered in Google Cloud Console Authorized Redirect URIs)
  - Optional Inbound Push / PubSub Webhook: `${API_URL}/api/v1/integrations/inbound/gmail/:integrationId`
- **Test Operations:** `POST /api/v1/integrations/gmail/connect` → consent screen → `/oauth/callback` → `POST /api/v1/integrations/:id/test` → `POST /api/v1/integrations/:id/sync` → `POST /api/v1/conversations/:id/messages`.
- **Expected Responses:** OAuth callback persists encrypted access + refresh token (`status: CONNECTED`), `/test` returns live Gmail profile email, `/send` captures real Gmail `id` & `threadId` (`deliveryStatus: SENT`).
- **Failure & Recovery Test:** Revoke OAuth refresh token in Google account → confirm next send updates message `FAILED` (`401`/`invalid_grant`) and `Integration.status = ERROR` rather than reporting `SENT`.

## 2. Microsoft Outlook / Microsoft 365 (OAuth2 PKCE, Send & Sync)
- **Required Env / Credentials:** `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI`.
- **Required OAuth Scopes (`OUTLOOK_SCOPES`):** `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send`.
- **Callback & Webhook URLs:**
  - Callback: `${API_URL}/api/v1/integrations/oauth/callback`
  - Graph Notification Webhook: `${API_URL}/api/v1/integrations/inbound/outlook/:integrationId`
- **Test Operations:** Connect Microsoft 365 sandbox mailbox → run `/test` (`/v1.0/me`) → `/sync` → outbound reply → token expiry refresh test.
- **Expected Responses:** Token refresh updates `OAuthToken.encryptedAccessToken`; Graph `sendMail` returns 202/message persistence with `SENT`.
- **Failure & Recovery Test:** Test expired access token without valid refresh token → verifies actionable error surface (`422` / `FAILED`).

## 3. Smartlead (Send & Delivery Status)
- **Required Env / Credentials:** Workspace Smartlead `apiKey` (entered via `POST /api/v1/integrations/smartlead/connect`).
- **Required Scopes / Access:** Smartlead API key with Campaigns, Senders, Webhooks & Reply API enabled.
- **Callback & Webhook URLs:** `${API_URL}/api/v1/integrations/inbound/smartlead/:integrationId` (signed with returned `whsec_in_...` via `X-Neqtra-Signature` or shared webhook header).
- **Test Operations:** `/connect` → `/test` → trigger test reply against sandbox campaign (`campaignId`, `emailStatsId`) → replay bounce/delivery webhook.
- **Expected Responses:** Live API `200`, `Message.externalMessageId` persisted, delivery/bounce webhook updates `Message.deliveryStatus` (`DELIVERED`/`BOUNCED`/`FAILED`).
- **Failure & Recovery Test:** Exceed rate limit / invalid API key (`401`/`429`) → confirms bounded backoff retries on `429` and immediate non-retry failure on `401`.

## 4. Instantly.ai (Send & Delivery Status)
- **Required Env / Credentials:** Workspace Instantly API v2 key (`apiKey`).
- **Webhook URL:** `${API_URL}/api/v1/integrations/inbound/instantly/:integrationId`.
- **Test Operations:** `/connect` → `/test` → `/sync` → reply to existing campaign email (`replyToUuid`, sender account) → send signed inbound `reply.received` webhook.
- **Expected Responses:** Real reply HTTP response stored, inbound signed webhook creates lead + conversation, duplicate delivery returns `200 duplicate: true`.
- **Failure & Recovery Test:** Omit `integrationId` (`400`) or use stale signature timestamp (>300s -> `401`).

## 5. Lemlist (Send & Delivery Status)
- **Required Env / Credentials:** Workspace Lemlist `apiKey`.
- **Webhook URL:** `${API_URL}/api/v1/integrations/inbound/lemlist/:integrationId`.
- **Test Operations:** `/connect` → `/test` → send campaign reply (`contactId` / email) → ingest inbound reply/bounce webhook.
- **Expected Responses:** Verified account details, real send confirmation or honest API error if workspace plan lacks reply API access.
- **Failure & Recovery Test:** Missing `contactId`/invalid recipient -> persists `FAILED` delivery record cleanly.

## 6. Stripe (Checkout & Webhook Lifecycle)
- **Required Env / Credentials:** `STRIPE_SECRET_KEY` (`sk_test_...`), `STRIPE_WEBHOOK_SECRET` (`whsec_...`), `APP_URL`, Stripe Price IDs mapped to `Plan` rows.
- **Callback / Return URLs:** `${APP_URL}/app/billing?status=success`, `${APP_URL}/app/billing?status=cancel`.
- **Webhook URL:** `${API_URL}/api/v1/billing/webhooks/stripe` (`rawBody` preserved).
- **Test Operations:** Use Stripe CLI `stripe listen --forward-to .../api/v1/billing/webhooks/stripe` and trigger `checkout.session.completed`, `invoice.payment_succeeded`, `invoice.payment_failed`, `customer.subscription.deleted`, and `charge.refunded`.
- **Expected Responses:** `Subscription.status` transitions `TRIAL -> ACTIVE -> PAST_DUE -> CANCELLED`, `creditsRemaining` resets on paid renewal, duplicate event IDs return `{ duplicate: true }` without double-crediting.
- **Failure & Recovery Test:** Tamper 1 byte in webhook payload or omit `STRIPE_WEBHOOK_SECRET` -> confirms `400`/`503` rejection without mutating DB.

## 7. Razorpay (Order & Webhook Lifecycle)
- **Required Env / Credentials:** `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
- **Webhook URL:** `${API_URL}/api/v1/billing/webhooks/razorpay` (`X-Razorpay-Signature` header).
- **Test Operations:** Create order/subscription in Razorpay Test Mode → send `subscription.activated`, `subscription.charged`, `payment.failed`, and `refund.processed` webhooks.
- **Expected Responses:** Raw-body timing-safe HMAC passes, subscription & `PaymentTransaction` + `Invoice` created once cleanly.
- **Failure & Recovery Test:** Replay same Razorpay event ID concurrently -> `BillingWebhookEvent` unique index deduplicates.

## 8. OpenAI, Gemini & Anthropic (Live Inference & Fallback)
- **Required Env / Credentials:** `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` (platform `.env` or workspace-encrypted `AIProvider` record).
- **Callback / Webhook URLs:** None (outbound HTTPS).
- **Test Operations:** Configure provider → `POST /api/v1/ai/providers/:id/test` → `POST /api/v1/ai/agents/:id/test-playground` → trigger autonomous incoming message reply & RAG grounded Q&A.
- **Expected Responses:** Real JSON classification matching `classificationOutputSchema`, grounded reply with `AIUsageRecord` tokens/cost persisted, atomic `Subscription.creditsRemaining` decrement by 1.
- **Failure & Recovery Test:** Provide invalid API key on primary + valid fallback model, or exhaust workspace credits (`creditsRemaining = 0` -> HTTP `402`/`429` without calling provider).

## 9. Google Calendar & Microsoft Calendar
- **Required Env / Credentials:** Same `GOOGLE_*` / `MICROSOFT_*` OAuth credentials with Calendar scopes (`https://www.googleapis.com/auth/calendar.events`, `Calendars.ReadWrite`).
- **Callback URL:** `${API_URL}/api/v1/integrations/oauth/callback`.
- **Test Operations:** Connect calendar integration → `GET /api/v1/meetings/availability` → `POST /api/v1/meetings` (book slot) → reschedule & cancel.
- **Expected Responses:** Live free/busy slots returned in workspace IANA timezone; external calendar event created, updated, and cancelled with real event ID stored on `Meeting`.
- **Failure & Recovery Test:** Disconnected calendar returns honest unbooked error instead of synthetic meeting confirmation.

## 10. CRM Synchronization (HubSpot, Pipedrive, Close, Attio, GoHighLevel, Salesforce)
- **Required Env / Credentials:** Per-workspace encrypted API key / Private App token / OAuth token (`baseUrl` validated against SSRF).
- **Webhook URL:** `${API_URL}/api/v1/integrations/inbound/:provider/:integrationId` (e.g. HubSpot `X-HubSpot-Signature-v3` verified against per-integration `whsec_in_...`).
- **Test Operations:** `/connect` → `/test` → `/sync` contacts/leads → inbound CRM update webhook.
- **Expected Responses:** Live CRM records synced into `Contact`/`Lead` deduplicated by email within workspace; inbound HubSpot v3 signature validated (`201`).
- **Failure & Recovery Test:** Invalid token marks `Integration.status = ERROR` cleanly; cross-workspace `X-Workspace-Id` mismatch returns `403 WEBHOOK_WORKSPACE_MISMATCH`.
