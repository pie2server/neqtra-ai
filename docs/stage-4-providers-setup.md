# Neqtra AI — Stage 4 Provider Setup Guides (OAuth, API Keys & Webhooks)

## One-click sign-in (all OAuth providers)

Register one app per provider and give every app the same callback address:
`{API_URL}/api/v1/integrations/oauth/callback` (dev: `http://localhost:4000/api/v1/integrations/oauth/callback`).
Put the id and secret in `.env` (names are in `.env.example`) and restart the API. `GOOGLE_REDIRECT_URI` and
`MICROSOFT_REDIRECT_URI` are optional overrides for apps registered with the older addresses below.
Slack and Meta only accept `https://` callback addresses.

## 1. Gmail & Google Calendar (OAuth 2.0 + PKCE)
- **Env vars:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- **Redirect URI:** `https://api.ai.neqtra.com/api/v1/integrations/gmail/callback` (dev: `http://localhost:4000/api/v1/integrations/gmail/callback`)
- **Least-privilege scopes:** `gmail.modify` (read, send, archive, trash; no permanent deletion), `userinfo.email`, `calendar.events`, `calendar.readonly`

## 2. Microsoft Outlook / 365 & Calendar (OAuth 2.0 + PKCE)
- **Env vars:** `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI`
- **Redirect URI:** `https://api.ai.neqtra.com/api/v1/integrations/outlook/callback`
- **Scopes:** `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`

## 3. Sales Outreach (Instantly, Smartlead, Lemlist)
- Configure API keys via **Integration Hub → Sales Outreach** (`/app/integrations`), then click **Test**.
- Register inbound webhook URL: `https://api.ai.neqtra.com/api/v1/integrations/inbound/<provider>` with `X-Neqtra-Signature` HMAC header.

## 4. WhatsApp Business Cloud API
- Provide Meta `phoneNumberId` and Permanent `accessToken` in Integration Hub.
- Webhook Challenge URL: `GET /api/v1/integrations/inbound/whatsapp_business` (`WHATSAPP_VERIFY_TOKEN`).
- Compliance: Free-form replies allowed only inside the 24-hour customer service window; approved templates required outside.

## 5. LinkedIn (Policy-Compliant Partner Adapter)
- Unauthorized scraping, cookie extraction, or browser automation is strictly disabled.
- Direct LinkedIn messaging requires official LinkedIn Partner Program OAuth credentials.

## 6. Slack, CRMs (HubSpot, Salesforce, Pipedrive), Calendars (Cal.com, Calendly) & n8n
- Configure credentials via Integration Hub, verify with **Test**, and configure CRM field mappings via `PATCH /api/v1/integrations/:id/mappings`.
- Core Neqtra AI continues operating normally if n8n is unavailable.

## 7. Generic Signed Webhooks
- Create endpoints in **Integration Hub → Webhooks** (`POST /api/v1/webhooks`).
- Verify `X-Neqtra-Signature: t=<unix_ts>,v1=<hmac_sha256>` with 5-minute replay tolerance.
