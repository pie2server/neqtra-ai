# NEQTRA AI — ATOMIC AI CREDIT ACCOUNTING REPORT (PHASE 3)

> **Date:** 2026-12-12  
> **Scope:** Atomic `Subscription.creditsRemaining` reservation, concurrent overspend prevention, failure refunds, idempotent usage recording, workspace ownership checks, and full AI entry-point enforcement.

---

## 1. Existing Credit Model Preserved

Inspection of `apps/api/src/modules/usage/usage.routes.ts:67` and `packages/database/prisma/seed.ts` confirms the existing product rule:
- **1 successful AI usage execution = 1 AI credit** (`Usage` metric key `aiCredits`: `"AI Requests / Credits (Month)"`, counting monthly `AIUsageRecord` entries against `Plan.monthlyAiCredits`: `Starter = 1,000`, `Growth = 10,000`, `Agency = 50,000`, `Enterprise = 250,000`).
- **Subscription Status Rules:** `TRIALING`, `ACTIVE`, and `PAST_DUE` within active `gracePeriodEndsAt` permit credit usage; `CANCELLED` / `EXPIRED` or expired grace periods fail with HTTP `402 SUBSCRIPTION_INACTIVE`.

---

## 2. Reserve → Execute → Commit / Refund Architecture

Implemented in `apps/api/src/modules/ai/ai.runtime.ts` alongside database schema support (`AIUsageRecord.creditsDeducted`, `AIUsageRecord.idempotencyKey @unique` via migration `20261212180000_ai_usage_idempotency`):

1. **Workspace Ownership Verification (`reserveAICreditsAndBudget`):** If `workspaceId` is supplied, verifies `Workspace` belongs to `organizationId` (`403 WORKSPACE_ACCESS_DENIED`), preventing cross-tenant workspace spoofing against another org's subscription credits.
2. **Idempotent Pre-Check:** If `idempotencyKey` matches a prior successful `AIUsageRecord`, returns cleanly without re-reserving or deducting again.
3. **Hard USD Budget Check:** Evaluates `AIUsageBudget` daily/monthly limits (`429 AI_DAILY_BUDGET_EXCEEDED` / `AI_MONTHLY_BUDGET_EXCEEDED`) before touching subscription credits.
4. **Atomic Conditional Credit Reservation:** Runs:
   ```ts
   prisma.subscription.updateMany({
     where: {
       organizationId,
       status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] },
       creditsRemaining: { gte: creditsCost },
     },
     data: { creditsRemaining: { decrement: creditsCost } },
   });
   ```
   PostgreSQL row locking guarantees concurrent calls cannot overspend or produce negative `creditsRemaining`. If `count !== 1`, immediately throws HTTP **`402 INSUFFICIENT_AI_CREDITS`**.
5. **Automatic Refund on Failure (`executeMeteredAICall` / `releaseAICreditReservation`):** Any exception from LLM completion automatically releases the reserved credit (`increment`) idempotently before propagating the error.
6. **Transactional Usage Recording (`recordAIUsage`):** Inside `prisma.$transaction`, creates `AIUsageRecord` with unique `idempotencyKey` (handling concurrent `P2002` collisions safely by refunding extra reservation if already recorded). Standalone `recordAIUsage()` calls with `creditsAlreadyReserved !== true` also enforce workspace ownership and atomic `creditsRemaining >= creditsCost` deduction on `success !== false`.

---

## 3. All AI Entry Points Enforced

| Entry Point | File & Route / Function | Pre-Call Reserve & Budget | Post-Call Credit Commit | Failure Refund |
| :--- | :--- | :---: | :---: | :---: |
| Playground agent test | `ai.routes.ts` (`POST /api/v1/ai/agents/:id/test`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| Message classification | `ai.routes.ts` (`POST /api/v1/ai/classify`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| Reply draft / autonomous send | `ai.routes.ts` (`POST /api/v1/ai/replies/generate`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| Draft regeneration *(previously missed budget check)* | `ai.routes.ts` (`POST /api/v1/ai/replies/:id/regenerate`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| Autonomous lifecycle (`process-incoming`, MCP `draft_reply`) | `agent-lifecycle.service.ts` (`processIncomingMessageLifecycle`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| Workflow AI classify node | `workflows/engine.ts` (`ai_classify` node) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |
| External REST draft regenerate *(previously unmetered)* | `external.routes.ts` (`POST /api/external/v1/approvals/:id/regenerate`) | `executeMeteredAICall` | `creditsAlreadyReserved: true` | Auto-refund |

---

## 4. Documented Product Ambiguities

1. **Multi-Completion Requests (`1 credit` vs `2 credits`):** Endpoints that perform two internal LLM calls per request (`playground_test`, `replies/generate`, `incoming_lifecycle` run `classifyMessage` + `generateReply`) currently consume `1` credit to match `usage.routes.ts:67` (`1 AIUsageRecord = 1 credit`). Token/model-weighted credit pricing (`creditsCost > 1`) is already parameterized in `executeMeteredAICall` and `recordAIUsage` if product billing rules later weight Opus/GPT-4o higher than mini/flash models.
2. **Legacy Custom `enforceAIUsageBudget` Export:** Maintained as a check-and-release helper for any future read-only pre-flight checks; all production LLM paths now use `executeMeteredAICall`.

---

## 5. Modified Files (Phase 3)

- `packages/database/prisma/schema.prisma` (`AIUsageRecord.creditsDeducted`, `AIUsageRecord.idempotencyKey`)
- `packages/database/prisma/migrations/20261212180000_ai_usage_idempotency/migration.sql`
- `apps/api/src/modules/ai/ai.runtime.ts`
- `apps/api/src/modules/ai/ai.routes.ts`
- `apps/api/src/modules/ai/agent-lifecycle.service.ts`
- `apps/api/src/modules/workflows/engine.ts`
- `apps/api/src/modules/external/external.routes.ts`
