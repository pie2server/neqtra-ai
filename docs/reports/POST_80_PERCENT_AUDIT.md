# NEQTRA AI — POST-80% INDEPENDENT ENGINEERING AUDIT

> **Audit Date:** 2026-12-12  
> **Scope:** Audits 1–6 across repository health, 27 provider integration adapters, multi-tenant workspace/organization isolation, AI agent incoming-message lifecycle, background worker durability/concurrency, and 12 authenticated frontend routes (desktop `1280×800` & mobile `390×844`).  
> **Stance:** Independent verification against actual source files, PostgreSQL 16 schema/migrations, freshly executed builds/tests, and live browser inspection. No external vendor sandboxes (OAuth, CRMs, live LLM keys, Stripe/Razorpay live endpoints) were available or invoked.

---

## Executive Summary

Previous reporting claimed **80.1% functional completion**. Independent verification confirms that Neqtra AI possesses a remarkably substantial, type-safe TypeScript/React/Express/Prisma platform with real PostgreSQL persistence, AES-256-GCM encrypted credentials, multi-workspace isolation (after targeted audit fixes), an end-to-end AI sales lifecycle pipeline, DAG workflows, and 12 responsive authenticated dashboard views.

However, independent inspection uncovered **multiple critical production gaps** previously understated or obscured by local test stubs:

1. **Critical — Outbound Channel Delivery Stubbed (`apps/api/src/lib/adapters.ts:129-165`):** `BaseChannelAdapter.sendMessage()` checks whether a PostgreSQL `Integration` row has `status: 'CONNECTED'`, then returns a synthetic success (`{ delivered: true, providerName: status.provider, externalMessageId: 'ext_' + req.idempotencyKey, deliveryStatus: 'SENT' }`) **without invoking `sendGmailMessage`, `sendOutlookMessage`, or any vendor API**.
2. **High (Fixed During Audit) — Intra-Organization Cross-Workspace IDOR Gaps:** Over 35 `:id` REST endpoints across `leads.routes.ts`, `contacts.routes.ts`, `inbox.routes.ts`, `knowledge.routes.ts`, `meetings.routes.ts`, `pipelines.routes.ts`, `webhooks.routes.ts`, `workflows.routes.ts`, `integrations.routes.ts`, and `ai.routes.ts` previously filtered by `organizationId` without checking active `req.tenant!.workspaceId`. All identified `:id` endpoints were patched and verified (`404 Not Found`) via `apps/api/src/audit-verification.test.ts`.
3. **High (Fixed During Audit) — Concurrent Worker Double-Send Race Condition (`apps/api/src/workers/scheduler.ts:225-228`):** `WorkflowEnrollment` optimistic claim checked `{ id, status: 'ACTIVE', currentStep }` without checking `nextRunAt: { lte: now }`. Racing two `runWorkerRecoveryTick()` calls against one due enrollment processed Step 1 **twice** (`expected 1, got 2`) until patched with `nextRunAt: { lte: now }` during this audit.
4. **High (Fixed During Audit) — Broken Google Calendar OAuth Callback Test (`apps/api/src/modules/integrations/integrations.routes.ts:164-167`):** `GET /:provider/callback` dispatched `GOOGLE_CALENDAR` into `testOutlookConnection(accessToken)` instead of `testExternalConnector`. Patched during this audit.
5. **Critical / High Open Architectural Risks:**
   - **No Redis/BullMQ:** Background execution runs via in-process `setInterval` (`startDurableWorker`, 30s) polling PostgreSQL. Horizontal scaling relies solely on per-row `updateMany` optimistic claims without `FOR UPDATE SKIP LOCKED` or distributed locks, and `FAILED_DELIVERY` sequence steps never auto-retry (`apps/api/src/workers/scheduler.ts:246-263`).
   - **AI Usage Does Not Decrement Billing Credits:** `recordAIUsage()` (`apps/api/src/modules/ai/ai.runtime.ts:151-185`) writes `AIUsageRecord` telemetry and `enforceAIUsageBudget()` checks USD spend limits, but `Subscription.creditsRemaining` is never decremented during AI requests.
   - **Webhook Security Hardening Gaps:** `POST /api/v1/integrations/inbound/:provider` (`integrations.routes.ts:251`) verifies signatures against one global secret (`process.env.INBOUND_WEBHOOK_SECRET || env.JWT_SECRET`), and `billing.routes.ts:193,234` fall back to hardcoded test secrets (`whsec_test_stripe_secret`, `whsec_test_razorpay_secret`) and hash `JSON.stringify(req.body)` instead of raw HTTP request bytes.
   - **Adapter Coverage Asymmetry:** Only `GMAIL` and `OUTLOOK` have full OAuth PKCE + list/send helpers; 20 of 27 adapters have `testConnection` (several without `listMessages`, `upsertContact`, or webhook parsers), and `LINKEDIN_PARTNER` intentionally blocks credentials pending Partner OAuth (`packages/integrations/src/providers/tier-adapters.ts:856-871`).

---

## Companion Reports Index

| Report | Scope Covered |
| :--- | :--- |
| [VERIFIED_FEATURES.md](../../VERIFIED_FEATURES.md) | Audit 4 & 6 feature-by-feature verification across Backend, AI Engine, Database, and Frontend |
| [INTEGRATION_REALITY_MATRIX.md](./INTEGRATION_REALITY_MATRIX.md) | Audit 2 honest 8-stage classification of all 27 adapters + channel dispatch gap analysis |
| [MULTITENANT_SECURITY_AUDIT.md](./MULTITENANT_SECURITY_AUDIT.md) | Audit 3 cross-org, cross-workspace, API Key/MCP, webhook, and billing security findings |
| [WORKER_RELIABILITY_AUDIT.md](./WORKER_RELIABILITY_AUDIT.md) | Audit 5 concurrency race fix, atomic claims, crash recovery, stop rules, and multi-instance risks |
| [FINAL_BUILD_TEST_RESULTS.md](./FINAL_BUILD_TEST_RESULTS.md) | Audit 1 & 6 exact command outputs (`build`, `typecheck`, `validate`, `migrate status`, `vitest`, browser QA) |
| [NEXT_DEVELOPMENT_BACKLOG.md](../../NEXT_DEVELOPMENT_BACKLOG.md) | Prioritized remediation roadmap (`P0`–`P3`) with exact files, routes, and acceptance criteria |

---

## Isolated Defects Fixed During This Audit

| File Path | Function / Route | Evidence Before Fix | Fix Applied & Re-Verified | Severity |
| :--- | :--- | :--- | :--- | :--- |
| `apps/api/src/workers/scheduler.ts:225-228` | `runWorkerRecoveryTick()` (`WorkflowEnrollment` claim) | Concurrent `Promise.all([runWorkerRecoveryTick(), runWorkerRecoveryTick()])` returned `processedSequenceSteps = 2` for 1 due row | Added `nextRunAt: { lte: now }` inside `updateMany` `where` clause; verified `1 + 0 = 1` in `audit-verification.test.ts` | High |
| `apps/api/src/modules/integrations/integrations.routes.ts:164-168` | `GET /api/v1/integrations/:provider/callback` | `GOOGLE_CALENDAR` fell into `else` calling `testOutlookConnection(accessToken)` | Dispatched `OUTLOOK` explicitly and routed `GOOGLE_CALENDAR` / `MICROSOFT_CALENDAR` to `testExternalConnector`; verified by `tsc --noEmit` | High |
| `apps/api/src/modules/leads/leads.routes.ts` (`619, 667, 783, 827`) & `contacts.routes.ts` (`261, 301, 347`) & `inbox.routes.ts` (`289, 385, 528, 588, 674`) & `knowledge.routes.ts` (`97`) & `meetings.routes.ts` (`194, 218, 250`) & `pipelines.routes.ts` (`154`) & `webhooks.routes.ts` (`102, 125, 189, 209`) & `workflows.routes.ts` (`179, 205, 226, 279, 326, 464, 629, 660, 679, 723, 765, 832`) & `integrations.routes.ts` (`425, 560, 634, 855, 870, 928, 964, 1009`) & `ai.routes.ts` (`449, 476, 586, 616, 792, 824, 848, 873, 959, 979, 1085, 1119, 1406, 1508, 1603`) | Parameterized `:id` routes when `X-Workspace-Id` is active | Previously checked `organizationId` only, allowing Workspace B to read/mutate Workspace A IDs within same org | Added `...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {})` (and `endpoint: { workspaceId }` on `WebhookDelivery`); verified `404` across all tested resources in `audit-verification.test.ts` | High |
| `apps/web/src/pages/app/AutomationPage.tsx:360+` | `addNodeToCanvas()` | Adding multiple nodes stacked overlapping coordinates | Scanned `240×126` grid slots against existing nodes; verified in Playwright (`crm_add_note_2` at `(504, 24)` vs `trigger_1` at `(80, 100)`, `nodeOverlap=false`) + `Save Draft` `200 OK` | Medium |

---

## Three Required Independent Assessments

### Methodology

The platform was divided into **18 weighted capability domains** (derived from `FUNCTIONAL_COMPLETION_MATRIX.md` and the 6 audit scopes). Each domain received:
1. **Implemented Score (`0–100%`)**: Whether real database models, validated backend endpoints, UI controls, error handling, and real business logic exist (penalizing stubbed transport paths such as `BaseChannelAdapter`, absent sync/send operations in adapters, missing credit deductions, and absent multi-instance locks).
2. **Independently Verified Score (`0–100%`)**: Portion of domain functionality exercised end-to-end **after the final code edit** via Vitest against PostgreSQL 16 + Express `supertest`, TypeScript build, and Chromium browser testing — **explicitly discounting** vendor capabilities that only run against local mocks or require external live vendor credentials (`0%` external sandbox verification).

| # | Domain | Weight | Implemented % | Independently Verified % | Verification Evidence Basis |
| :-: | :--- | :-: | :-: | :-: | :--- |
| 1 | Public Website | 4% | 85% | 55% | Built/typechecked in `@neqtra/web`; earlier Playwright visual check, not re-clicked in Audit 6 |
| 2 | Authentication & Sessions | 7% | 95% | 90% | `stage1.test.ts` (8 tests) + browser login `demo@neqtra.local` verified |
| 3 | Organizations & Workspaces | 6% | 92% | 85% | `stage1.test.ts` + `audit-verification.test.ts` multi-workspace switch/create |
| 4 | RBAC & Access Control | 5% | 90% | 85% | `stage1.test.ts` VIEWER block + `audit-verification.test.ts` cross-tenant `403`/`404` |
| 5 | App Shell & Dashboard | 5% | 90% | 85% | Browser desktop (`1280×800`) + mobile drawer (`390×844`) zero console/API errors |
| 6 | Unified Inbox | 8% | 78% | 65% | Backend CRUD/threads/notes/assignment tested (`stage3` + browser modal), outbound send uses stubbed `BaseChannelAdapter` |
| 7 | Leads & CRM Pipelines | 7% | 92% | 85% | `stage2.test.ts` (6 tests) + `audit-verification.test.ts` + `/app/leads` & `/app/contacts` UI |
| 8 | AI Agents & Safety Engine | 10% | 82% | 65% | `stage3.test.ts` + `continuation-80pct.test.ts` Prompt 3 verify safety/RAG/classification/approvals using deterministic mock LLM transport; live OpenAI/Gemini/Anthropic APIs unverified; `creditsRemaining` not decremented |
| 9 | Knowledge Base & RAG | 5% | 85% | 75% | `stage3` + SSRF URL check + chunking/cosine-lexical ranking (`rag.ts`); local deterministic embeddings vs live OpenAI embeddings |
| 10 | Integrations (27 Adapters) | 10% | 48% | 28% | Registry, AES-256-GCM credentials, `resilientFetch` HTTP 429 retry tested with mock `fetch` (`Prompt 2`); outbound dispatch stubbed (`adapters.ts`), most CRM/LinkedIn lack sync/send, 0% live vendor sandbox verified |
| 11 | Meetings & Calendar | 5% | 72% | 58% | Local PostgreSQL slot availability/overlap/cancel/reschedule verified (`stage4`); `POST /meetings` does not auto-create Google/Outlook events |
| 12 | Follow-up Sequences | 5% | 78% | 70% | Stop-on-reply/opt-out/meeting, `FAILED_DELIVERY`, and concurrent claim verified (`audit-verification.test.ts`); `FollowUp` table unused; dispatch uses stubbed channel adapter |
| 13 | Visual Workflow Builder & Engine | 6% | 85% | 75% | `stage5.test.ts` (5 tests) + `AutomationPage` drag/add-node/Save Draft `200 OK` verified; no multi-node DAG failure compensation |
| 14 | Analytics & Saved Reports | 4% | 85% | 70% | `stage6.test.ts` + `/app/analytics` honest empty state (`$0`) verified |
| 15 | Billing, Plans & Credits | 5% | 65% | 45% | Stripe/Razorpay HMAC signature checks & idempotent webhooks (`stage6` + `Prompt 5`); fallback test secrets present; raw body bytes unused; credits not decremented by AI usage |
| 16 | External REST API & MCP | 4% | 88% | 82% | `external-mcp.test.ts` + `Prompt 5` + `audit-verification.test.ts` `ws1` key isolation verified |
| 17 | Super Admin Console | 2% | 85% | 70% | `admin-dashboard.test.ts` + `/auth/runtime` flag/quota sync verified |
| 18 | Background Workers & Locking | 2% | 60% | 55% | PostgreSQL `updateMany` atomic claims verified post-fix; no Redis/BullMQ, UTC-only business hours, no `FAILED_DELIVERY` auto-retry |

---

### A. Implemented Functionality Percentage: **79.3%**

Weighted average of **Implemented %** across all 18 capability domains (`∑(weight × implemented%) = 79.3%`). Almost all data models, UI workflows, CRUD APIs, safety pipelines, workflow DAG execution, and encrypted storage layers are genuinely built, but real external transport (`BaseChannelAdapter`), deep Tier 2–5 adapter operations, billing raw-body/credit deduction, and distributed worker locking account for the remaining ~20.7%.

### B. Independently Verified Functionality Percentage: **65.5%**

Weighted average of **Independently Verified %** across all 18 capability domains (`∑(weight × verified%) = 65.5%`).
- **PostgreSQL + Express HTTP + Real Browser Verified:** ~**49.5%** (Auth, Orgs/Workspaces, RBAC, Leads, Contacts, Inbox threads, Workflows, Approvals, Meetings DB slots, External REST/MCP, Super Admin, 12 authenticated UI routes).
- **Verified with Deterministic Mocks / Local Stubs Only:** ~**16.0%** (AI lifecycle with mock transport, `resilientFetch` retry with mocked `fetch`, `BaseChannelAdapter` synthetic channel send, Stripe/Razorpay webhook signatures using test payloads).
- **Verified Against Live External Third-Party Sandboxes:** **0.0%** (No live Google/Microsoft OAuth apps, OpenAI/Gemini/Anthropic keys, CRM portals, or Stripe/Razorpay sandboxes were connected during this audit).

### C. Production Readiness Assessment: **NOT PRODUCTION-READY (Staging / Internal Pilot Only)**

While core tenant isolation (`org` + patched `:id` `workspaceId`), Zod validation, AES-256-GCM encryption, and Vite/TSC builds are solid, deploying directly to external paying customers is **blocked** until all `P0` items in [NEXT_DEVELOPMENT_BACKLOG.md](../../NEXT_DEVELOPMENT_BACKLOG.md) are completed:
1. Replace `BaseChannelAdapter.sendMessage()` synthetic return (`apps/api/src/lib/adapters.ts:129-165`) with real decrypted OAuth/SMTP/provider API dispatch + token refresh.
2. Remove hardcoded webhook fallback secrets in `billing.routes.ts:193,234` and use raw request body buffers for Stripe/Razorpay verification + per-integration inbound webhook secrets.
3. Decrement `Subscription.creditsRemaining` transactionally alongside AI usage metering and prevent non-positive balances.
4. Upgrade background workers from single-instance `setInterval` (`scheduler.ts`) to BullMQ/Redis (or PostgreSQL `FOR UPDATE SKIP LOCKED`) with timezone-aware business hours and exponential backoff retries on `FAILED_DELIVERY`.
5. Run staging smoke tests against real provider sandboxes (`GMAIL`, `OUTLOOK`, `GOOGLE_CALENDAR`, `HUBSPOT`, `STRIPE`, and at least 2 live LLM providers).
