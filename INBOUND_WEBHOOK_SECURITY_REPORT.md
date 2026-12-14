# NEQTRA AI — INBOUND WEBHOOK SECURITY REPORT

> **Date:** 2026-12-12  
> **Scope:** Replacement of shared `INBOUND_WEBHOOK_SECRET || JWT_SECRET` with encrypted per-integration webhook secrets, raw-body signature validation, multi-scheme provider verification, secret rotation, replay protection, and strict workspace isolation.

---

## 1. Security Remediation Summary

| Previous Weakness | Fix Applied | Location |
| :--- | :--- | :--- |
| Global shared `INBOUND_WEBHOOK_SECRET \|\| env.JWT_SECRET` | Removed completely. Inbound webhooks now authenticate exclusively against the target `Integration.encryptedWebhookSecret`, keeping `JWT_SECRET` strictly separated for user auth tokens. | `apps/api/src/modules/integrations/integrations.routes.ts` (`handleInboundIntegrationWebhook`) |
| Signatures computed over `JSON.stringify(req.body)` | Verified strictly over `req.rawBody` (`Buffer` of wire HTTP bytes preserved by `express.json({ verify })` in `apps/api/src/app.ts`). | `integrations.routes.ts`, `packages/integrations/src/core/types.ts` |
| Missing secret generation / rotation lifecycle | Auto-generates unique `whsec_in_<48-hex>` encrypted with AES-256-GCM on integration creation (OAuth & API connect), strips `encryptedWebhookSecret` from all read endpoints, and exposes `POST /api/v1/integrations/:id/rotate-webhook-secret`. | `packages/database/prisma/migrations/20261212190000_integration_webhook_secret/migration.sql`, `integrations.routes.ts` |
| Body/query `workspaceId` trusted unvalidated | Derives `workspaceId` & `organizationId` authoritatively from the authenticated `Integration` record; rejects mismatched `X-Workspace-Id` / query / payload `workspaceId` with `403 WEBHOOK_WORKSPACE_MISMATCH`. | `integrations.routes.ts` |
| Global `WebhookEvent.idempotencyKey` collision risk | Keys deduplication as `${integration.id}:${rawIdempotencyKey}` and catches concurrent PostgreSQL `P2002` races to return idempotent `200 { duplicate: true }`. | `integrations.routes.ts` |

---

## 2. Supported Provider Signature Schemes (`verifyProviderInboundWebhookSignature`)

Implemented in `packages/integrations/src/core/types.ts` using `crypto.timingSafeEqual` and 300-second replay window enforcement:

1. **`neqtra-v1` (`X-Neqtra-Signature: t=<unix>,v1=<hex>`):** Standard replay-protected HMAC-SHA256 `${ts}.${rawBody}`.
2. **`slack-v0` (`SLACK`):** `X-Slack-Signature: v0=<hex>` + `X-Slack-Request-Timestamp` checking `v0:${ts}:${rawBody}` within 5-minute window.
3. **`hubspot-v3` & `hubspot-sha256` (`HUBSPOT`):** `X-HubSpot-Signature-v3` (base64 HMAC-SHA256 with `X-HubSpot-Request-Timestamp`) or legacy SHA-256 `X-HubSpot-Signature`.
4. **`hmac-sha256` (`X-Hub-Signature-256`, `X-Webhook-Signature`, `X-Signature-256`):** Meta/WhatsApp `sha256=<hex>` raw-body HMAC verification with optional `X-Webhook-Timestamp` replay check.

---

## 3. Canonical Webhook Routes

- **Preferred:** `POST /api/v1/integrations/inbound/:provider/:integrationId`
- **Header/Query Variant:** `POST /api/v1/integrations/inbound/:provider` (requires `X-Integration-Id` or `?integrationId=`; omitted returns `400 INTEGRATION_ID_REQUIRED`).
- **Rotation Endpoint:** `POST /api/v1/integrations/:id/rotate-webhook-secret` (`integrations:manage` permission + workspace-isolated `:id`).
