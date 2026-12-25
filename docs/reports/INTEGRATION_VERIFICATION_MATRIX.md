# INTEGRATION_VERIFICATION_MATRIX.md — Provider Engine Verification

Provider adapter architecture resides in:
- `packages/integrations/src/core/http.ts` — Per-provider sliding-window rate limiter, `AbortSignal.timeout`, exponential backoff on `429`/`5xx`, structured `ProviderHttpError`
- `packages/integrations/src/core/adapter.ts` — Unified `ProviderAdapter` interface (`validateCredentials`, `testConnection`, `listCampaigns`, `listMailboxes`, `listContacts`, `listMessages`, `sendMessage`, `upsertContact`, `listAvailability`, `createCalendarEvent`, `parseWebhook`)
- `packages/integrations/src/providers/tier-adapters.ts` — 27 adapter entries mapped across `PROVIDER_CATALOG` and Prisma `IntegrationProvider` (migration `20261212151500_add_provider_enums`)
- `apps/api/src/modules/integrations/integrations.routes.ts` — OAuth PKCE + automatic token refresh (`resolveFreshOAuthAccessToken`), encrypted vault + `POST /:id/rotate-credentials`, `GET /:id/resources`, `POST /:id/sync`, and normalized HMAC webhook ingestion (`POST /inbound/:provider`)

**Honest Verification Policy**: Real outbound vendor API calls (`2xx`) are ONLY marked **Live-Verified** when tested against live vendor sandboxes with valid credentials. Where vendor API keys/OAuth apps are absent locally, capabilities verified via schema, code, local HTTP mock tests (`resilientFetchJson`), PKCE/MIME tests, credential vault tests, or webhook ingestion tests are marked transparently.

---

## Tier-by-Tier Provider Verification Matrix

| Tier | Provider | Adapter & Endpoints Implemented | Automated / Mock Test Evidence | Live Vendor API Status |
| :--- | :--- | :--- | :--- | :--- |
| Tier 1 | **Gmail / Google Workspace** (`GMAIL`) | OAuth2 PKCE, token refresh, `testConnection`, RFC 2822 MIME (`sendGmailMessage`), `fetchGmailMessages`, `/sync` dedup | Stage 4 MIME + PKCE + `422 OAUTH_CREDENTIALS_MISSING` | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (`GOOGLE_CLIENT_ID`/`SECRET`) |
| Tier 1 | **Outlook / Microsoft 365** (`OUTLOOK`) | OAuth2 PKCE, `refreshOutlookToken`, Graph `/me` test, `/me/messages`, `/me/sendMail`, `/sync` dedup | Code + typecheck + `422 OAUTH_CREDENTIALS_MISSING` | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (`MICROSOFT_CLIENT_ID`/`SECRET`) |
| Tier 1 | **Smartlead** (`SMARTLEAD`) | `validateCredentials`, `testConnection`, `listCampaigns`, `listMailboxes`, `parseWebhook` | Stage 4/Continuation HTTP 429 retry via `resilientFetchJson` + adapter registry | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (live Smartlead key needed) |
| Tier 1 | **Instantly** (`INSTANTLY`) | `validateCredentials`, `testConnection`, `listCampaigns`, `listMailboxes`, `listMessages`, `parseWebhook` | Adapter registry + credential vault + webhook normalizer | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (live Instantly v2 key needed) |
| Tier 1 | **Lemlist** (`LEMLIST`) | `validateCredentials`, `testConnection` (Basic auth), `listCampaigns`, `parseWebhook` | Adapter registry + credential vault | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (live Lemlist key needed) |
| Tier 1 | **Email Bison** (`EMAIL_BISON`) | `validateCredentials`, `testConnection` (`/api/users`), `listCampaigns`, `listMailboxes` (`/api/sender-emails`), `listMessages` (`/api/replies`), `parseWebhook` | **Continuation test**: DB connect, `rotate-credentials`, signed webhook -> Conversation/Message ingestion + dedup | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (live Email Bison token needed) |
| Tier 1 | **PlusVibe** (`PLUSVIBE`) | `validateCredentials`, `testConnection` (`/api/v1/campaign/list`), `listCampaigns`, `parseWebhook` | Adapter registry + Prisma enum migration | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (live PlusVibe key needed) |
| Tier 2 | **HeyReach** (`HEYREACH`) | `validateCredentials`, `testConnection`, `listCampaigns`, `parseWebhook` (LinkedIn DM channel) | **Continuation test**: `validateCredentials` + adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (official HeyReach API key needed) |
| Tier 2 | **Expandi** (`EXPANDI`) | `validateCredentials`, `testConnection`, `parseWebhook` | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 2 | **Aimfox** (`AIMFOX`) | `validateCredentials`, `testConnection`, `parseWebhook` | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 2 | **GetSales.io** (`GETSALES`) | `validateCredentials`, `testConnection`, `parseWebhook` | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 2 | **LinkedIn Partner** (`LINKEDIN_PARTNER`) | Explicit policy guard blocking unauthorized scraping/cookies | **Stage 4 & Continuation test**: returns `ok: false` + policy limitation | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (Official Partner OAuth) |
| Tier 3 | **HubSpot** (`HUBSPOT`) | `validateCredentials`, `testConnection`, `listContacts`, `upsertContact`, CRM field mappings + conflict resolver | **Stage 4 test**: encrypted connect, mapping upsert, `resolveCrmConflict` | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (HubSpot Private App token needed) |
| Tier 3 | **Salesforce** (`SALESFORCE`) | `validateCredentials` (`accessToken`, `baseUrl`), `testConnection` (`/services/data/v60.0/limits`) | Adapter registry + encrypted vault | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 3 | **Pipedrive** (`PIPEDRIVE`) | `validateCredentials`, `testConnection`, `listContacts` (`/v1/persons`) | Adapter registry + encrypted vault | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 3 | **Close CRM** (`CLOSE`) | `validateCredentials`, `testConnection` (`/api/v1/me/`), `listContacts` | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 3 | **Attio CRM** (`ATTIO`) | `validateCredentials`, `testConnection` (`/v2/self`) | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 3 | **GoHighLevel** (`GOHIGHLEVEL`) | `validateCredentials`, `testConnection` (`/locations` / `/contacts`) | Adapter registry + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 4 | **Google Calendar** (`GOOGLE_CALENDAR`) | OAuth PKCE + refresh, `testConnection`, `listAvailability` (`freeBusy`), `createCalendarEvent` | `external-mcp.test.ts` internal calendar overlap/reschedule/no-show tests | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (Google Calendar OAuth app needed) |
| Tier 4 | **Outlook Calendar** (`MICROSOFT_CALENDAR`) | OAuth PKCE + refresh, `testConnection`, `createCalendarEvent` | Adapter + OAuth route wiring | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (Microsoft Entra app needed) |
| Tier 4 | **Calendly** (`CALENDLY`) | `validateCredentials`, `testConnection` (`/users/me`), `parseWebhook` | Adapter + credential vault | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 4 | **Cal.com** (`CAL_COM`) | `validateCredentials`, `testConnection` (`/v1/me`), `parseWebhook` | Adapter + credential vault | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 4 | **Slack** (`SLACK`) | `validateCredentials`, `testConnection` (`auth.test`), `postSlackNotification` | Adapter + encrypted token storage | `BLOCKED_BY_EXTERNAL_CREDENTIALS` (Slack Bot token needed) |
| Tier 5 | **Firecrawl** (`FIRECRAWL`) | `validateCredentials`, `testConnection` (`/v1/team/credit-usage`) | Adapter + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 5 | **n8n** (`N8N`) | `validateCredentials`, `testConnection` (`/api/v1/workflows?limit=1`) | Adapter + workflow `n8n_trigger` node | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 5 | **Airscale** (`AIRSCALE`) | `validateCredentials`, `testConnection` (`/v1/credits`) | Adapter + Prisma enum | `BLOCKED_BY_EXTERNAL_CREDENTIALS` |
| Tier 5 | **Signed Webhooks** (`WEBHOOK`) | HMAC-SHA256 signing (`t=<ts>,v1=<hex>`), replay tolerance (`300s`), idempotent DB logging | **Stage 4 & Continuation tests**: verified replay prevention, bad signature rejection (`401`), inbound ingestion | **VERIFIED** locally end-to-end |
