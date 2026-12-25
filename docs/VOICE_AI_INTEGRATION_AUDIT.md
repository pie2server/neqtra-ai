# Voice AI integration: audit and architecture plan

Status: **plan for approval. Nothing has been implemented, migrated, purchased or called.**
Date: 2026-12-20. Repo HEAD `a610437`, 32 uncommitted files left untouched.

This plan adds voice calling to the existing Neqtra app: its agents, inbox, CRM, calendar, workflows, permissions, metering and audit log. The only new pieces are a set of database tables, one API module, one telephony adapter package, one voice worker inside the monorepo, and a Voice AI section in the existing app.

---

## 0. Corrections to the brief (verified in the code)

| Brief says | Repo actually has | Effect on the plan |
|---|---|---|
| "Shadcn components" | No shadcn. The app uses its own kit: `apps/web/src/components/ui/{Button,Modal,Drawer,Input,Popover,Primitives,CommandPalette}.tsx`, with Card, Badge, EmptyState, Switch and Tabs in `Primitives.tsx`. `DialogOverlay` is in `Modal.tsx`. | Voice pages use this kit. Shadcn is not introduced. |
| "TanStack Query patterns" | Correct: `@tanstack/react-query` 5 with `lib/api.ts` (`rawFetch`, which sends the org and workspace headers). About 176 query and mutation calls. | Followed. |
| "Existing agent execution" | Agents are request/response. `ai-engine` calls providers with `stream: false` (`apps/ai-engine/src/providers.ts:215`). There is no streaming, speech-to-text or text-to-speech anywhere. | Live voice needs a streaming LLM plus STT and TTS. The voice worker supplies these. Configuration, knowledge, policy, metering and tools are still reused. |
| "Reuse existing services" | Most CRM and calendar business logic sits **inline in route handlers**: leads, meetings, and the MCP tool switch in `modules/mcp/mcp.routes.ts`, which writes with Prisma directly. | Before the voice tools, a small extraction moves that logic into service functions. The HTTP routes then call the same functions, so their behaviour doesn't change. Otherwise voice would need a second copy. |
| Contacts keyed by phone | `Contact.email` is **required** and `@@unique([workspaceId, email])`. `phone` is free text up to 40 characters, with no index and no normalisation. | A caller with no known email cannot become a Contact without a decision. See section 3, D-1. |

---

## 1. Existing modules to reuse (exact files)

| Capability | Reuse | How voice uses it |
|---|---|---|
| Auth and tenancy | `apps/api/src/middleware/auth.ts`: `requireAuth`, `requireTenantContext`, `requirePermission`, `rejectDuringImpersonation` | Every `/api/v1/voice/*` route, identical to the other modules |
| Permissions | `packages/types/src/index.ts`: `Permission`, `ROLE_PERMISSIONS` | New `voice:*` permissions added to the same table (section 7) |
| Feature gating | `FeatureFlag` model; `AppShell.tsx` gates nav with flags such as `aiAgentsEnabled` and `workflowsEnabled` | New flag `voice_ai`, **off by default** |
| Agents | `AIAgent`, `AgentConfiguration`, `AgentVersion`, `AgentKnowledgeBase`, `AIExecutionPolicy`; `modules/ai/agent-lifecycle.service.ts`; `/api/v1/ai/agents/*` (create, test, activate, pause, archive, duplicate) | A voice agent is an `AIAgent` with `"voice"` in `connectedChannels`. Only voice-specific settings go in a new 1:1 profile (section 3). |
| Agent fields mapped to the brief | `systemInstructions` → instructions. `businessPurpose` → objectives. `communicationStyle` and `tone` → personality. `supportedLanguages` → language. `workingHours` → operating hours. `escalationRules` → escalation. `AgentKnowledgeBase` → business knowledge. `AIExecutionPolicy.allowlistedTools` → available CRM tools. `AgentVersion` → versioning. | No competing agent framework |
| Agent UI | `apps/web/src/pages/app/AgentSetupPage.tsx` (2,706-line wizard; already offers channel modes, `connectedChannels`) | Add a "Voice" step and a "voice" channel mode, not a new builder |
| LLM provider and key resolution | `modules/ai/ai.runtime.ts`: `resolveProviderRuntimeConfig`, `isAnyAIProviderConfigured` | The voice worker gets the org's provider, model and key per call from an internal API (section 5) |
| Metering and budgets | `ai.runtime.ts`: `reserveAICreditsAndBudget`, `releaseAICreditReservation`, `enforceAIUsageBudget`, `recordAIUsage`; models `AIUsageRecord`, `AIUsageBudget`, `UsageRecord`; `lib/credit-ledger.ts` | LLM tokens go in `AIUsageRecord`. Call minutes and STT/TTS go in `UsageRecord` (metric `voice_minutes` etc.). No `VoiceUsage` table. |
| Plan limits | `lib/plan-limits.ts` (`enforcePlanQuota`; **currently untracked work in progress by someone else**) | Add `voice_numbers` and `voice_concurrent_calls` later, coordinated with its author |
| Inbox | `Conversation` (`channel` is a free string), `Message` (`MessageSenderType` CONTACT, AI_AGENT, HUMAN_AGENT, SYSTEM), `InternalNote`, `ConversationAssignment`, `modules/inbox/inbox.routes.ts` | A call is a `Conversation` with `channel: "voice"`. Transcript turns are `Message` rows. Calls therefore appear in the existing unified inbox. |
| CRM | `Contact`, `Lead`, `PipelineStage`, `FollowUp`, `InternalNote`, `ActivityEvent`; `modules/{contacts,leads}/*.routes.ts`; `lib/activity.ts` (`recordActivityEvent`) | Find contact, read lead, update status, add note, create follow-up |
| Calendar | `CalendarConnection` (`workingHours`, `timezone`, `defaultDurationMin`, `bufferMinutes`), `Meeting` (`idempotencyKey`); `GET /api/v1/meetings/availability`, `POST /api/v1/meetings` | Check availability and book appointments |
| Workflows | `modules/workflows/engine.ts` (`executeWorkflowRun`; nodes crm_add_note, crm_update_lead, comm_notify_team, delay, request_approval…); `workers/queues.ts` (BullMQ) | "Create follow-up workflow" triggers an existing workflow with `triggerEvent: "voice.call.completed"`. No new engine. |
| Time zones and business hours | `lib/timezone.ts`: `isBusinessHourInTimeZone`, `nextBusinessHourUtc`, `normalizeIanaTimeZone` | Agent operating hours and outbound calling windows |
| Rate limits | `lib/redis-rate-limit.ts` (`checkDistributedProviderRateLimit`), `lib/redis.ts` | Per-org concurrent-call limits and campaign dialing rate |
| Outbound kill switch pattern | `lib/outbound-guard.ts` (`outboundSendBlockReason`) | A parallel `voiceOutboundBlockReason()` that blocks by default |
| Webhook security | `app.ts:65` (captures `rawBody`); `timingSafeEqual` checks in `billing.routes.ts:32` and `integrations.routes.ts` | Telephony and LiveKit webhook signature checks |
| Credentials at rest | `Integration` + `IntegrationCredential.encryptedPayload` (+ `keyVersion`); encryption helpers in `packages/shared/src/index.ts` | Telephony provider credentials per org |
| Provider adapters | `packages/integrations/src/{core,providers}` (contracts, mock providers, `secure-fetch`) | The telephony adapter follows the same contract-plus-mock pattern |
| Realtime | `lib/realtime.ts` (`realtimeBus`, `eventsRouter`); web `hooks/useRealtimeEvents.ts` | Live-calls page via new event types `voice.call.*` |
| Audit | `AuditLog` (written directly in 88 places), `ActivityLog`, `ActivityEvent` | Every config change, number assignment, campaign approval, transfer and recording access is logged |
| Tool records | `AITool` (`key`, `requiredPermission`, `requiresApproval`, `rateLimitPerMin`, `timeoutMs`), `ToolExecution` | Voice tools are rows in the existing catalogue. Every call is logged in `ToolExecution`. |
| Workers | `apps/api/src/worker.ts`, `workers/scheduler.ts` | Campaign dialer job and recording-retention sweep on the existing BullMQ worker |

Files that **this work must change** and that **already have someone else's uncommitted edits** (coordinate before touching):
- `apps/api/src/modules/ai/ai.routes.ts`
- `apps/api/src/modules/ai/agent-lifecycle.service.ts`
- `apps/api/src/app.ts`
- `apps/web/src/layouts/AppShell.tsx`
- `apps/api/src/lib/plan-limits.ts` (untracked)

---

## 2. New files and packages (minimum)

| Path | Purpose |
|---|---|
| `packages/database/prisma/schema.prisma` (+1 migration) | Section 3 |
| `packages/types/src/index.ts` | `voice:*` permissions |
| `packages/telephony/` (new workspace package) | `TelephonyProvider` interface, `PlivoProvider`, `MockTelephonyProvider`, webhook signature verifiers, call-state mapping. Same shape as `packages/integrations`. |
| `apps/api/src/modules/voice/voice.routes.ts` | UI API: agents' voice profiles, numbers, calls, campaigns, consent, settings, usage |
| `apps/api/src/modules/voice/voice.webhooks.ts` | Provider and LiveKit webhooks (signed, no auth session) |
| `apps/api/src/modules/voice/voice.internal.ts` | Runtime-only API: session bootstrap, tool execution, transcript and event ingest. Uses a per-call signed token. |
| `apps/api/src/modules/voice/voice-tools.ts` | Maps voice tool keys to the shared CRM and calendar services |
| `apps/api/src/modules/voice/compliance.ts` | Consent, suppression, calling-window, series and rate checks: one function every dial passes through |
| `apps/api/src/services/{leads,meetings,followups}.service.ts` | **Extraction** of the existing inline logic. Existing routes and MCP tools are switched to call these, with no behaviour change. |
| `apps/voice-runtime/` (new workspace app) | LiveKit Agents (Node.js) worker: STT → LLM → TTS pipeline, turn detection, calls back into the internal API for tools |
| `apps/web/src/pages/app/voice/*.tsx` | Eight pages (section 6) |
| `apps/api/src/voice*.test.ts`, `packages/telephony/src/*.test.ts`, `apps/voice-runtime/src/*.test.ts` | Section 9 |

There is no new auth system, organization or user table, CRM, calendar, workflow engine, dashboard or repository.

---

## 3. Prisma schema proposal (for approval; not applied)

Design rules:
- Every table carries `organizationId` and `workspaceId` and is indexed on them, as the existing models are.
- Relations go to the existing `Organization`, `Workspace`, `AIAgent`, `Contact`, `Lead`, `Conversation` and `User`.
- No organization, user or usage duplicates.

### Decisions needed first

- **D-1 Phone-only callers.** `Contact.email` is required and unique.
  - **(a) Recommended for phase 1:** create the contact with a reserved, non-deliverable address `voice+<e164 digits>@contacts.invalid`. The `.invalid` TLD cannot route mail. Also add an index on `(workspaceId, phone)`. The outbound email path must refuse `.invalid` addresses (one check in the outbox).
  - **(b)** Make `email` nullable. This is cleaner long-term but touches every email path, the CSV import/export and the unique constraint. It would be its own milestone.
- **D-2 Whose telephony account.** In India, numbers can only be rented by an India-registered business, and the caller is the regulated "sender".
  - **Recommended:** each organization connects **its own** provider account (BYO credentials, its own KYC and number series). The credentials are stored encrypted in `IntegrationCredential`.
  - The alternative is a Neqtra master account with sub-accounts. That makes Neqtra the regulated party for every customer's calls.
- **D-3 Recording.** Default **off**. When on, play an announcement first and keep recordings for 30 days. Recordings are stored in the provider's storage; only references are kept in Neqtra.

### Models

```prisma
enum VoiceCallDirection { INBOUND OUTBOUND }
enum VoiceCallStatus {
  QUEUED RINGING IN_PROGRESS TRANSFERRING TRANSFERRED COMPLETED
  NO_ANSWER BUSY FAILED CANCELED BLOCKED   // BLOCKED = refused by compliance before dialing
}
enum PhoneNumberSeries { STANDARD_10_DIGIT SERIES_140 SERIES_160 TOLL_FREE }
enum CallConsentKind { CONSENT_PROMOTIONAL CONSENT_SERVICE DO_NOT_CALL }
enum CallingCampaignStatus { DRAFT PENDING_APPROVAL APPROVED RUNNING PAUSED COMPLETED CANCELED }

// 1:1 voice settings on an existing agent; everything else stays in AgentConfiguration.
model VoiceAgentProfile {
  id                String   @id @default(uuid()) @db.Uuid
  organizationId    String   @db.Uuid
  workspaceId       String   @db.Uuid
  agentId           String   @unique @db.Uuid
  voiceProvider     String   // e.g. "sarvam", "elevenlabs", "cartesia"
  voiceId           String
  sttProvider       String   // e.g. "sarvam", "deepgram"
  sttLanguage       String   @default("en-IN")
  greeting          String?
  inboundEnabled    Boolean  @default(false)
  outboundAllowed   Boolean  @default(false)   // still gated by org flag + campaign approval
  maxCallSeconds    Int      @default(600)
  transferTargets   Json?    // [{label, e164, hours}] — human representatives
  recordingEnabled  Boolean  @default(false)
  disclosureText    String   // "This is an automated assistant from <org>…" — required
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt

  agent AIAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)
  @@index([organizationId, workspaceId])
}

model PhoneNumber {
  id               String            @id @default(uuid()) @db.Uuid
  organizationId   String            @db.Uuid
  workspaceId      String            @db.Uuid
  integrationId    String?           @db.Uuid   // existing Integration holding the provider credentials
  provider         String            // "plivo" | "mock" | …
  providerNumberId String?
  e164             String
  series           PhoneNumberSeries @default(STANDARD_10_DIGIT)
  inboundAgentId   String?           @db.Uuid   // AIAgent answering inbound calls
  outboundEnabled  Boolean           @default(false)
  status           String            @default("ACTIVE")
  createdAt        DateTime          @default(now())
  updatedAt        DateTime          @updatedAt

  @@unique([provider, e164])
  @@index([organizationId, workspaceId])
}

model VoiceCall {
  id               String             @id @default(uuid()) @db.Uuid
  organizationId   String             @db.Uuid
  workspaceId      String             @db.Uuid
  agentId          String?            @db.Uuid
  phoneNumberId    String?            @db.Uuid
  conversationId   String?            @unique @db.Uuid   // the inbox thread with the transcript
  contactId        String?            @db.Uuid
  leadId           String?            @db.Uuid
  campaignId       String?            @db.Uuid
  initiatedById    String?            @db.Uuid           // user who approved/started outbound
  direction        VoiceCallDirection
  status           VoiceCallStatus    @default(QUEUED)
  fromE164         String
  toE164           String
  provider         String
  providerCallId   String?
  livekitRoom      String?
  startedAt        DateTime?
  answeredAt       DateTime?
  endedAt          DateTime?
  durationSec      Int                @default(0)
  endReason        String?
  transferredTo    String?            // E.164 or user id label; detail in events
  recordingRef     String?            // provider reference, never the audio itself
  summary          String?
  outcome          String?            // e.g. "booked", "callback", "not_interested"
  idempotencyKey   String?            @unique
  createdAt        DateTime           @default(now())
  updatedAt        DateTime           @updatedAt

  events VoiceCallEvent[]
  @@unique([provider, providerCallId])
  @@index([organizationId, workspaceId, createdAt])
  @@index([workspaceId, status])
  @@index([campaignId])
}

model VoiceCallEvent {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @db.Uuid
  callId         String   @db.Uuid
  type           String   // state.ringing, state.answered, tool.called, transfer.requested, compliance.blocked, error …
  payload        Json?
  occurredAt     DateTime @default(now())

  call VoiceCall @relation(fields: [callId], references: [id], onDelete: Cascade)
  @@index([callId, occurredAt])
  @@index([organizationId, occurredAt])
}

// Consent and suppression in one ledger keyed by number, so it also works before a Contact exists.
model CallConsent {
  id             String          @id @default(uuid()) @db.Uuid
  organizationId String          @db.Uuid
  workspaceId    String          @db.Uuid
  e164           String
  contactId      String?         @db.Uuid
  kind           CallConsentKind
  source         String          // "web_form", "inbound_call", "import", "manual", "caller_request"
  evidence       Json?           // form id, call id + timestamp, uploader — no audio
  recordedById   String?         @db.Uuid
  revokedAt      DateTime?
  createdAt      DateTime        @default(now())

  @@index([workspaceId, e164])
  @@index([organizationId, kind])
}

model CallingCampaign {
  id              String                @id @default(uuid()) @db.Uuid
  organizationId  String                @db.Uuid
  workspaceId     String                @db.Uuid
  agentId         String                @db.Uuid
  phoneNumberId   String                @db.Uuid
  name            String
  purpose         String                // "service" | "promotional" — drives consent + series rules
  status          CallingCampaignStatus @default(DRAFT)
  callWindow      Json                  // {timezone, days, start, end}; clamped to legal window
  maxConcurrent   Int                   @default(1)
  maxPerHour      Int                   @default(30)
  maxAttempts     Int                   @default(1)
  createdById     String                @db.Uuid
  approvedById    String?               @db.Uuid
  approvedAt      DateTime?
  createdAt       DateTime              @default(now())
  updatedAt       DateTime              @updatedAt

  recipients CallingCampaignRecipient[]
  @@index([organizationId, workspaceId, status])
}

model CallingCampaignRecipient {
  id          String   @id @default(uuid()) @db.Uuid
  campaignId  String   @db.Uuid
  leadId      String?  @db.Uuid
  contactId   String?  @db.Uuid
  e164        String
  status      String   @default("PENDING") // PENDING, BLOCKED, CALLING, DONE, FAILED, SKIPPED
  blockReason String?
  attempts    Int      @default(0)
  lastCallId  String?  @db.Uuid
  nextAttemptAt DateTime?

  campaign CallingCampaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  @@unique([campaignId, e164])
  @@index([campaignId, status, nextAttemptAt])
}
```

Changes to existing models are additive only:
- Back-relations on `Organization`, `Workspace` and `AIAgent`.
- `@@index([workspaceId, phone])` on `Contact`.
- If D-2 is approved, `PLIVO` added to `IntegrationProvider`.

**Dropped from the brief's list:**
- **`CallParticipant`:** transfers and joins are `VoiceCallEvent`s plus `VoiceCall.transferredTo`.
- **`VoiceUsage`:** usage goes to the existing `UsageRecord` and `AIUsageRecord`.
- **`VoiceAgent`:** it is an existing `AIAgent` plus `VoiceAgentProfile`.

**Migration process:**
1. Generate with `prisma migrate dev --create-only`.
2. Show you the SQL.
3. After your approval, take a `pg_dump` backup of the dev database.
4. Apply to the dev database and to `neqtra_ai_a16_test`.

There is no production database step.

---

## 4. Telephony provider comparison (India)

Sources are listed at the end. Many are vendor blogs, so prices especially need confirming on rate cards before choosing.

| | Plivo | Exotel | Twilio | Ozonetel |
|---|---|---|---|---|
| Indian numbers | Yes. India-registered businesses only; INR account in the India data region (cannot be changed later); KYC with GST, CoI or Udyam | Yes (India-focused) | Limited in India; usually not the cost leader | Yes (contact-centre product) |
| Inbound + outbound India↔India | Yes; media must stay in India | Yes | Yes, at higher cost | Yes |
| LiveKit SIP | **Documented**: LiveKit has a Plivo provider guide (inbound and outbound trunks) | Possible; SIP has some nonstandard variants; a community LiveKit preset exists | Documented, and the most common LiveKit example | Less clearly documented SIP |
| Transfers | SIP REFER (cold). Warm transfer only via Multiparty Call. Known issue: customer number not shown on REFER (workaround: P-Asserted-Identity header) | AgentStream / SIP; docs disagree on WebSocket streaming | REFER / Conference | Contact-centre features |
| Caller ID | Must be a Plivo-rented Indian number; no verified caller ID | Own virtual numbers | — | — |
| Indicative domestic price | About ₹0.38–0.60/min; about ₹200/month per number (third-party figures, unverified) | Competitive (vendor-reported) | Reported ₹1.2–5.8/min (sources conflict) | Contact sales |

**Recommendation:** use **Plivo** as the first provider behind a provider-neutral `TelephonyProvider` interface:
- It has documented LiveKit SIP support in both directions.
- It has explicit India compliance documentation.
- It offers India numbers and data region.
- It is low-cost.

**Exotel** is the second adapter if a customer already uses it.

Behind the interface, everything except the media path uses provider REST and webhooks: numbers, outbound dial, call status, transfer and recording control. Media always goes over SIP to LiveKit, so adding a provider is an adapter plus a trunk configuration.

**Indian regulatory onboarding** must be done by each organization (or by Neqtra, if D-2 goes the other way) **before any real call**:
1. Provider KYC: GST, CoI or Udyam.
2. India-region INR account.
3. TRAI TCCCPR rules:
   - DLT registration of the calling entity.
   - **140-series** numbers for promotional calls.
   - **160/1600-series** for service and transactional calls by regulated entities (BFSI, government).
   - Plain 10-digit numbers restricted for telemarketing (Feb 2025 amendment, per secondary sources).
   - NCPR/DND scrubbing for promotional calls.
   - Calling-hour limits. Secondary sources cite 09:00–21:00 or 10:00–19:00 for promotional calls, so the stricter window is the default until counsel confirms.
4. DPDP Act and Rules 2025:
   - Notice and consent for personal data, which includes call recordings.
   - Full obligations phase in through about 2027.

None of the sources reviewed confirms a specific "AI must self-identify" or recording-consent rule in India. The plan therefore takes the conservative position: **always disclose, and announce recording**. **Get Indian legal review before outbound launch.**

---

## 5. Voice runtime architecture

```
Caller ──PSTN──▶ Plivo (India) ──SIP trunk──▶ LiveKit SIP (India region pinned)
                                                    │ room per call
                                     apps/voice-runtime (LiveKit Agents, Node.js 1.x)
                                       STT (Sarvam / Deepgram, en-IN, hi-IN …)
                                       LLM (org's configured provider/model, streaming)
                                       TTS (Sarvam / ElevenLabs / Cartesia)
                                       turn detection, barge-in, end-call, DTMF
                                                    │  HTTPS, per-call signed token
                              apps/api /api/internal/voice/* ──▶ shared services ──▶ Postgres
                              apps/api /api/v1/voice/webhooks/{plivo,livekit} (signature-verified)
```

- **Why LiveKit Agents for Node.js:**
  - The monorepo is TypeScript, and agents-js 1.x (Aug 2025) has `AgentSession`, Zod-typed `llm.tool()` tools, handoffs and telephony support. The Python version is ahead in features, which is worth checking for any plugin we need.
  - LiveKit warns that calls from Plivo India numbers or to Indian numbers **require region pinning**. Two options:
    - LiveKit Cloud, pinned to India.
    - Self-hosted LiveKit server plus SIP in Mumbai. This keeps media in India by design; it costs more to operate, and it is a decision for the deploy phase.
- **Tenant context:**
  1. Inbound: a LiveKit SIP dispatch rule maps the called number to `PhoneNumber`, which gives the `inboundAgentId`. The API creates `VoiceCall` and `Conversation`, then dispatches the worker with room metadata `{callId}`.
  2. The worker calls `POST /internal/voice/sessions/:callId/bootstrap` and gets back:
     - A short-lived token (signed with the existing JWT secret family; audience `voice-runtime`; claims org, workspace, agent and call).
     - The agent's instructions, voice profile and allowed tools.
     - The LLM provider config from `resolveProviderRuntimeConfig`.
  3. The worker never holds database credentials, and **cannot name another tenant**: every internal call is checked against the token's claims.
- **LLM keys:** the worker needs the org's model key to stream. Options:
  - (a) Return it in bootstrap, held only in memory for the call.
  - (b) **Recommended:** proxy streaming through a new `/internal/voice/llm` endpoint so keys never leave the API. This adds about 10–30 ms per turn. Decision for you, after a latency spike in phase 4.
- **Metering:**
  - Before answering or dialing: `reserveAICreditsAndBudget` and a concurrent-call slot (Redis).
  - During the call: LLM usage via `recordAIUsage`.
  - At hang-up: `UsageRecord` rows for `voice_minutes`, `voice_stt_seconds` and `voice_tts_chars`.
  - If the budget runs out mid-call, the agent closes the call politely.
- **Transcript:** each final utterance goes to `POST /internal/voice/calls/:id/turns`. That creates a `Message` (CONTACT or AI_AGENT) in the call's `Conversation` and a `realtimeBus` event for the Live Calls page.
- **Failure handling:**
  - If STT, LLM or TTS errors, play a short fallback line, then transfer if a target is configured, else end the call with a callback promise and create a `FollowUp`.
  - Provider webhook retries are idempotent on `(provider, providerCallId)`.
  - If the worker crashes, a LiveKit webhook marks the call FAILED and opens a follow-up.
- **Not built:** browser softphone for human agents, IVR menus, voicemail transcription, call queues. Transfers go to phone numbers.

---

## 6. API and frontend integration plan

### API: `/api/v1/voice` (session auth, tenant headers, permissions)

| Route | Permission |
|---|---|
| `GET/PUT /agents/:agentId/voice-profile` | `agents:read` / `agents:write` |
| `POST /agents/:agentId/test-call` (browser WebRTC into a LiveKit room; **no phone**) | `agents:write` |
| `GET /numbers`, `POST /numbers/import` (list numbers already owned in the connected provider account; **no purchasing**), `PATCH /numbers/:id` (assign agent) | `voice:numbers:manage` |
| `GET /calls`, `GET /calls/:id` (with events; transcript via the conversation) | `voice:read` |
| `GET /calls/live` + realtime `voice.call.*` | `voice:read` |
| `POST /calls/:id/transfer`, `POST /calls/:id/hangup` | `voice:calls:control` |
| `GET/POST /consent`, `POST /consent/import`, `DELETE /consent/:id` (revoke) | `voice:consent:manage` |
| `POST /campaigns`, `POST /campaigns/:id/recipients` (preview with per-row eligibility), `POST /campaigns/:id/submit` | `voice:campaigns:write` |
| `POST /campaigns/:id/approve`, `pause`, `cancel` | `voice:outbound:approve` |
| `GET /usage` (from `UsageRecord` + `AIUsageRecord`) | `analytics:read` |
| `GET/PUT /settings` (recording, retention, default windows) | `org:write` |

Other route groups:
- Webhooks: `POST /api/v1/voice/webhooks/plivo` and `/webhooks/livekit`. Raw-body signature check (Plivo V3 signature, LiveKit JWT), replay window, idempotent.
- Internal: `/api/internal/voice/*` (bootstrap, tools, turns, events). Per-call runtime token only, and refused if the request comes through the public CORS origin.
- The existing MCP server gains read-only `list_calls` and `get_call` tools (optional).

### Voice tools (existing logic, through `AITool` and `ToolExecution`)

| Tool key | Backed by | Permission it requires of the agent's policy |
|---|---|---|
| `find_contact` | contacts service (lookup by E.164, then email) | `leads:read` |
| `get_lead_details` | leads service (already in the default allowlist) | `leads:read` |
| `update_lead_status` | leads service (same validation as `PATCH /leads/:id`) | `leads:write` |
| `add_lead_note` | `InternalNote` + `recordActivityEvent` (already in the default allowlist) | `leads:write` |
| `create_follow_up` | `FollowUp` service | `leads:write` |
| `check_availability` | meetings service (`/meetings/availability` logic) | `meetings:read` |
| `book_appointment` | meetings service (`idempotencyKey` = call id + slot) | `meetings:write` |
| `transfer_to_human` | telephony adapter (REFER) + event | `voice:calls:control` (agent-level) |
| `trigger_followup_workflow` | existing workflow trigger (`voice.call.completed`) | `workflows:write` |
| `end_call` | LiveKit EndCall | — |

Each tool checks three things:
- The agent's `AIExecutionPolicy.allowlistedTools` lists it.
- The tool's `requiredPermission` is held by the agent's owner role.
- The arguments resolve **only within the call's workspace**.

Tools marked `requiresApproval` (for example status changes to Won or Lost) create an `ApprovalRequest` instead of acting.

### Frontend (existing app, existing layout)

- **Navigation:** one "Voice AI" group in `AppShell.tsx`, behind flag `voice_ai` and `voice:read`, using the existing `navVisible`/`navLabel` helpers and the org and workspace switchers. Routes under `/app/voice/*` go in the existing `/app` route tree in `App.tsx`, with titles in `PAGE_TITLES`.
- **Pages** (`apps/web/src/pages/app/voice/`), using `Card`, `Badge`, `Tabs`, `EmptyState`, `Modal`, `Drawer` and React Query:
  1. Overview: today's calls, answer rate, bookings, minutes vs budget
  2. Voice agents: the existing agents list filtered to the voice channel, opening the **existing** `AgentSetupPage` with a new Voice step for voice, language, greeting, disclosure, transfer targets, recording, inbound and outbound switches
  3. Phone numbers: import from the connected provider and assign an agent
  4. Live calls: realtime list with transcript stream, transfer and hang-up
  5. Call history: filters, detail drawer with transcript (links to the inbox thread), events and tool calls
  6. Campaigns: draft → recipients with an eligibility preview (blocked reasons shown) → submit → approve
  7. Voice settings: provider connection via the existing Integrations hub, recording, retention, calling windows
  8. Usage: minutes, cost and AI usage, reusing the analytics chart components (recharts)
- **Inbox:** the existing inbox shows `channel: "voice"` threads with a phone icon. Replying by text is disabled for that channel.

---

## 7. Security and compliance design

| Area | Design |
|---|---|
| Permissions (new) | `voice:read` for all roles except VIEWER (VIEWER gets read only if you want). `voice:calls:control` for owner, admin and manager. `voice:numbers:manage`, `voice:consent:manage` and `voice:campaigns:write` for owner and admin (manager too, if approved). **`voice:outbound:approve` for ORG_OWNER and AGENCY_ADMIN only.** |
| Outbound off by default | Five independent gates, all required: (1) env `VOICE_OUTBOUND_ENABLED=true` (unset in dev; `voiceOutboundBlockReason()`, same pattern as `outbound-guard.ts`); (2) org feature flag `voice_outbound`; (3) `PhoneNumber.outboundEnabled`; (4) `VoiceAgentProfile.outboundAllowed`; (5) an APPROVED campaign, approved by a different user than its creator. Ad-hoc single outbound calls are also a one-recipient campaign. |
| Per-dial compliance check (`compliance.ts`) | Run at enqueue and again **immediately before dialing**. It requires all of: valid E.164 in India (+91) unless explicitly allowed; not on `DO_NOT_CALL`; not `Contact.optedOut`; consent of the right kind (promotional needs CONSENT_PROMOTIONAL; service needs a service relationship or CONSENT_SERVICE); number series matches the campaign purpose (promotional → 140); local time inside both the campaign window and the legal window; attempts below max; org concurrent and hourly limits (Redis). Failures mark the recipient BLOCKED with a reason and write a `compliance.blocked` event. |
| NCPR/DND | Promotional campaigns require a scrub result per number. Without an NCPR scrub integration (a later phase), **promotional campaigns cannot be approved**. |
| In-call | Disclosure line plays first (required field). A caller saying "don't call me" creates a DO_NOT_CALL entry immediately. Recording, when enabled, is announced. |
| Tenant isolation | Every query filters `organizationId` and `workspaceId` from the session or the runtime token. Phone-number routing is unique per `(provider, e164)`. Webhooks look up the call by provider id, then take the tenant from the stored row, never from the payload. |
| Webhooks | Signature-verified on the raw body, timestamp window, idempotent upserts, minimal payload stored. |
| Secrets | Provider credentials only in `IntegrationCredential.encryptedPayload`. LLM keys stay in the API if option (b) is chosen. Nothing in logs: existing pino redaction plus new fields. |
| Data | Transcripts are personal data: same access rules as the inbox. Recordings are referenced, not copied, and deleted by a retention job. Export and delete follow the existing contact deletion. |
| Abuse limits | Per-org concurrent calls, calls per hour and max call length (default 10 min); budget hard stop; agent `maxDailyActions`. |
| Audit | `AuditLog` for: profile changes, number import and assignment, consent import and revoke, campaign submit, approve, pause and cancel, manual transfer and hang-up, recording access, flag changes. |
| guna and Gmail | No contact. Voice never sends email. |

---

## 8. Phased schedule

Each phase ends with its tests green, the existing suites re-run, and a short report. No phase makes a real call. Durations are estimates for one developer with agent help.

| Phase | Scope | Needs from you | Est. |
|---|---|---|---|
| **0** | This document; decisions D-1, D-2, D-3, LLM-key option, permission mapping | Decisions | — |
| **1** | Migration (create-only → you approve SQL → backup → dev + test DBs); `voice:*` permissions; `voice_ai` and `voice_outbound` flags; service extraction for leads, meetings and follow-ups, with existing tests proving no behaviour change | Approve the SQL | 3–4 d |
| **2** | Voice profile API and the Voice step in `AgentSetupPage`; nav group; Overview, Agents and Settings pages | — | 3 d |
| **3** | `packages/telephony` (interface, Mock, Plivo adapter built from docs, signature verification); webhooks; `VoiceCall`/event state machine; calls in the inbox; Numbers, History and Live pages. All tested against the mock and recorded webhook fixtures. | — | 4–5 d |
| **4** | `apps/voice-runtime` with LiveKit Agents; bootstrap and runtime tokens; transcript ingest; metering; **browser test calls via WebRTC to a local LiveKit dev server** (no phone network) | Pick the STT and TTS vendors and give dev keys, or start with mock audio | 5–7 d |
| **5** | Voice tools over the extracted services; approval for risky tools; workflow trigger | — | 3 d |
| **6** | Transfers (cold REFER first, warm later), failure fallbacks, concurrency limits | — | 2–3 d |
| **7** | Consent ledger and import, campaigns UI and API, compliance engine, dialer job. **Outbound stays disabled** by env and flag; tests use the mock provider only. | — | 4–5 d |
| **8** | Usage page, plan limits (with the `plan-limits.ts` author), docs and runbook | — | 2 d |
| **9** | Pilot with real telephony: provider account, KYC, number series, India-region LiveKit, legal review, then one inbound number for internal testing | Account, KYC, purchases, counsel, explicit go-ahead | — |

---

## 9. Test plan (all with mocks; no real calls)

| Area | Tests |
|---|---|
| Regressions | Full API (348+), web, integrations and ai-engine suites; typecheck; build, before and after each phase. The service extraction must pass the existing leads, meetings and MCP tests unchanged. |
| Tenant isolation | A webhook for org A's call never touches org B. A runtime token for call X can't read or write call Y or org B. Numbers can't be assigned to another workspace's agent. Tools can't reach other workspaces' leads. |
| Inbound routing | Number → agent; unassigned number gets a polite message and hang-up; agent paused or outside hours → transfer or callback per escalation rules; unknown caller → contact created per D-1 |
| Outbound authorization | Each of the five gates individually blocks; self-approval rejected; viewer, rep and manager can't approve; blocked recipients never reach the adapter (mock asserts zero dial calls) |
| Compliance | DND, opt-out, consent kind, series/purpose mismatch, time windows across time zones and DST, attempt limits, re-check at dial time |
| Provider failure | Adapter timeouts and 5xx; webhook replay, out-of-order and duplicate; bad signature rejected; worker crash; STT, LLM or TTS failure → fallback path |
| Transfers | REFER success, target no-answer, transfer outside target hours, event trail |
| CRM and calendar tools | Each tool via the internal API: permission and allowlist enforcement, workspace scoping, idempotent booking, approval-required tools |
| Usage limits | Budget reservation and release; hard stop mid-call; concurrent-call cap under parallel load (e.g. 20 simultaneous mock calls with cap 5) |
| Recording and consent | Recording off by default; announcement when on; retention job deletes references; DO_NOT_CALL from in-call request |
| Runtime | agents-js session with mocked STT, LLM and TTS plugins: tool calling, barge-in, end call |

---

## 10. Open risks

- LiveKit with a Plivo India trunk, warm transfer, and region pinning are documented separately but **not proven together** in any source found. Phase 9 needs a real trunk test.
- Indian rules on AI calling and recording are moving, and several secondary sources contradict each other. Legal review is a gate for outbound.
- Indian-language STT and TTS quality, especially Hindi, Hinglish and regional languages, decides the product. Budget a vendor bake-off in phase 4.
- Five files this work touches have someone else's uncommitted edits (section 1). The work needs a sequencing agreement with that person.

## Sources

Plivo:
- [India Calling Regulations](https://www.plivo.com/docs/voice/concepts/india-calling)
- [Calling in India (SIP)](https://www.plivo.com/docs/voice-agents/sip-trunking/deploy/calling-in-india)
- [Buy a Number](https://www.plivo.com/docs/aiagent/deploy/buynumber)
- [LiveKit on Plivo](https://www.plivo.com/livekit/)
- [SIP REFER](https://plivo.com/docs/sip-trunking/concepts/sip-refer)
- [Transfer to human agent](https://plivo.com/docs/voice/use-cases/transfer-to-human-agent)

LiveKit:
- [LiveKit Plivo trunk guide](https://docs.livekit.io/telephony/start/providers/plivo/)
- [LiveKit transfers](https://docs.livekit.io/telephony/features/transfers/)
- [LiveKit agents-js](https://github.com/livekit/agents-js)
- [Node.js v1 migration](https://docs.livekit.io/agents/v0-migration/node)
- [Community: India telephony helpers](https://community.livekit.io/t/open-source-helpers-for-india-telephony-with-livekit-region-pinning-trai-pre-call-checks-tamil-turn-detection/2231)
- [Community: REFER caller-ID issue](https://community.livekit.io/t/customer-number-not-displayed-during-sip-refer-call-transfer-plivo-provider/1336)

TRAI (secondary sources):
- [elisiontec](https://www.elisiontec.com/140-and-160-series-regulations-from-trai-complete-guide-faqs/)
- [ondial](https://www.ondial.ai/blog/ai-calling-legal-india-trai-rules-consent)
- [yuverse](https://www.yuverse.ai/resources/posts/trais-commercial-communication-rules-tcccpr-can-your-voice-bot-legally-call)

DPDP:
- [PIB backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)
- [India Briefing](https://www.india-briefing.com/news/dpdp-rules-2025-india-data-protection-law-compliance-40769.html)

Provider comparisons (vendor-authored):
- [Twilio vs Exotel India](https://edesy.in/blog/twilio-vs-exotel-india-cost-comparison-2026)
- [Plivo vs Twilio 2026](https://www.samcomtechnologies.com/blog/plivo-vs-twilio-in-2026-pricing-apis-and-what-migration-actually-involves)
- [frejun: voice API providers India](https://frejun.com/teler-blog/voice-api-provider-india/)
