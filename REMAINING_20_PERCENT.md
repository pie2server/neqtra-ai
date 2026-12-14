# REMAINING_20_PERCENT.md — Remaining Tasks Beyond 80% Baseline

This document itemizes the exact ~20% gap separating the current verified ~80% functional platform from full production parity across external integrations, distributed scaling, and extended API coverage.

---

## 1. External Provider Live Verification & Full Sync Loops (~10% of Remaining Gap)

1. **Supply Live Vendor Sandbox / Production Credentials** in server `.env`:
   - Email & Calendar OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`
   - Billing: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - Outbound & LinkedIn Partners: Smartlead, Instantly, Lemlist, Email Bison, PlusVibe, HeyReach, Expandi, Aimfox, GetSales test workspace keys
   - CRMs & Tools: HubSpot, Salesforce, Pipedrive, Close, Attio, GoHighLevel, Slack, Calendly, Cal.com, Firecrawl, Airscale keys
2. **Deep Two-Way CRM & Reply Polling Expansion**:
   - Wire `listMessages` & `listContacts` implementations for Tier 1–3 adapters that currently expose `testConnection` + `listCampaigns` + `parseWebhook` only (`LEMLIST` contacts/activities detail, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`, `ATTIO`, `GOHIGHLEVEL`, `SALESFORCE`).
   - Add automated background periodic polling schedule in `apps/api/src/workers/scheduler.ts` for `CONNECTED` integrations alongside inbound webhook ingestion.

---

## 2. Distributed Queue Infrastructure & Observability (~4%)

1. **Multi-Instance BullMQ / Redis Worker Activation**:
   - Current durable scheduler (`apps/api/src/workers/scheduler.ts`) runs cleanly against PostgreSQL with atomic optimistic row locking (`updateMany` state transitions) for single-node/small-fleet safety.
   - Add optional BullMQ + `ioredis` queue workers keyed by `REDIS_URL` for high-throughput concurrent multi-replica deployments and build an `/admin/workers` dashboard panel.
2. **Workspace Timezone Business-Hours Scheduling**:
   - Extend `isBusinessHourUtc` in `scheduler.ts` and `agent-lifecycle.service.ts` to compute local wall-clock time using `Workspace.timezone` / `AgentConfiguration.workingHours.timezone`.

---

## 3. Extended External REST API & MCP Tool Surface (~3%)

1. Expand `/api/external/v1/*` from 24 verified endpoints toward remaining secondary Underfive `docs-public` routes (domain/sender health metrics, detailed webhook delivery logs, workspace analytics timeseries, custom views CRUD).
2. Expand `/api/mcp` from 20 verified tools toward full specialized campaign/tag/sender inspection tools if required by external MCP clients.

---

## 4. Live LLM Quality Benchmarking & UI Polish (~3%)

1. **Live LLM E2E Calibration**: Run `processIncomingMessageLifecycle` across all 13 intent scenarios against real OpenAI/Gemini/Anthropic endpoints and refine prompt calibration / RAG chunk thresholds (`0.75`).
2. **2D Workflow Node Placement Collision Avoidance**: Offset newly added nodes in `AutomationPage.tsx` relative to existing coordinates so consecutive node additions never overlap existing cards near `(264, 148)`.
3. **Outbound Sequence Step Execution Live Test**: Verify `WorkflowEnrollment` step-by-step multi-day follow-up dispatch against a `CONNECTED` Gmail/Instantly sender integration.
