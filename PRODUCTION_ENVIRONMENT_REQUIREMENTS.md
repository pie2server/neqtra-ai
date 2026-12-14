# NEQTRA AI — PRODUCTION ENVIRONMENT REQUIREMENTS

> **Date:** 2026-12-12  
> Notice: Do not commit real secret values to source control. Provision via secret manager in staging/production.

---

## 1. Core Database, Auth & Encryption

| Variable | Requirement | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Disables test-only transport hooks and non-production CORS allowances |
| `DATABASE_URL` | PostgreSQL 16/17 connection string (TLS/SSL recommended) | Primary multi-tenant store (`@neqtra/database`) |
| `JWT_SECRET` | Random >= 32-char secret (must be unique per env) | Access JWT signing (strictly separate from inbound webhook secrets) |
| `JWT_REFRESH_SECRET` | Different random >= 32-char secret | Refresh token signing |
| `ENCRYPTION_KEY` | Exact 64-character hex key (32 bytes) | AES-256-GCM encryption for `IntegrationCredential`, `OAuthToken`, `Integration.encryptedWebhookSecret`, `WebhookEndpoint`, and `AIProvider` keys |
| `CORS_ORIGINS` | Comma-separated origin allowlist | Restricts browser CORS origins |
| `APP_URL`, `API_URL` | Public HTTPS URLs | Redirect URIs, billing return URLs, and generated inbound webhook URLs |

---

## 2. Distributed Redis, BullMQ & Worker Processes

| Variable | Requirement | Purpose |
| :--- | :--- | :--- |
| `REDIS_URL` | Managed Redis 7+ URL (`redis://` or `rediss://`) with **AOF / persistence enabled (`appendonly yes`)** & **`noeviction` policy** (`maxmemory-policy noeviction` required by BullMQ) | BullMQ queues (`neqtra-workflows`, `neqtra-sequences`), Redis Pub/Sub SSE bus, and distributed provider rate limits |
| `BULLMQ_PREFIX` | String prefix (default `neqtra`) | Isolates BullMQ keys cleanly per environment (staging vs prod) |
| `WORKER_ID` | Optional instance identifier | Distinguishes logs across worker replicas (`node apps/api/dist/worker.js`) |

---

## 3. Billing Providers (Fail Closed When Unset)

| Variable | Required When Using | Behavior When Unset |
| :--- | :--- | :--- |
| `STRIPE_SECRET_KEY` | Stripe Checkout sessions | `POST /api/v1/billing/checkout` returns `422 BILLING_PROVIDER_NOT_CONFIGURED` |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhooks (`whsec_...`) | `POST /api/v1/billing/webhooks/stripe` fails closed with `503 STRIPE_WEBHOOK_SECRET_MISSING` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay Checkout orders | `POST /api/v1/billing/checkout` returns `422` |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhooks | `POST /api/v1/billing/webhooks/razorpay` fails closed with `503 RAZORPAY_WEBHOOK_SECRET_MISSING` |

---

## 4. OAuth Integrations & External AI Providers

| Variables | Feature Enabled |
| :--- | :--- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Gmail & Google Calendar OAuth2 PKCE flows |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI` | Outlook & Microsoft 365 Calendar OAuth2 PKCE flows |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL` | Fallback platform LLM credentials when tenant workspace does not bring its own encrypted `AIProvider` key |
| `WHATSAPP_VERIFY_TOKEN` | Meta Cloud API webhook subscription verification challenge |
