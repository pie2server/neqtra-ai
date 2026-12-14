# NEQTRA AI — VERIFIED FEATURES INVENTORY (AUDITS 4 & 6)

> Every entry below reflects **direct inspection and execution** after our final code edits (`build`, `typecheck`, `vitest run` across 48 tests, and Playwright Chromium QA across 12 authenticated routes). Capabilities requiring live external provider credentials are explicitly separated from locally verified capabilities.

---

## 1. Authentication, Tenant Model & RBAC

| Feature | Implementation Location | Verification Method & Status | Notes |
| :--- | :--- | :--- | :--- |
| Email/password registration + default Org, Workspace, Trial Plan, 5 Pipeline Stages | `apps/api/src/modules/auth/auth.routes.ts` | **VERIFIED** (`stage1.test.ts`, `audit-verification.test.ts`) | Verified real PostgreSQL rows created cleanly |
| JWT access + rotating RefreshToken reuse detection | `apps/api/src/modules/auth/auth.routes.ts` | **VERIFIED** (`stage1.test.ts`) | Revoked token reuse returns `401` |
| AES-256-GCM credential encryption + tamper rejection | `packages/shared` + `integrations.routes.ts` | **VERIFIED** (`stage1.test.ts`, `Prompt 2`) | GCM auth-tag tampering throws error |
| Cross-org & intra-org cross-workspace (`X-Workspace-Id`) isolation | `apps/api/src/middleware/auth.ts` + route handlers | **VERIFIED** (`stage1`, `audit-verification.test.ts`) | Fixed `:id` workspace gaps on 10 route modules during audit |

---

## 2. AI Agent Incoming-Message Lifecycle (Audit 4)

Verified path in `apps/api/src/modules/ai/agent-lifecycle.service.ts` (`processIncomingMessageLifecycle`) + `apps/ai-engine/src/`:

| Pipeline Stage | Function / File Path | Verification Status | Honest Limitations Observed |
| :--- | :--- | :--- | :--- |
| Contact upsert & Lead matching | `agent-lifecycle.service.ts:101-137` | **VERIFIED (PostgreSQL)** | Upserts by `workspaceId_email`, initializes `score: 20` if missing |
| Thread matching (`externalThreadId` or open thread by channel) | `agent-lifecycle.service.ts:140-191` | **VERIFIED (PostgreSQL)** | Increments `unreadCount`, stores inbound `Message` |
| AI provider resolution & daily/monthly USD budget guard | `ai.runtime.ts:100-149` (`enforceAIUsageBudget`) | **VERIFIED (DB + Mock LLM)** | **Gap (`High`):** `recordAIUsage()` (`ai.runtime.ts:151-185`) does **not** decrement `Subscription.creditsRemaining` |
| RAG retrieval (`READY` workspace docs only) | `apps/ai-engine/src/rag.ts:87-136` (`rankKnowledgeChunks`) | **VERIFIED (Deterministic)** | Uses 64-dim FNV-1a feature hashing + lexical overlap boost (`computeLocalEmbedding`), not neural API embeddings |
| Prompt injection detection & `<untrusted_data>` sandboxing | `apps/ai-engine/src/safety.ts:3-28, 76-110` (`detectPromptInjection`, `wrapUntrustedContent`) | **VERIFIED (Mock Transport)** | Regex-based heuristic (6 patterns + 5 opt-out + 3 complaint patterns); stops auto-send via `safeToAutoSend = false` |
| Structured JSON intent classification & low-confidence fallback | `apps/ai-engine/src/services.ts:93-175` (`classifyMessage`) | **VERIFIED (Mock Transport)** | Zod schema check with keyword fallback at `confidence: 0.45` (`requires_human_review: true`) on malformed JSON |
| Groundedness validation (`UNGROUNDED_PRICING_MENTION`, etc.) | `apps/ai-engine/src/safety.ts:51-70` (`validateGeneratedReply`) | **VERIFIED (Mock Transport)** | Regex check prevents hallucinated `$/mo` pricing without knowledge or unverified bookings without slots |
| Escalation keywords & UTC working hours gate | `agent-lifecycle.service.ts:14-31, 363-385` (`isWithinWorkingHours`) | **VERIFIED (Unit/Lifecycle)** | **Gap (`Medium`):** `isWithinWorkingHours` evaluates `getUTCDay()`/`getUTCHours()` rather than `Workspace.timezone` |
| Opt-out & active sequence suppression | `agent-lifecycle.service.ts:267-283` | **VERIFIED (PostgreSQL)** | Marks `Contact.optedOut = true`, cancels active enrollments (`STOPPED_OPT_OUT` / `STOPPED_REPLY` except `OUT_OF_OFFICE`) |
| Approval gate vs authorized auto-send (`allowlistedTools.includes('send_email')`) | `agent-lifecycle.service.ts:395-474` | **VERIFIED (DB + Stub Send)** | Never bypasses `APPROVAL_REQUIRED` or safety flags; **CRITICAL GAP:** `getChannelAdapter(channel).sendMessage()` is a synthetic stub (`adapters.ts:129-165`) |
| Real DB calendar slot lookup (`MEETING_REQUEST`) | `agent-lifecycle.service.ts:33-69` (`computeNextOpenMeetingSlots`) | **VERIFIED (PostgreSQL Only)** | Queries local `Meeting` table at `14, 15, 16 UTC` slots; does **not** fetch live Google/Microsoft Calendar freeBusy |
| Telemetry, `AgentExecution`, `ActivityEvent`, SSE | `agent-lifecycle.service.ts:476-535` | **VERIFIED (PostgreSQL + Bus)** | Workspace-scoped SSE emission via `realtimeBus.emit` |

> **Live LLM Verification:** `0%` verified against live OpenAI, Gemini, Anthropic, or Ollama APIs during this audit (all automated lifecycle tests use `MockAITransport` / seeded test providers).

---

## 3. Authenticated Frontend Routes Verified in Chromium (Audit 6)

Inspected in Chromium at desktop **`1280×800`** (all 12 routes) and mobile **`390×844`** (`4` key routes: `/app/leads`, `/app/integrations`, `/app/automations`, `/app/inbox`).
- **Console errors:** `0` across all routes and actions.
- **Failed API requests (`>= 400`):** `0` across all routes and actions.
- **Page-level horizontal overflow (`scrollWidth > innerWidth`):** `0` on desktop (`1280px`) and mobile (`390px`).

| Route | Key Controls Verified Live | Issues / Findings Observed |
| :--- | :--- | :--- |
| `/app` (`Dashboard`) | Setup Hero (`1/4`), live Overview metrics (`Total Leads: 1`), `Setup` button navigation, agent/date filters | None |
| `/app/leads` | `Columns` dropdown toggle (`Source`), `New Lead` `role="dialog"` modal above sticky header, mobile sidebar drawer (`Open menu` → 25 links) | None (DB column persistence verified by `Prompt 1` test) |
| `/app/contacts` | Contacts table rendering, `Add Contact` modal open/close above header | **Minor a11y (`Low`):** `Add Contact` modal container lacks `role="dialog"` |
| `/app/inbox` | Split pane, `Email` channel tab switch, `New thread` `"New Conversation"` modal | **Minor mobile UX (`Low`):** At `390px`, channel tab strip scrolls horizontally (`Create view` clips right inside strip) |
| `/app/integrations` | All **7 category tabs** (`Outbound tools`, `Calendar`, `Slack`, `CRMs`, `Messaging`, `Automation`, `Webhooks`) visible at `1280px` & wrap cleanly at `390px`; `Webhooks` tab + `Add webhook` form open | Underlying outbound message send in API remains synthetic stub |
| `/app/agents` | `Active` / `Archived` tabs, search input | None |
| `/app/automations` | Visual Workflow Builder, adding `Add Lead Note` (`crm_add_note_2` at `(504, 24)`) without overlapping `trigger_1 (80, 100)`, `Save Draft` -> `PATCH /api/v1/workflows/...` `200 OK` | Wait: mobile `390px` node canvas verified no page overflow |
| `/app/meetings` | Tab switch to `Meeting Reminders` | Local DB availability/bookings only; no auto-push to external calendars |
| `/app/meeting-reminders` | Filter tabs (`Going out next`, `Completed / Past`, `Cancelled & No-Show`, `All`) | None |
| `/app/analytics` | `AI Performance` tab switch, honest `$0` empty state | None |
| `/app/settings` | 8 settings tabs visible, `Escalation Rules` tab switch | None |
| `/app/billing` | Quota usage (`1/1 Workspaces`, `2/2 AI Agents`, `1/5 Active Workflows`, `0/1000 Credits`), plan cards, checkout controls rendered | Checkout redirect/webhooks only tested against Stripe/Razorpay payload signatures, not live gateways |
