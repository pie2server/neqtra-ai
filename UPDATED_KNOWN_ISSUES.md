# UPDATED KNOWN ISSUES & REMAINING LIMITATIONS — NEQTRA AI

**Updated:** 2026-12-12 (Post Distributed Infrastructure & Webhook Security Completion)

---

## 1. Issues Resolved in This Phase

1. **Multi-Instance Background Execution (Resolved — Verified Locally)**
   - Replaced single-node-only coordination with BullMQ queues (`neqtra-workflows`, `neqtra-sequences`), standalone OS worker entrypoint (`apps/api/src/worker.ts`), Redis Lua distributed provider rate limiting (`apps/api/src/lib/redis-rate-limit.ts`), and Redis Pub/Sub SSE broadcasting (`apps/api/src/lib/realtime.ts`) while keeping PostgreSQL atomic claim & stalled-execution recovery as durable fallback.
2. **UTC-Only Business Hours (Resolved — Verified Across DST & Half-Hour Offsets)**
   - Added IANA timezone validation and DST/weekend-safe local business-hour calculation (`apps/api/src/lib/timezone.ts`) integrated into workspace validation, BullMQ workflow delays, sequence scheduling, and AI agent working-hours enforcement while keeping UTC DB persistence.
3. **Shared Global Inbound Webhook Secret (Resolved — Verified Across Multi-Scheme Signatures)**
   - Replaced `INBOUND_WEBHOOK_SECRET || JWT_SECRET` with per-integration AES-256-GCM encrypted secrets (`encryptedWebhookSecret`, `webhookSecretVersion`, `webhookSecretRotatedAt`), explicit `:integrationId` routing, wire-byte raw-body verification (`neqtra-v1`, `slack-v0`, `hubspot-v3`, `hubspot-sha256`, `hmac-sha256`), 5-minute replay protection, workspace mismatch blocking (`403 WEBHOOK_WORKSPACE_MISMATCH`), and `POST /api/v1/integrations/:id/rotate-webhook-secret`.

---

## 2. Remaining Open Issues & Functional Gaps

1. **Live Third-Party Provider & Payment Sandboxes (Unverified Externally)**
   - No live third-party vendor OAuth tokens, sandbox APIs (Gmail, Outlook, Smartlead, Instantly, Lemlist, CRM, LinkedIn, Slack, Firecrawl, n8n), live Stripe/Razorpay webhooks, or live LLM API calls were executed during this phase; verification covered HTTP routing, database persistence, signature math, Redis/BullMQ queues, and mocked HTTP transports.
2. **Incomplete Outbound Channel Send Implementations**
   - Real outbound send logic targets supported Tier-1 email providers; other catalogued integrations (such as Tier-2 LinkedIn platforms or CRM connectors without outbound messaging APIs) do not invent synthetic `SENT` statuses and remain unimplemented/blocked without provider support.
3. **Production Redis Eviction & Persistence Configuration**
   - Local tests ran against Docker `redis:7-alpine` (`127.0.0.1:6379`) without production hardening. Production deployments MUST configure Redis with `maxmemory-policy noeviction`, AOF persistence (`appendonly yes`), TLS (`rediss://`), and authentication (Redis ACLs/password), or BullMQ lock/metadata eviction will corrupt queue state.
4. **Frontend Production Bundle Size Warning**
   - `vite build` builds cleanly (`2,118 modules`) but emits `dist/assets/index-C7EXdS3Z.js` (`1,357.47 kB` minified / `345.94 kB` gzip), above Vite's `500 kB` chunk threshold due to missing route-level `React.lazy()` code splitting.
5. **UI Builder Node Placement Overlap (`KNOWN_ISSUES.md`)**
   - Earlier browser QA flagged default node placement overlap in `AutomationPage.tsx` when adding a 5th node before dragging or clicking auto-arrange (no frontend code edits were made to `AutomationPage.tsx` in this backend phase).
6. **Package-Level Test Script Coverage**
   - `npm run test` runs `vitest run` inside `@neqtra/api` (`12 files, 59 tests`). `@neqtra/web`, `@neqtra/integrations`, and `@neqtra/ai-engine` currently do not define standalone Vitest unit suites (covered via TypeScript compilation and API integration tests).
7. **Uncommitted Multi-Phase Working Tree**
   - All changes across repository restoration, Stages 1–6 verification, continuation work, P0 remediation, and distributed infrastructure remain uncommitted in the working tree awaiting explicit user authorization for Git review/commit.
