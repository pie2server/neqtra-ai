# NEQTRA AI — UPDATED INTEGRATION VERIFICATION MATRIX

> **Date:** 2026-12-12  
> **Classification Labels:**  
> - **Implemented:** Official endpoint, credential validation, HTTP error handling, and adapter code implemented in `packages/integrations` + `apps/api`.  
> - **Mock Tested:** Executed end-to-end in Vitest (`p0-remediation.test.ts` / `continuation-80pct.test.ts`) using controlled HTTP responses or mock servers (`vi.spyOn(globalThis, 'fetch')` / local `http.createServer`).  
> - **Live Sandbox Verified:** Executed against real vendor sandbox credentials (currently `No` for all external vendors — no external sandbox keys/OAuth apps were provisioned in this environment).  
> - **Blocked by Credentials:** Connection/sending explicitly blocked without external vendor approval/credentials (`LINKEDIN_PARTNER`).  
> - **Not Implemented:** Specific capability (e.g., outbound message dispatch or bidirectional entity sync) not yet built for that provider.

---

## 1. Outbound Messaging & Core Email Providers (Phase 1 Priorities)

| Provider | Credentials / Auth | Connection Test | Outbound Send Dispatch | Inbound / Message Sync | Webhook Events | Live Sandbox Verified |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **GMAIL** | OAuth2 PKCE + AES-256-GCM + auto refresh | **Implemented** | **Implemented + Mock Tested** (`sendGmailMessage` via `BaseChannelAdapter`, real `id`, 401/429/400/idempotency verified) | **Implemented** (`fetchGmailMessages`) | **Implemented + Mock Tested** (inbound + `message.delivered` status update verified) | **No** (Requires `GOOGLE_CLIENT_ID`/`SECRET`) |
| **OUTLOOK** | OAuth2 PKCE + AES-256-GCM + auto refresh | **Implemented** | **Implemented + Mock Tested** (`sendOutlookMessage` via Graph `/me/sendMail`, `request-id` captured) | **Implemented** (`fetchOutlookMessages`) | **Implemented** (`defaultWebhookParser`) | **No** (Requires `MICROSOFT_CLIENT_ID`/`SECRET`) |
| **SMARTLEAD** | API Key (`api_key`) | **Implemented** | **Implemented + Mock Tested** (`reply-email-thread`, requires `campaignId` + `emailStatsId`) | Campaigns & mailboxes read implemented; no `listMessages` | **Implemented** (`defaultWebhookParser`) | **No** (Requires Smartlead API key) |
| **INSTANTLY** | Bearer v2 API Key | **Implemented** | **Implemented + Mock Tested** (`/api/v2/emails/reply`, requires `eaccount` + `reply_to_uuid`, handles `send_outcome_unknown`) | **Implemented** (`listCampaigns`, `listMailboxes`, `listMessages`) | **Implemented** (`defaultWebhookParser`) | **No** (Requires Instantly v2 token) |
| **LEMLIST** | Basic Auth (`:${apiKey}`) | **Implemented** | **Implemented + Mock Tested** (`POST /api/inbox/email`, resolves `contactId`) | `listCampaigns` implemented; no `listMessages` | **Implemented** (`defaultWebhookParser`) | **No** (Requires Lemlist API key) |

---

## 2. Secondary & Specialized Providers (22 Remaining Adapters)

| Provider | Tier | Auth / Validation | Implemented Capabilities | Outbound Send Status | Mock Tested | Live Sandbox Verified |
| :--- | :--- | :--- | :--- | :--- | :-: | :-: |
| `EMAIL_BISON` | T1 Email | Bearer + optional `baseUrl` | `testConnection`, `listCampaigns`, `listMailboxes`, `listMessages`, webhook parser | **Not Implemented** (`501 NOT_IMPLEMENTED` via `BaseChannelAdapter`) | Registry + Inbound Webhook | **No** |
| `PLUSVIBE` | T1 Email | `x-api-key` + Bearer | `testConnection`, `listCampaigns`, webhook parser | **Not Implemented** (`501 NOT_IMPLEMENTED`) | Registry | **No** |
| `SMTP_IMAP` | T1 Email | Credential schema only | Listed in catalog / `channelAdapters.email` | **Not Implemented** (`501 NOT_IMPLEMENTED`, verified in `p0-remediation.test.ts`) | Tested Honest Reject | **No** |
| `HEYREACH` | T2 LinkedIn | `X-API-KEY` | `testConnection`, `listCampaigns`, webhook parser | **Not Implemented** (`501 NOT_IMPLEMENTED`) | Registry | **No** |
| `EXPANDI` | T2 LinkedIn | Bearer + `baseUrl` | `testConnection`, webhook parser | **Not Implemented** | Registry | **No** |
| `AIMFOX` | T2 LinkedIn | Bearer | `testConnection`, webhook parser | **Not Implemented** | Registry | **No** |
| `GETSALES` | T2 LinkedIn | Bearer + `baseUrl` | `testConnection`, webhook parser | **Not Implemented** | Registry | **No** |
| `LINKEDIN_PARTNER` | T2 LinkedIn | Official OAuth only | Returns policy block | **Blocked by Credentials** (Official Partner OAuth required) | Yes (Policy block check) | **No** |
| `HUBSPOT` | T3 CRM | Bearer token | `testConnection`, `listContacts`, `upsertContact` (POST only) | N/A | Registry | **No** |
| `SALESFORCE` | T3 CRM | Bearer + `baseUrl` | `testConnection` | N/A | Registry | **No** |
| `PIPEDRIVE` | T3 CRM | Query token | `testConnection`, `listContacts` | N/A | Registry | **No** |
| `CLOSE` | T3 CRM | Basic API key | `testConnection`, `listContacts` | N/A | Registry | **No** |
| `ATTIO` | T3 CRM | Bearer token | `testConnection` | N/A | Registry | **No** |
| `GOHIGHLEVEL` | T3 CRM | Bearer + Version header | `testConnection` | N/A | Registry | **No** |
| `GOOGLE_CALENDAR` | T4 Cal | OAuth2 PKCE + `testExternalConnector` callback fix | `testConnection`, `listAvailability` (`freeBusy`), `createCalendarEvent` | N/A (Meetings API not auto-invoking yet) | Registry | **No** |
| `MICROSOFT_CALENDAR` | T4 Cal | OAuth2 PKCE + `testExternalConnector` callback fix | `testConnection`, `createCalendarEvent` | N/A | Registry | **No** |
| `CALENDLY` | T4 Cal | Bearer token | `testConnection`, webhook parser | N/A | Registry | **No** |
| `CAL_COM` | T4 Cal | Query `apiKey` | `testConnection`, webhook parser | N/A | Registry | **No** |
| `SLACK` | T4 Comm | Bot token / OAuth | `testConnection`, `postSlackNotification()` helper | **Not Wired Automatically** into approval events | Registry | **No** |
| `FIRECRAWL` | T5 Ops | Bearer API key | `testConnection` | N/A | Registry | **No** |
| `N8N` | T5 Ops | `baseUrl` + `X-N8N-API-KEY` | `testConnection` | **Not Implemented** | Registry | **No** |
| `WHATSAPP_BUSINESS` | T5 Msg | Bearer + `phoneNumberId` | `testConnection`, Meta challenge GET, webhook parser | **Not Implemented** (`501 NOT_IMPLEMENTED`) | Registry | **No** |
| `AIRSCALE` | T5 Data | Bearer API key | `testConnection` | N/A | Registry | **No** |
