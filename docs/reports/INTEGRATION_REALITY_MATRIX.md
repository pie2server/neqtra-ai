# NEQTRA AI — INTEGRATION REALITY MATRIX (AUDIT 2)

> **Audit Scope:** Line-by-line inspection of `packages/integrations/src/providers/tier-adapters.ts`, `gmail.ts`, `outlook.ts`, `connectors.ts`, `packages/integrations/src/core/http.ts`, `apps/api/src/lib/adapters.ts`, and `apps/api/src/modules/integrations/integrations.routes.ts`.  
> **Non-Negotiable Rule:** No adapter is marked "fully operational" merely because it implements `ProviderAdapter`. Levels are scored honestly across all 8 criteria below.

---

## Classification Legend (Stages 1–8)

1. **Catalogue Only** — Listed in UI/catalog (`packages/integrations/src/core/catalog.ts`)
2. **Credential Storage** — AES-256-GCM storage & rotation (`integrations.routes.ts`)
3. **Authentication / OAuth** — OAuth PKCE or typed API-key credential validation
4. **API Operations (`test` / read / write)** — Concrete vendor HTTP endpoints implemented
5. **Data Sync (`contacts` / `messages` / `calendar`)** — Normalized sync persisted into Neqtra DB
6. **Webhooks** — Inbound payload parser (`parseWebhook`) / webhook route handler
7. **Mock-Tested** — Automated unit/API verification using mock HTTP / synthetic rows
8. **Live Sandbox Verified** — Tested against an authentic third-party vendor account/sandbox

---

## Critical Architectural Finding: Outbound Message Dispatch Is Currently a Stub

| File & Symbol | Actual Observed Behavior | Severity | Recommended Correction |
| :--- | :--- | :---: | :--- |
| `apps/api/src/lib/adapters.ts:129-165` (`BaseChannelAdapter.sendMessage`) | Queries `prisma.integration.findFirst` for `{ organizationId, workspaceId, provider: { in: providers }, status: 'CONNECTED' }`. When present, returns `{ delivered: true, providerName: status.provider, externalMessageId: 'ext_' + req.idempotencyKey, deliveryStatus: 'SENT' }` **without decrypting credentials or invoking `sendGmailMessage`, `sendOutlookMessage`, or any vendor API**. Additionally, `channelAdapters.email` omits `EMAIL_BISON` and `PLUSVIBE`, while `channelAdapters.linkedin` omits `HEYREACH`, `EXPANDI`, `AIMFOX`, and `GETSALES`. | **Critical** | Decrypt `OAuthToken`/`IntegrationCredential` inside `BaseChannelAdapter` (refreshing expired OAuth tokens via `resolveFreshOAuthAccessToken`), route `GMAIL` → `sendGmailMessage()`, `OUTLOOK` → `sendOutlookMessage()`, and supported outbound providers to real API dispatch endpoints (gated cleanly in `NODE_ENV=test` only behind explicit test transport hooks). |
| `apps/api/src/modules/integrations/integrations.routes.ts:250-260` (`POST /inbound/:provider`) | Verifies `X-Neqtra-Signature` using one global shared secret (`process.env.INBOUND_WEBHOOK_SECRET || env.JWT_SECRET`), ignoring vendor-native headers/secrets (Slack signing secret, HubSpot signature, Smartlead webhook auth). | **High** | Support per-`Integration` webhook secrets and provider-specific signature verification in `ProviderAdapter`. |
| `apps/api/src/modules/integrations/integrations.routes.ts:164-168` (`GET /:provider/callback`) *(Fixed)* | Previously called `testOutlookConnection(accessToken)` for `GOOGLE_CALENDAR` callbacks. | **High (Fixed)** | Routed `GOOGLE_CALENDAR` & `MICROSOFT_CALENDAR` to `testExternalConnector` (`adapters[provider].testConnection`). |
| `apps/api/src/modules/meetings/meetings.routes.ts:104-168` (`POST /api/v1/meetings`) | Relies on caller passing optional `externalEventId` rather than invoking `googleCalendarAdapter.createCalendarEvent()` or `microsoftCalendarAdapter.createCalendarEvent()`. | **Medium** | When workspace has a `CONNECTED` `GOOGLE_CALENDAR` or `MICROSOFT_CALENDAR`, automatically create the remote event using decrypted tokens and persist returned `externalEventId` & `meetingUrl`. |

---

## All 27 Registered Provider Adapters — Honest Reality Matrix

Evidence source: `packages/integrations/src/providers/tier-adapters.ts` (lines `86–901`), `gmail.ts` (`1–223`), `outlook.ts` (`1–173`).

| # | Provider Key | Tier | 1. Catalog | 2. Cred Vault | 3. Auth / Validation | 4. API Operations Implemented in Code | 5. Data Sync (`sync` endpoint) | 6. Webhook Parser | 7. Mock Tested | 8. Live Sandbox | Blocking Gaps / Missing Operations |
| :-: | :--- | :--- | :-: | :-: | :-: | :--- | :-: | :-: | :-: | :-: | :--- |
| 1 | `GMAIL` | T1 Email | Yes | Yes | OAuth2 PKCE + refresh (`gmail.ts:9-82`) | `testConnection`, `listMessages` (`gmail.ts:159-223`), `sendMessage` helper (`gmail.ts:136-157`) | Yes (messages) | `defaultWebhookParser` (`'email'`) | Yes (`Prompt 2`) | **No** | **`sendGmailMessage` not wired into `BaseChannelAdapter` runtime dispatch** |
| 2 | `OUTLOOK` | T1 Email | Yes | Yes | OAuth2 PKCE + refresh (`outlook.ts:5-82`) | `testConnection`, `listMessages` (`outlook.ts:116-150`), `sendMessage` helper (`outlook.ts:152-173`) | Yes (messages) | `defaultWebhookParser` (`'email'`) | Yes (`Prompt 2`) | **No** | **`sendOutlookMessage` not wired into `BaseChannelAdapter` runtime dispatch** |
| 3 | `SMARTLEAD` | T1 Email | Yes | Yes | API key query (`reqFields(['apiKey'])`) | `testConnection`, `listCampaigns`, `listMailboxes` (`110-153`) | Partial (resources UI; no `listMessages` sync) | `defaultWebhookParser` (`'email'`) | Yes | **No** | Missing `listMessages()`, outbound reply send |
| 4 | `INSTANTLY` | T1 Email | Yes | Yes | Bearer API key (`155-214`) | `testConnection`, `listCampaigns`, `listMailboxes`, `listMessages` | Yes (messages) | `defaultWebhookParser` (`'email'`) | Yes (`Prompt 2`) | **No** | Missing outbound `sendMessage()` via Instantly reply API |
| 5 | `LEMLIST` | T1 Email | Yes | Yes | Basic API key (`216-247`) | `testConnection`, `listCampaigns` | Partial (campaigns read only) | `defaultWebhookParser` (`'email'`) | Yes | **No** | Missing `listMailboxes`, `listMessages`, `sendMessage` |
| 6 | `EMAIL_BISON` | T1 Email | Yes | Yes | Bearer API key (`249-318`) | `testConnection`, `listCampaigns`, `listMailboxes`, `listMessages` | Yes (messages) | `defaultWebhookParser` (`'email'`) | Yes | **No** | Not listed in `channelAdapters.email`; missing `sendMessage` |
| 7 | `PLUSVIBE` | T1 Email | Yes | Yes | Dual `x-api-key`/Bearer (`320-351`) | `testConnection`, `listCampaigns` | Partial (campaigns read only) | `defaultWebhookParser` (`'email'`) | Yes | **No** | Not in `channelAdapters.email`; missing `listMailboxes`, `listMessages`, `sendMessage` |
| 8 | `HEYREACH` | T2 LinkedIn | Yes | Yes | `X-API-KEY` header (`357-388`) | `testConnection`, `listCampaigns` | Partial (campaigns only) | `defaultWebhookParser` (`'linkedin'`) | Yes | **No** | Missing LinkedIn inbox sync & outbound API send; not in `channelAdapters.linkedin` |
| 9 | `EXPANDI` | T2 LinkedIn | Yes | Yes | Bearer + optional `baseUrl` (`390-407`) | `testConnection` only | **No** | `defaultWebhookParser` (`'linkedin'`) | Yes | **No** | Missing `listCampaigns`, `listMessages`, `sendMessage` |
| 10 | `AIMFOX` | T2 LinkedIn | Yes | Yes | Bearer API key (`409-425`) | `testConnection` only | **No** | `defaultWebhookParser` (`'linkedin'`) | Yes | **No** | Missing `listCampaigns`, `listMessages`, `sendMessage` |
| 11 | `GETSALES` | T2 LinkedIn | Yes | Yes | Bearer + optional `baseUrl` (`427-444`) | `testConnection` only | **No** | `defaultWebhookParser` (`'linkedin'`) | Yes | **No** | Missing `listCampaigns`, `listMessages`, `sendMessage` |
| 12 | `LINKEDIN_PARTNER` | T2 LinkedIn | Yes | Vault | Always invalid pending Partner OAuth (`856-871`) | `testConnection` returns policy block | **No** | **No** | Yes | **No** | **Blocked by Policy / Official LinkedIn Partner OAuth approval** |
| 13 | `HUBSPOT` | T3 CRM | Yes | Yes | Bearer API key (`450-507`) | `testConnection`, `listContacts`, `upsertContact` | Yes (contacts) | **No** | Yes | **No** | `upsertContact` always POSTs `/contacts` (409 conflict on existing email instead of search/PATCH); no deals sync; no webhooks |
| 14 | `SALESFORCE` | T3 CRM | Yes | Yes | `accessToken` + `baseUrl` (`509-525`) | `testConnection` only (`/services/data/v60.0/limits`) | **No** | **No** | Yes | **No** | Missing OAuth refresh, `listContacts`, `upsertContact`, deals |
| 15 | `PIPEDRIVE` | T3 CRM | Yes | Yes | API token query (`527-557`) | `testConnection`, `listContacts` | Yes (contacts) | **No** | Yes | **No** | Missing `upsertContact`, deals sync, webhooks |
| 16 | `CLOSE` | T3 CRM | Yes | Yes | Basic API key (`559-590`) | `testConnection`, `listContacts` | Yes (contacts) | **No** | Yes | **No** | Missing `upsertContact`, leads/opportunities sync |
| 17 | `ATTIO` | T3 CRM | Yes | Yes | Bearer API key (`592-607`) | `testConnection` only (`/v2/self`) | **No** | **No** | Yes | **No** | Missing `listContacts`, `upsertContact`, deals |
| 18 | `GOHIGHLEVEL` | T3 CRM | Yes | Yes | Bearer + `Version` header (`609-627`) | `testConnection` only | **No** | **No** | Yes | **No** | Missing `listContacts`, `upsertContact`, opportunities |
| 19 | `GOOGLE_CALENDAR` | T4 Cal | Yes | Yes | OAuth2 PKCE + `accessToken` (`633-687`) | `testConnection`, `listAvailability` (`freeBusy`), `createCalendarEvent` | Partial (`sync` route doesn't persist calendar events; `meetings.routes` doesn't auto-call) | **No** | Yes | **No** | OAuth scope in `GMAIL_SCOPES` lacks `calendar.events` when connecting standalone (`gmail.ts:3-7`); `meetings` route not wired to auto-book |
| 20 | `MICROSOFT_CALENDAR` | T4 Cal | Yes | Yes | OAuth2 PKCE + `accessToken` (`689-724`) | `testConnection`, `createCalendarEvent` | Partial (not auto-called from `POST /meetings`) | **No** | Yes | **No** | Missing `listAvailability` (`getSchedule`); `OUTLOOK_SCOPES` omits `Calendars.ReadWrite` (`outlook.ts:3`) |
| 21 | `CALENDLY` | T4 Cal | Yes | Yes | Bearer API key (`726-742`) | `testConnection` only (`/users/me`) | **No** | `defaultWebhookParser` (`'webhook'`) | Yes | **No** | Missing event types / scheduled events polling sync |
| 22 | `CAL_COM` | T4 Cal | Yes | Yes | `apiKey` query (`744-760`) | `testConnection` only (`/v1/me`) | **No** | `defaultWebhookParser` (`'webhook'`) | Yes | **No** | Missing booking creation / availability endpoint calls |
| 23 | `SLACK` | T4 Comm | Yes | Yes | `botToken`/`accessToken` (`762-780` + `connectors.ts:32-48`) | `testConnection`, `postSlackNotification()` helper | **No** | **No** | Yes | **No** | `postSlackNotification` not wired automatically into `ApprovalRequest` or `escalate` events; no interactive approval blocks |
| 24 | `FIRECRAWL` | T5 Ops | Yes | Yes | Bearer API key (`786-801`) | `testConnection` only (`/v1/team/credit-usage`) | **No** | **No** | Yes | **No** | Knowledge `extract-url` uses direct `fetch` instead of delegating JS-rendered sites to Firecrawl |
| 25 | `N8N` | T5 Ops | Yes | Yes | `baseUrl` + `X-N8N-API-KEY` (`803-819`) | `testConnection` only | **No** | **No** | Yes | **No** | Missing workflow trigger / webhook dispatch action from Neqtra automation nodes |
| 26 | `WHATSAPP_BUSINESS` | T5 Msg | Yes | Yes | Bearer `accessToken` + `phoneNumberId` (`821-837`) | `testConnection` only (Meta Cloud Graph) | **No** | `defaultWebhookParser` (`'whatsapp'`) | Yes | **No** | Missing outbound WhatsApp Cloud `/messages` send |
| 27 | `AIRSCALE` | T5 Data | Yes | Yes | Bearer API key (`839-854`) | `testConnection` only (`/v1/credits`) | **No** | **No** | Yes | **No** | Missing lead enrichment invocation from CRM Leads UI/API |

---

## Transport Resilience Notes (`packages/integrations/src/core/http.ts`)

- **Confirmed Working in Unit Mock Test (`continuation-80pct.test.ts` Prompt 2):** `resilientFetch()` implements per-provider in-process sliding-window rate guard (`enforceProviderRateLimit`, default 25 req/10s), `AbortSignal.timeout(10_000)`, `Retry-After` header parsing, and exponential backoff retries (`maxRetries = 2`) on HTTP `429` / `5xx`.
- **Limitation:** Rate bucket (`providerBuckets` `Map`) is per-Node-process memory — not shared across horizontal instances.
