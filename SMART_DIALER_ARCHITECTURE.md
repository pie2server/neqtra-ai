# NEQTRA AI — Open-Source Smart Dialer & AI Voice Calling Architecture

## 1. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Browser["Customer Browser (Existing React + Vite App)"]
    UI["/app/smart-dialer (5 Tabs)\nCall in Queue · Call Logs · Analytics · Your Numbers · Settings"]
    Softphone["Isolated SIP.js WebRTC Softphone\n(Per-user restricted SIP credentials)"]
    WSClient["Existing Realtime Stream\n(Call state, queue & credit updates)"]
  end

  subgraph Core["NEQTRA AI Backend (Express + TypeScript + Prisma + BullMQ)"]
    DialerAPI["/api/v1/dialer/* & /api/v1/admin/telephony/*"]
    Policy["Calling Policy, Consent, DNC,\nRate Limit & Credit Reservation Guard"]
    ARIAdapter["Asterisk ARI Adapter & Event Subscriber\n(Internal private network only)"]
    DograhAdapter["Dograh AI Orchestrator Adapter"]
    StateMachine["16-State Call State Machine\n& Disposition Engine"]
    Workers["BullMQ Workers\n(Power Dialer · Recording · Transcription · AI Analysis · CRM Sync)"]
    Billing["Existing Credit Ledger & Tariff Engine"]
    Webhooks["Existing Signed Webhook Publisher (n8n)"]
  end

  subgraph Telephony["Internal Telephony & Voice Plane (Docker Network)"]
    Asterisk["Asterisk 22 LTS\n(PJSIP · WSS/DTLS-SRTP · ARI · Stasis · Recording)"]
    Coturn["coturn (STUN / TURN)"]
    Dograh["Dograh AI (BSD-2-Clause)\n(ARI Stasis Voice Agent Runtime)"]
    Whisper["faster-whisper Worker (MIT)"]
    TTS["Piper TTS (GPLv3 isolated HTTP) / Cloud TTS"]
    S3["Private S3 / MinIO\n(Encrypted Recordings + Signed URLs)"]
  end

  subgraph External["External Providers"]
    SIPTrunk["Authorized BYO SIP Trunk / Licensed Telecom"]
    CRM["HubSpot / GoHighLevel / Calendars"]
  end

  UI --> DialerAPI
  Softphone -- "WSS (SIP) + DTLS-SRTP (WebRTC)" --> Asterisk
  Softphone -- "ICE / TURN" --> Coturn
  DialerAPI --> Policy
  Policy --> Billing
  Policy --> StateMachine
  StateMachine --> ARIAdapter
  StateMachine --> DograhAdapter
  ARIAdapter -- "Internal ARI HTTP + WS" --> Asterisk
  DograhAdapter -- "Internal HTTP API" --> Dograh
  Asterisk -- "ARI Stasis External Media" --> Dograh
  Asterisk -- "SIP / RTP" --> SIPTrunk
  Asterisk -- "Audio Upload" --> S3
  Workers --> Whisper
  Workers --> S3
  Workers --> CRM
  Workers --> Webhooks
  StateMachine --> WSClient
```

---

## 2. Core Design Principles

1. **Zero Existing UI Regression**: All existing customer pages, Unified Inbox, CRM, Campaigns, AI Agents, Billing, and Super Admin pages remain visually untouched. Smart Dialer is introduced as an isolated module at `/app/smart-dialer` using existing `Primitives`, `Button`, `Card`, `Modal`, `Drawer`, and Tailwind tokens.
2. **Reuse Existing SaaS Primitives**:
   - **Auth & Tenant Isolation**: `requireAuth`, `requireTenantContext`, `X-Organization-Id`, `X-Workspace-Id`.
   - **CRM & Inbox**: Existing `Contact`, `Lead`, `Conversation`, `Message`, `ActivityEvent`, `Meeting`.
   - **Billing**: Existing `Subscription`, `UsageRecord`, `AdminCreditAdjustment`, row-locked `applyLedgeredCreditChange`.
   - **Async & Realtime**: Existing Redis + BullMQ (`workers/queues.ts`) and `realtimeBus`.
3. **Strict Control-Plane Separation**:
   - Browser clients **never** receive Asterisk ARI credentials, SIP trunk credentials, or Dograh admin keys.
   - Browser `SIP.js` registers only with restricted, tenant-scoped per-user PJSIP credentials; Asterisk dialplan validates an internal authorization token/header created by NEQTRA backend before routing any outbound call.
4. **Safety by Default**:
   - Predictive/parallel dialing: **disabled**.
   - Automated AI voice calling: **disabled** until explicitly enabled per workspace with verified consent & calling hours.
   - Call recording: **disabled** until policy & jurisdiction consent settings are configured.
   - Emergency kill switches enforced in **both** NEQTRA backend guards and Asterisk dialplan/ARI.

---

## 3. Frontend Module Structure (Isolated)

- **Route**: `/app/smart-dialer` (with sub-tabs via query or nested routes):
  1. `Call in Queue` — sub-views: **Dialer Leads** & **Sequence Leads**, search, filters, sorting, pagination, bulk actions, lead assignment, callback scheduling, power dialer controls (`Start`, `Pause`, `Resume`, `Stop`), and CSV/CRM/Sequence Lead Import modal with E.164 preview.
  2. `Call Logs` — searchable/filterable call history, direction, caller ID, SDR/AI agent, durations, status, disposition, private signed-URL recording playback, transcript & AI summary drawer, CSV export.
  3. `Analytics` — real persisted metrics separated by Human vs AI calls (answer rate, minutes, billable minutes, qualified leads, meetings booked, cost per connected call / booked meeting, SDR & AI performance, voice latency).
  4. `Your Numbers` — verified SIP trunk numbers, inbound/outbound permissions, caller ID selection, workspace & agent assignment, routing rules, country restrictions, connection test.
  5. `Settings` — calling hours & timezone rules, DNC suppression management, recording consent policy, disposition configuration, default caller ID, audio device test.
- **Reusable Softphone Dock**: Isolated floating/collapsible `SoftphoneWidget` using `SIP.js` with mic permission check, audio I/O selector, manual keypad, live timer, mute, hold/resume, DTMF, transfer, hangup, and active call context drawer (lead history, emails, notes, script, KB, quick booking).

---

## 4. Call State Machine (16 Persistent States)

```mermaid
stateDiagram-v2
  [*] --> QUEUED
  QUEUED --> VALIDATING
  VALIDATING --> RESERVED
  VALIDATING --> OPTED_OUT
  VALIDATING --> FAILED
  RESERVED --> INITIATING
  INITIATING --> RINGING
  INITIATING --> FAILED
  RINGING --> ANSWERED
  RINGING --> BUSY
  RINGING --> NO_ANSWER
  RINGING --> REJECTED
  RINGING --> CANCELLED
  ANSWERED --> IN_PROGRESS
  IN_PROGRESS --> ON_HOLD
  ON_HOLD --> IN_PROGRESS
  IN_PROGRESS --> TRANSFERRING
  TRANSFERRING --> IN_PROGRESS
  TRANSFERRING --> COMPLETED
  IN_PROGRESS --> COMPLETED
  IN_PROGRESS --> FAILED
```

- Every transition is persisted in `CallEvent` with provider event ID + idempotency key to handle duplicate and out-of-order ARI events safely.
- Separate `CallDisposition` model stores SDR or validated AI dispositions; selecting `DO_NOT_CALL` atomically inserts a `DoNotCallEntry` and halts active sequence enrollments.
- On ARI WebSocket reconnect, backend reconciles active `INITIATING`/`RINGING`/`IN_PROGRESS` calls against live Asterisk channels (`GET /ari/channels`).

---

## 5. Database Schema Extension Plan (26 Additive Tables)

All tables are strictly additive (no destructive edits to existing tables), tenant-scoped with `organizationId` + `workspaceId` indexes, and idempotency keys:

1. **Telephony Infrastructure**: `TelephonyProvider`, `SipTrunk`, `SipEndpoint`, `PhoneNumber`, `PhoneNumberAssignment`
2. **Dialer & Queues**: `DialerList`, `DialerLead`, `DialerSession`, `DialerQueueItem`, `CallbackTask`
3. **Calls & Lifecycle**: `CallSession`, `CallEvent`, `CallAttempt`, `CallDisposition`
4. **Recording & Intelligence**: `CallRecording`, `CallTranscript`, `CallSummary`
5. **AI Voice Agents**: `VoiceAgent`, `VoiceAgentVersion`, `VoiceAgentExecution`
6. **Compliance & Governance**: `CallingPolicy`, `ContactConsent`, `DoNotCallEntry`
7. **Metering & Billing**: `TelephonyUsageEvent`, `TelephonyRateCard`, `TelephonyCostRecord`

Existing models extended additively:
- `Conversation` / `Message`: support `channel = 'PHONE'` + optional `callSessionId` link.
- `WorkflowSequenceStep`: support `MANUAL_CALL`, `POWER_DIALER_CALL`, `AI_VOICE_CALL`.

---

## 6. Billing & Usage Metering Design

- All monetary values stored in integer **micro-dollars** (`BigInt` / `Int` minor units) or Prisma `Decimal(12, 6)` — never floating-point JS arithmetic.
- **Pre-Call Reservation**: Before originating any call, reserve estimated minimum charge (e.g., 1–2 minutes × tariff + AI voice minute rate) via row-locked credit ledger transaction (`idempotencyKey = call_reserve:<callSessionId>`).
- **Duration Enforcement**: Asterisk `S(maxSeconds)` / ARI timer enforces `maxCallDurationSec` per calling policy & remaining credit balance.
- **Post-Call Reconciliation**: On `COMPLETED`, compute actual billable duration (per provider billing increment), release unused reservation or debit delta (`idempotencyKey = call_reconcile:<callSessionId>`), and write `TelephonyUsageEvent` + `TelephonyCostRecord` (tracking provider cost vs customer price for Super Admin margin analytics).

---

## 7. Staged Implementation Roadmap & Acceptance Gates

| Stage | Scope | Key Acceptance Gate |
| --- | --- | --- |
| **Stage 1** *(Current)* | Repo audit, baseline tests, license verification, architecture, security model | All baseline tests pass; Stage 1 docs delivered; **explicit user approval required** |
| **Stage 2** | `docker-compose.telephony.yml` (Asterisk 22 + coturn), PJSIP/ARI/WSS templates, ARI adapter, `SIP.js` softphone, local browser-to-browser & echo test | SIP registration + two-way WebRTC audio verified locally |
| **Stage 3** | Prisma schema migration, `/api/v1/dialer/*` core API, BYO SIP trunk adapter, Your Numbers, Manual Dialer, Call Queue UI, Call Logs | Controlled test call + real call events + zero UI regression |
| **Stage 4** | CSV/CRM/Sequence Lead Import (E.164 `libphonenumber-js`), sequential Power Dialer, dispositions, DNC enforcement, sales sequence call tasks | Duplicate prevention, DNC halt, sequential SDR dialing verified |
| **Stage 5** | Self-hosted Dograh AI integration, VoiceAgent management, Asterisk ARI Stasis media bridge, calendar availability & verified booking tools | Controlled AI test call + verified calendar booking (or marked blocked if no trunk/keys) |
| **Stage 6** | Private S3/MinIO call recordings, consent policy, signed URLs, `faster-whisper` transcription worker, AI call analysis & qualification extraction | Recording privacy, signed URL expiry, real transcript + summary verified |
| **Stage 7** | Unified Inbox `PHONE` timeline entries, Click-to-Call from Leads/Contacts, HubSpot/GHL call sync, signed n8n webhooks | Contact timeline shows call + transcript; webhook signature & retries pass |
| **Stage 8** | Smart Dialer Analytics (Human vs AI), tariff/credit metering reconciliation, Super Admin telephony controls & emergency kill switches | Decimal-safe billing reconciliation + backend kill switch enforcement verified |
| **Stage 9** | Security hardening, load/reconnect tests, Coolify + Hostinger VPS production deployment docs, UI regression report | Full E2E verification & production readiness sign-off |
