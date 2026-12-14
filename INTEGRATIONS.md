# INTEGRATIONS.md — Provider Catalog, Credentials & Honest Connection States

Provider definitions live in `packages/integrations/src/core/catalog.ts` (`PROVIDER_CATALOG`), backed by runtime encrypted storage (`IntegrationConnection` / `IntegrationCredential`, AES-256-GCM) and the UI in `IntegrationsHubPage.tsx` and `MailboxesPage.tsx`.

**Core Guarantee**: Disconnected integrations always show `"Not set up"` / `"NONE CONNECTED"` or `DISCONNECTED` / `ERROR` — OAuth exchanges and vendor API calls are never mocked.

---

## 1. Full 23-Provider Catalog Inventory

### Email & Outbound Sequencers (`Outbound tools` / `Mailboxes`)
| Provider Key | Name | Auth Method | Required Env Vars / Credentials | Implementation Status |
| :--- | :--- | :--- | :--- | :--- |
| `GMAIL` | Gmail / Google Workspace | `oauth2` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Backend OAuth/adapter wired; requires Google Cloud OAuth credentials |
| `OUTLOOK` | Outlook / Microsoft 365 | `oauth2` | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI` | Backend OAuth/adapter wired; requires Entra ID credentials |
| `SMARTLEAD` | Smartlead | `api_key` | Workspace API key (`apiKey`) | Catalog + encrypted credential save/test + UI picker wired |
| `INSTANTLY` | Instantly | `api_key` | Workspace API key (`apiKey`) | Catalog + encrypted credential save/test + UI picker wired |
| `LEMLIST` | Lemlist | `api_key` | Workspace API key (`apiKey`) | Catalog + encrypted credential save/test + UI picker wired |
| `EMAIL_BISON` | Email Bison | `api_key` | Workspace API token (`apiKey`) | Added to `PROVIDER_CATALOG`, `MailboxesPage`, and `IntegrationsHubPage` picker; live vendor polling adapter pending vendor API testing |
| `PLUSVIBE` | PlusVibe | `api_key` | Workspace API key (`apiKey`) | Added to `PROVIDER_CATALOG`, `MailboxesPage`, and `IntegrationsHubPage` picker; live vendor polling adapter pending vendor API testing |

### LinkedIn Partner Tools (`Outbound tools` / `Mailboxes -> LinkedIn`)
| Provider Key | Name | Auth Method | Required Credentials | Implementation Status |
| :--- | :--- | :--- | :--- | :--- |
| `HEYREACH` | HeyReach | `api_key` | Workspace API key (`apiKey`) | Catalog, custom SVG icon, `MailboxesPage` filter & `IntegrationsHubPage` picker wired; live vendor sync pending external test account |
| `EXPANDI` | Expandi | `api_key` | Workspace API key / webhook | Catalog, custom SVG icon, `MailboxesPage` filter & `IntegrationsHubPage` picker wired; live vendor sync pending external test account |
| `AIMFOX` | Aimfox | `api_key` | Workspace API key (`apiKey`) | Catalog, custom SVG icon, `MailboxesPage` filter & `IntegrationsHubPage` picker wired; live vendor sync pending external test account |
| `GETSALES` | GetSales.io | `api_key` | Workspace API token (`apiKey`) | Catalog, custom SVG icon, `MailboxesPage` filter & `IntegrationsHubPage` picker wired; live vendor sync pending external test account |

### Calendars (`Calendar`)
| Provider Key | Name | Auth Method | Required Env Vars / Credentials | Implementation Status |
| :--- | :--- | :--- | :--- | :--- |
| `GOOGLE_CALENDAR` | Google Calendar | `oauth2` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Catalog + OAuth UI + Meeting booking endpoints wired; requires Google OAuth app |
| `OUTLOOK_CALENDAR` | Outlook Calendar | `oauth2` | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Catalog + OAuth UI + Meeting booking endpoints wired; requires Microsoft Entra app |
| `CALENDLY` | Calendly | `api_key` | Personal Access Token | Catalog + encrypted credential form wired |
| `CAL_COM` | Cal.com | `api_key` | Cal.com API key | Catalog + encrypted credential form wired |

### CRMs (`CRMs`)
| Provider Key | Name | Auth Method | Required Credentials | Implementation Status |
| :--- | :--- | :--- | :--- | :--- |
| `HUBSPOT` | HubSpot | `oauth2` / app | HubSpot OAuth client env vars | Catalog + picker wired; live OAuth requires app credentials |
| `SALESFORCE` | Salesforce | `oauth2` | Salesforce Connected App env vars | Catalog + picker wired; live OAuth requires app credentials |
| `PIPEDRIVE` | Pipedrive | `oauth2` | Pipedrive OAuth env vars | Catalog + picker wired; live OAuth requires app credentials |
| `GOHIGHLEVEL` | GoHighLevel CRM | `api_key` | Private Integration token + Location ID | Added to `PROVIDER_CATALOG`, custom icon & CRM picker; live field push pending external GHL token |
| `CLOSE` | Close CRM | `api_key` | Close API key | Added to `PROVIDER_CATALOG`, custom icon & CRM picker; live sync pending external Close key |
| `ATTIO` | Attio CRM | `api_key` | Attio Workspace Access Token | Added to `PROVIDER_CATALOG`, custom icon & CRM picker; live sync pending external Attio token |

### Messaging, Automation, Enrichment & Webhooks
| Provider Key | Name | Auth Method | Required Env Vars / Credentials | Implementation Status |
| :--- | :--- | :--- | :--- | :--- |
| `SLACK` | Slack | `oauth2` | Slack App OAuth client credentials | Live OAuth requires Slack App credentials (`slack.com` external boundary) |
| `WHATSAPP` | WhatsApp Business | `api_key` | Cloud API access token & `phoneNumberId` | Catalog & form wired; pending Meta Cloud API token |
| `N8N` | n8n Automation | `api_key` | `N8N_BASE_URL`, `N8N_API_KEY` | Catalog + workflow node trigger + env var support |
| `FIRECRAWL` | Firecrawl | `api_key` | Firecrawl API key | Added to `PROVIDER_CATALOG`, `Automation` tab & custom SVG; live scrape worker pending key |
| `AIRSCALE` | Airscale | `api_key` | Airscale API key | Added to `PROVIDER_CATALOG`, `Automation` tab & custom SVG; live enrichment lookup pending key |
| `WEBHOOK` | Signed Webhooks | `webhook_secret` | Endpoint HTTPS URL | Fully operational HMAC-SHA256 signed event delivery |

---

## 2. LLM & Payment Providers

- **LLMs (`@neqtra/ai-engine`)**: Supports `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`, plus per-organization BYOK encrypted keys via `/app/settings` -> `LLM / BYOK`.
- **Payments (`@neqtra/api`)**: Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) and Razorpay (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) — live checkout requires configuring keys; never simulated.
