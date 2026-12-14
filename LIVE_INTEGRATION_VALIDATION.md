# LIVE INTEGRATION VALIDATION — NEQTRA AI

**Date:** 2026-12-12  
**Validation Rule:** Mocked responses are NEVER treated as proof of live external integration. Unconfigured external vendor credentials result in explicit **`BLOCKED`** status.

---

## 1. Environment Credential Inspection (`.env` Checked Without Printing Values)

| Credential Group | Configured in Local `.env` | Notes |
| :--- | :--- | :--- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | **NO** | Google OAuth (Gmail & Calendar) unconfigured. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | **NO** | Microsoft Entra ID OAuth unconfigured. |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` | **NO** | Live LLM API keys unconfigured (`MockAIProviderTransport` used in automated tests only). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | **NO** | Stripe Test Mode keys unconfigured. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | **NO** | Razorpay Test Mode keys unconfigured. |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | **NO** | S3 credentials unconfigured. |
| Smartlead / Instantly / Lemlist API keys | **NO** | No sandbox tenant keys or authorized test campaigns available. |

---

## 2. Live Integration Matrix & Reproducible Staging Procedures

| # | Integration | Required Credentials & Scopes | Callback / Webhook URI | Exact Staging Test Operation | Expected Live Result | Status | Evidence / Blocker |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Google OAuth + Gmail Send/Receive** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; scopes: `gmail.readonly`, `gmail.send`, `userinfo.email` | Redirect: `${API_URL}/api/v1/integrations/gmail/callback`<br>Webhook: `${API_URL}/api/v1/integrations/inbound/gmail/:integrationId` | `POST /integrations/gmail/connect` → consent → callback → `/test` → `/sync` → `/conversations/:id/messages` (authorized test recipient) | OAuth tokens encrypted & saved; real Gmail `id` & `threadId` persisted (`SENT`); reply synced on `/sync`. Fail case: revoked token marks `FAILED` & `ERROR`. | **BLOCKED** | Missing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, public HTTPS redirect, and authorized test mailbox. Internal PKCE/HMAC/refresh verified locally. |
| 2 | **Google Calendar OAuth + Availability + Booking** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; scopes: `calendar.events`, `calendar.readonly`, `userinfo.email` | Redirect: `${API_URL}/api/v1/integrations/google_calendar/callback` | Connect `GOOGLE_CALENDAR` → `GET /meetings/availability` → `POST /meetings` → cancel/reschedule | Live FreeBusy windows returned in workspace IANA TZ; real Google Calendar event created & synced. | **BLOCKED** | Missing Google OAuth creds. Fixed routing/scope mapping bug (`GOOGLE_CALENDAR_REDIRECT_URI` & Calendar scopes) ready for staging. |
| 3 | **OpenAI Live Inference & Credit Deduction** | `OPENAI_API_KEY` (`sk-...` or encrypted `AIProvider` record) | N/A (outbound HTTPS `api.openai.com/v1/chat/completions`) | `POST /ai/providers/:id/test` → `POST /ai/agents/:id/test` → `POST /ai/process-incoming` | Real model JSON classification, reply, `AIUsageRecord` token/cost write, atomic `Subscription.creditsRemaining` decrement by `1`. Fail case: `401` refunds credit. | **BLOCKED** | Missing `OPENAI_API_KEY`. Internal metering + failure credit refund `PASS` under `MockAIProviderTransport`. |
| 4 | **Outlook OAuth & Email Delivery** | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`; scopes: `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send` | Redirect: `${API_URL}/api/v1/integrations/outlook/callback` | Connect Microsoft 365 sandbox → `/test` (`/v1.0/me`) → `/sync` → outbound send | Microsoft Graph access/refresh tokens persisted; live email sent; `401` refreshes token seamlessly. | **BLOCKED** | Missing `MICROSOFT_CLIENT_ID` & `MICROSOFT_CLIENT_SECRET`. |
| 5 | **Stripe Test-Mode Checkout & Webhooks** | `STRIPE_SECRET_KEY` (`sk_test_...`), `STRIPE_WEBHOOK_SECRET` (`whsec_...`) | Return: `${APP_URL}/app/billing`<br>Webhook: `${API_URL}/api/v1/billing/webhooks/stripe` | `POST /billing/checkout` (test session) + `stripe listen` forwarding `checkout.session.completed`, `invoice.payment_succeeded`, `customer.subscription.deleted` | Session URL generated; signed raw-body webhooks transition plan & reset `creditsRemaining`; duplicates ignored; bad sig returns `400`/`503`. | **BLOCKED** | Missing `STRIPE_SECRET_KEY` & `STRIPE_WEBHOOK_SECRET`. Raw-body SDK signature + dedup tests `PASS` locally. |
| 6 | **Razorpay Test-Mode Payment & Webhooks** | `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Webhook: `${API_URL}/api/v1/billing/webhooks/razorpay` | Test Razorpay order/subscription → signed `subscription.charged` & `payment.failed` webhooks | Timing-safe raw-body HMAC passes; `PaymentTransaction` & `Invoice` recorded once; invalid sig rejected. | **BLOCKED** | Missing `RAZORPAY_*` test credentials. Timing-safe HMAC + concurrent dedup `PASS` locally. |
| 7 | **Smartlead / Instantly / Lemlist** | Workspace API keys (`apiKey`, plus `campaignId` / `emailStatsId` / `replyToUuid` / `contactId` for reply tests) | `${API_URL}/api/v1/integrations/inbound/:provider/:integrationId` (signed with unique `whsec_in_...`) | `/connect` → `/test` → `/sync` → reply send + signed delivery/reply webhook replay | Live `2xx` send returns `externalMessageId` (`SENT`); inbound/bounce webhook updates `Message.deliveryStatus`. `429` backs off; `401` fails visibly. | **BLOCKED** | No live vendor sandbox accounts or API keys available (`0/3` external vendor runs). Adapters unit/mock-tested only. |
