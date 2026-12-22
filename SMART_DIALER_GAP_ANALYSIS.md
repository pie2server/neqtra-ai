# NEQTRA AI — Smart Dialer & AI Voice Calling Engine: Gap Analysis (Stage 1)

**Audit Date:** 2026-12-19  
**Repository:** `neqtra-ai-2` (Node `v22.21.1`, npm `10.9.4`, Prisma `6.x`, React 18 + Vite + Tailwind, Express + TypeScript, PostgreSQL + Redis + BullMQ)  
**Host Architecture:** macOS Apple Silicon (`arm64`), Docker `28.1.1`  
**Stage Scope:** Stage 1 Audit Only — **zero existing customer UI, Super Admin UI, or runtime code modified.**

---

## 1. Baseline Verification Results

### Automated Tests & Typechecks (Executed 2026-12-19)

| Suite | Command | Result |
| --- | --- | --- |
| `@neqtra/ai-engine` | `vitest run --root apps/ai-engine` | **4 / 4 passed** (1 file) |
| `@neqtra/integrations` | `vitest run --root packages/integrations` | **151 / 151 passed** (5 files) |
| `@neqtra/web` | `vitest run --root apps/web` | **19 / 19 passed** (3 files) |
| `@neqtra/api` (Foundation) | `vitest run --root apps/api src/stage1.test.ts` | **8 / 8 passed** (1 file) |
| API TypeScript | `tsc --noEmit -p apps/api/tsconfig.json` | **0 errors** |
| Web TypeScript | `tsc -b --noEmit apps/web/tsconfig.json` | **0 errors** |

### Existing UI Baseline (Preservation Reference)
- Live visual QA screenshots across Desktop (`1440×900`), Laptop (`1280×800`), Tablet Landscape (`1024×768`), Tablet Portrait (`768×1024`), Mobile (`390×844`), and Small Mobile (`375×812`) are already stored in `docs/visual-qa/updated/` covering all 20 customer dashboard routes and 25 Super Admin routes.
- All Smart Dialer work in Stages 2–9 will add only:
  1. One sidebar navigation entry (`Smart Dialer` → `/app/smart-dialer`) in `AppShell.tsx`.
  2. One isolated reusable softphone dock component (lazy-loaded, dormant when no call is active).
  3. Minimal click-to-call button hooks on existing Lead/Contact records and `PHONE` channel rendering inside Unified Inbox timeline.
  4. Super Admin telephony/dialer control tab inside the existing Admin navigation.

---

## 2. Existing Platform Capability Audit & Gap Matrix

| Domain | Status | Existing Implementation to Reuse | Gaps / Missing for Smart Dialer |
| --- | --- | --- | --- |
| **Authentication & Sessions** | **Completed** | JWT access + rotating refresh tokens (`auth.routes.ts`), AES-256 secret encryption (`@neqtra/shared`), `requireAuth`, `requireTenantContext`. | Need short-lived, per-user restricted SIP credential issuance endpoint (`GET /api/v1/dialer/sip-credentials`) scoped to user + org + workspace. |
| **Organizations & Workspaces** | **Completed** | `Organization`, `Workspace`, `OrganizationMember` with strict `X-Organization-Id` / `X-Workspace-Id` headers and ownership locks. | Need workspace-level calling policies, timezone calling-hours enforcement, and phone number assignment bindings. |
| **RBAC & Permissions** | **Completed** | `OrgRole` (`ORG_OWNER`, `AGENCY_ADMIN`, `SALES_MANAGER`, `SALES_REP`, `VIEWER`) + `ROLE_PERMISSIONS` + granular `AdminPermission` (`@neqtra/types`). | Add dedicated dialer permissions (`dialer:read`, `dialer:call`, `dialer:manage`, `dialer:recordings:read`, `admin:telephony:read`, `admin:telephony:manage`). |
| **Internal CRM & Contacts** | **Completed** | `Contact`, `Lead`, `Deal`, `Pipeline`, `PipelineStage`, `LeadTag`, `LeadCustomField`, `ActivityEvent`, `InternalNote`. | Add E.164 phone normalization (`libphonenumber-js`), consent tracking (`ContactConsent`), DNC suppression (`DoNotCallEntry`), and Smart Dialer list/queue models. |
| **Unified Inbox** | **Completed** | `Conversation`, `Message`, `MessageDirection`, `OutboundDelivery`, `ApprovalRequest`, real-time SSE/WS updates (`realtimeBus`). | Extend `Conversation` / `Message` channel support for `PHONE` call logs, recording player (signed URL), transcript preview, and AI summary cards. |
| **Sales Sequences & Workflows** | **Completed** | `Workflow`, `WorkflowSequence`, `WorkflowSequenceStep`, `WorkflowEnrollment`, BullMQ sequence coordinator (`workers/scheduler.ts`), stop-condition guards. | Add `MANUAL_CALL`, `POWER_DIALER_CALL`, and `AI_VOICE_CALL` sequence step types plus opt-out / meeting-booked / DNC stop enforcement. |
| **AI Agent Framework** | **Completed** | `AIAgent`, `AgentConfiguration`, `AgentVersion`, `AgentKnowledgeBase`, `KnowledgeChunk`, `AgentExecution`, `AIUsageRecord`, `AIUsageBudget`, `ai.runtime.ts`. | Add voice-specific agent config (`VoiceAgent`, `VoiceAgentVersion`, `VoiceAgentExecution`), Dograh AI adapter, and post-call transcript analysis pipeline. |
| **Calendar Integrations** | **Completed** | `CalendarConnection`, `BookingPage`, `MeetingType`, `Meeting`, `MeetingReminder`, Google Calendar & Outlook/Cal/Calendly adapters (`packages/integrations`). | Expose real-time availability check + verified booking tool endpoints for Dograh AI voice agents during live calls (never confirm before provider 200). |
| **CRM & External Sync** | **Completed** | `Integration`, `IntegrationAccount`, `OAuthToken`, `FieldMapping`, `ExternalRecordMapping`, `SyncConflict`, HubSpot & GoHighLevel connectors. | Add call activity, disposition, recording reference, and qualification sync jobs (retried independently via BullMQ). |
| **Webhooks & n8n** | **Completed** | `WebhookEndpoint`, `WebhookDelivery`, HMAC signing, retry & idempotency (`webhooks.routes.ts`). | Emit 10 new signed telephony webhook events (`call.started`, `call.answered`, `call.completed`, `call.failed`, `call.transcribed`, `call.analyzed`, `lead.qualified`, `lead.opted_out`, `meeting.booked`, `callback.scheduled`). |
| **Billing & Credit Ledger** | **Completed** | `Plan`, `Subscription`, `Invoice`, `PaymentTransaction`, `UsageRecord`, `AdminCreditAdjustment`, atomic row-locked `applyLedgeredCreditChange`, 14-day trial lifecycle (`trial-lifecycle.service.ts`). | Add decimal-safe telephony tariff & rate cards (`TelephonyRateCard`), pre-call credit reservation, post-call actual minute reconciliation (`TelephonyUsageEvent`, `TelephonyCostRecord`), and max-duration enforcement. |
| **Super Admin Control** | **Completed** | Isolated Platform Admin console (`/admin/*`), granular `adminPermissions`, audit logs (`AuditLog`), feature flags (`FeatureFlag`), health telemetry (`/admin/system-health`). | Add telephony provider/trunk/number inventory, calling policies, profit margin telemetry, Asterisk/Dograh health probes, and backend-enforced emergency kill switches. |
| **Background Workers & Realtime** | **Completed** | Redis + BullMQ (`workers/queues.ts`, `workers/scheduler.ts`) + `realtimeBus` pub/sub. | Add `dialer-queue`, `call-recording`, `call-transcription`, `call-analysis`, and `crm-call-sync` BullMQ queues + Asterisk ARI WebSocket event consumer. |
| **Telephony Engine (Asterisk + PJSIP + ARI + coturn + SIP.js)** | **Missing** | None in repo. | Deploy internal Dockerized Asterisk 22 LTS + coturn, build backend ARI adapter, WebSocket event subscriber, and React `SIP.js` softphone. |
| **AI Voice Engine (Dograh + STT/TTS)** | **Missing** | Existing text LLM gateway (`@neqtra/ai-engine`) can be reused for post-call analysis and optional LLM backend. | Deploy self-hosted Dograh AI (BSD-2-Clause), configure Asterisk ARI Stasis handoff, optional `faster-whisper` transcription worker & Piper/cloud TTS adapters. |
| **Object Storage for Recordings** | **Incomplete** | `ExperienceMediaAsset` exists for public Studio media, but no private S3-compatible bucket/signed-URL service for sensitive call audio. | Add S3-compatible storage adapter (MinIO for local dev, S3/R2/Backblaze for prod) with private ACL, SSE encryption, short-lived signed URLs, and retention purge worker. |
| **Docker & Deployment** | **Missing** | Currently runs locally via `npm run dev` + local PostgreSQL/Redis. No `docker-compose.telephony.yml` or Coolify telephony guide. | Create `docker-compose.telephony.yml`, `.env.telephony.example`, Asterisk/coturn templates, and Hostinger VPS + Coolify deployment runbook. |

---

## 3. Blocked / External Prerequisites (Flagged Upfront)

The following items **cannot be faked** and will be marked `BLOCKED` during live end-to-end tests unless the corresponding credentials/infrastructure are supplied:

1. **PSTN SIP Trunk Credentials**: Required for real browser-to-PSTN and AI-to-PSTN test calls (Stage 3+). Local browser-to-browser and Asterisk echo/IVR tests in Stage 2 do **not** require a paid SIP trunk.
2. **India Domestic Calling Compliance (TRAI / DoT / DLT)**: Domestic Indian PSTN calls require a licensed Indian telecom provider (e.g., Tata Tele, Airtel, Exotel/Knowlarity/Ozonetel SIP trunk or licensed VNO) and valid DLT registration where applicable. International SIP trunks must not be used for domestic Indian PSTN bypass.
3. **Public VPS IP & TLS Certificates (`sip.neqtra.com`, `turn.neqtra.com`, `voice.neqtra.com`)**: Required for Stage 9 production WebRTC/DTLS-SRTP/TURN verification on Hostinger VPS + Coolify.
4. **S3-Compatible Object Storage Credentials** (production): MinIO can be used locally in Docker for Stage 6; production requires real private S3-compatible bucket credentials.
5. **Cloud STT/TTS/LLM Keys (Optional)**: If local CPU latency for `faster-whisper` + `Piper` + `Ollama` on Apple Silicon / VPS CPU exceeds real-time conversational thresholds (<800ms turn latency), cloud STT/TTS/LLM keys will be needed for production AI voice quality.
