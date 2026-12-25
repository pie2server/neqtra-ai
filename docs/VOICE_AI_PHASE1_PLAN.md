# Voice AI: Phase 1 plan (for approval)

Status: **proposal. No repo source file, schema or database has been changed.** Nothing has been migrated, called or purchased.
Date: 2026-12-20. Builds on `docs/VOICE_AI_INTEGRATION_AUDIT.md`.

## 1. Decisions recorded (approved 2026-12-20)

| # | Decision | What it means in the code |
|---|---|---|
| 1 | Phone-only callers: make `Contact.email` optional, no fake addresses | `email` becomes nullable. A new `phoneE164` column is normalised from `phone`. Every email path is checked (section 4). |
| 2 | Each org owns its telephony account | Credentials sit in that org's `Integration` + `IntegrationCredential`. Neqtra holds no master account and buys no numbers. |
| 3 | Recording off by default | Two settings must both be on: `VoiceOrgSettings.recordingEnabled` and `VoiceAgentProfile.recordingEnabled`. Retention is `recordingRetentionDays`, default 30. Consent is recorded as a `CONSENT_RECORDING` entry and `VoiceCall.recordingConsentAt`. A retention job sets `recordingDeletedAt`. Recording access and deletion are audited. |
| 4 | Worker gets short-lived, scoped credentials in memory per call | Threat model and rotation are in section 6 (needed in phase 4, recorded now). |
| 5 | Campaign approval: owner, or an explicitly authorised approver; creator ≠ approver; agency admins need an explicit grant; platform admins get nothing automatically | `OrganizationMember.voiceCampaignApprover` (default false). Only the ORG_OWNER can set it, and setting it is audited. Rule: role is ORG_OWNER **or** the flag is set, **and** approver ≠ creator, **and** not impersonating. |

Additional requirements and where they land:
- **Inbound before outbound:** phases 2–6 are inbound only. Outbound is phase 7 and stays disabled.
- **Natural interruptions, barge-in, low latency, human handoff:** phase 4 (runtime) and phase 6 (transfer). Section 7 sets latency targets.
- **No outbound activation until legal and provider requirements are verified:** a separate approval gate, section 5.

## 2. Reconciling the five files with someone else's edits

I read each uncommitted diff (all dated 2026-12-19, about 00:47–01:06):

| File | Their change | Does Phase 1 touch it? |
|---|---|---|
| `apps/api/src/app.ts` | Adds `systemEmail.configured` to `/health` (+2 lines) | **No.** The voice router is mounted in phase 3. |
| `apps/api/src/modules/ai/ai.routes.ts` | `GET /ai/availability`; plan quota on agent create (+16) | **No.** Line 1283 passes `contact.email` to `scoreLead`, which already accepts `string \| null` (`ai-engine/src/services.ts:179`). |
| `apps/api/src/modules/ai/agent-lifecycle.service.ts` | Stores the inbound message if no AI provider is configured (`AI_UNAVAILABLE`) | **No.** Line 405 is the same `scoreLead` call. Line 106 handles inbound email, which always has an address. |
| `apps/web/src/layouts/AppShell.tsx` | Contrast tweaks, skip link, `id="main-content"` | **No.** The nav group comes in phase 2. |
| `apps/api/src/lib/plan-limits.ts` (untracked) | `enforcePlanQuota` | **No.** Voice quotas come in phase 8. |

**Result: Phase 1 touches none of the five.** Two other files that Phase 1 must change also have someone else's edits: `apps/web/src/pages/app/InboxPage.tsx` and `MeetingsPage.tsx`. Their hunks don't overlap the lines Phase 1 changes (InboxPage 1035/1089/1392, MeetingsPage 249–250). Phase 1 would edit those lines in place with exact-match replacements on the current working file, so their work is kept; nothing is reverted, stashed or rewritten. If you'd rather wait until that work is committed, those two display fallbacks can be done last.

## 3. Indian telephony rules, checked against primary sources

Read from the **TRAI Gazette notification itself**: *Telecom Commercial Communications Customer Preference (Second Amendment) Regulations, 2025*, 12 Feb 2025 ([PDF](https://trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf)), with TRAI Press Release 11/2025 ([PDF](https://trai.gov.in/sites/default/files/2025-02/PR_No.11of2025.pdf)) and the DoT/PIB 160-series release ([PIB](https://www.pib.gov.in/PressReleaseIframePage.aspx?PRID=2022249)).

| Rule | Source | Product consequence |
|---|---|---|
| A sender **not registered** with an access provider may make no commercial communication; its telecom resources may be suspended or disconnected | Reg. 3(2) as amended | Outbound requires the org to confirm its sender registration (a field plus uploaded evidence) before approval |
| Every sender must **notify its originating access provider in writing, in advance**, of auto-dialer or robo-call use and its objective | Reg. 4, substituted | AI outbound counts as auto-dialled. Approval requires a recorded attestation that this notice was given. |
| Promotional robo-calls only from **140-series**; service and transactional only from **1600** "or any other series allotted for the purpose" | Explanatory memorandum, section E ¶18; press release iii(c) | `PhoneNumber.series` must match `campaign.purpose`. Plain 10-digit numbers can't run outbound campaigns. |
| 1600 is for entities regulated by RBI, SEBI, IRDAI and PFRDA, and for government | DoT/PIB release, 30 May 2024 | Most Neqtra customers can't get 1600. Their service calls need the "other series allotted" route, to be confirmed with each org's provider and counsel. |
| Promotional calls only to people who haven't blocked the category, unless they consented through the consent register | Amendment, preference and consent provisions | Promotional campaigns need a preference (DND) check. With no scrub source, **promotional campaigns can't be approved**. |
| Implied consent for service calls lasts only while the contract lasts. Consent for an ongoing transaction lasts 7 days. Consent can't be re-sought for 90 days after an opt-out. | Press release ii(d–f); Reg. 22 item (g) | Encoded in `CallConsent`: an expiry derived from source, the 90-day re-consent lock, and DO_NOT_CALL when a caller asks |
| A mandatory opt-out in promotional communication | Press release ii(a) | The agent offers an opt-out on every outbound call, and "don't call me" writes DO_NOT_CALL immediately |
| Repeat violations: outgoing bar for 15 days, then disconnection of all resources, **including SIP trunks**, for one year, plus blacklisting | Press release iii(a) | This risk falls on the org's own account (decision 2). Strict defaults protect customers from it. |
| **Calling hours:** the amendment lets customers set **time-band** preferences. I found **no fixed statutory window** in this text. | Schedule-II notes 3–4 | Default window 10:00–19:00 IST (the stricter of the windows cited secondarily), configurable only within that window until counsel confirms |
| **AI self-identification and call recording:** nothing in this regulation | — | Disclosure stays mandatory by product policy. Recording consent rests on the DPDP Act and Rules 2025 ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)). Counsel still needs to confirm. |
| A **2026 Third Amendment** is in draft (TRAI draft, 13 Mar 2026; comments Apr 2026) | [TRAI draft](https://www.trai.gov.in/sites/default/files/2026-03/Draft_CP_13032026_0.pdf) | I couldn't confirm whether it's final. Re-check before outbound. |

**Inbound calls** (the customer calls the org) aren't commercial communication sent by the org. That is one more reason inbound comes first.

## 4. Phase 1 file changes (exact)

Phase 1 delivers the schema, permissions, feature flags, contacts without email, and phone normalisation. **No voice routes, UI pages or runtime yet.**

### 4.1 Schema and migration
- `packages/database/prisma/schema.prisma`: the diff in **Appendix A**. Changes to existing tables: `Contact.email` becomes nullable; `Contact.phoneE164` (nullable) plus an index; `OrganizationMember.voiceCampaignApprover` (default false); back-relations only. Everything else is new tables.
- `packages/database/prisma/migrations/<timestamp>_voice_phase1/migration.sql`: the SQL in **Appendix B**, generated by `prisma migrate diff` from that exact schema.
- Nothing is dropped, renamed or rewritten. Existing rows keep their email. `phoneE164` starts null; no backfill in the migration. An optional idempotent backfill script runs later, only on your approval.
- Production note (no production step in this phase): `CREATE INDEX` on `Contact` locks writes while it builds. On a large table, use `CREATE INDEX CONCURRENTLY` instead.

### 4.2 Contacts without email (decision 1)

Every reader of `Contact.email` was found with grep:

| File | Today | Change |
|---|---|---|
| `modules/messaging/outbox.service.ts` `evaluateSendGuards` (line ~118) | No recipient check | Add `channel` and `contact.email`. Email channel with no address → new code `BLOCKED_NO_EMAIL`. **This one guard covers every send path**: AI replies, human sends, sequences and the external API. |
| `modules/messaging/outbox.service.ts` `checkGuards` (~411) | Passes `contact` | Also pass `channel: d.channel` |
| `modules/ai/reply-policy.ts:158` `BLOCKED_TO_OUTCOME` | A `Record` over every `BlockedCode` | Add `BLOCKED_NO_EMAIL` → its own outcome (TypeScript forces this) |
| `workers/scheduler.ts:74` `BLOCK_STOPS` | Stops on opt-out or deletion | Add `BLOCKED_NO_EMAIL: { status: 'STOPPED_NO_EMAIL', stopReason: 'Contact has no email address' }` |
| `modules/ai/reply-policy.ts:187`, `messaging/human-send.ts:150` | `contact.email ?? ''` | No change: the guard now blocks before dispatch |
| `modules/inbox/inbox.routes.ts:236,450` | `recipientAddress: contact.email` | No change: `Message.recipientAddress` is already nullable |
| `modules/contacts/contacts.routes.ts:22` create schema | `email` required | `email` optional; refine so **email or phone** is required; set `phoneE164 = toE164(phone)`; run the duplicate check (108) only when email is present |
| `modules/contacts/contacts.routes.ts:131` activity description | `contact.email` | `contact.email ?? contact.phone` |
| `modules/contacts/contacts.routes.ts:194–230` CSV import | Requires an email column | **No change in Phase 1.** Phone-only import arrives with consent import (phase 7). |
| `modules/leads/leads.routes.ts:22,158–175` lead create | Find or create the contact by email | Email optional, email or phone required. With no email, match on `phoneE164`. Set `phoneE164`. |
| `modules/leads/leads.routes.ts:453` duplicates | `lead.contact.email.toLowerCase()` | Skip leads whose contact has no email. **This would crash on null today.** |
| `modules/leads/leads.routes.ts:552` merge title | Interpolates email | `?? phone ?? 'no email'` |
| `contacts:158`, `leads:316`, `reports:105` CSV export | `sanitizeCsvCell` | No change: it already handles null (`lib/csv.ts:5`) |
| `modules/analytics/analytics.routes.ts:300` | `contactEmail: c.contact.email` | No code change; the type is widened |
| `packages/types/src/index.ts:326` | `contactEmail: string` | `string \| null` |
| `mcp.routes.ts:516`, `external.routes.ts:632`, `integrations/sync.service.ts`, `integrations.routes.ts:436` | Look up or create by a known email | No change: these always have an email |
| `ai.routes.ts:1283`, `agent-lifecycle.service.ts:405` | `scoreLead({ email })` | No change: the parameter is already nullable |

Web (types and display only):
- `ContactsPage.tsx`, `LeadsPage.tsx`, `LeadDetailsPage.tsx`, `PipelinePage.tsx`, `AgentsPage.tsx`, `AgentSetupPage.tsx`, `InboxPage.tsx` and `OverviewPage.tsx`: `email: string` → `string | null`. Display falls back to `email ?? phone ?? '—'`.
- `LeadDetailsPage.tsx:181`: show the mail row only when email exists.
- `MeetingsPage.tsx:249`: already guards with `?.email &&`, so no change.
- Create forms in `ContactsPage` and `LeadsPage`: the email field becomes optional, with the hint "Email or phone required". Validation mirrors the API.

### 4.3 Phone normalisation
- New `apps/api/src/lib/phone.ts`: `toE164(raw, defaultCountry = 'IN'): string | null`. It strips formatting; handles `+`, `00` and the trunk `0`; maps 10-digit Indian numbers starting 6–9 to `+91`; validates `^\+[1-9]\d{7,14}$`; otherwise returns null. No new dependency.
  - shortcut: it handles India well and other countries only when written with `+`. Upgrade to `libphonenumber-js` if non-Indian national formats matter.
- Call sites: contact and lead create/update and, later, voice inbound. Raw `phone` is kept as entered.

### 4.4 Permissions and flags
- `packages/types/src/index.ts`: add `voice:read`, `voice:calls:control`, `voice:numbers:manage`, `voice:consent:manage`, `voice:campaigns:write` and `voice:settings:manage`.

  | Role | Voice permissions |
  |---|---|
  | ORG_OWNER | All |
  | AGENCY_ADMIN | All |
  | SALES_MANAGER | read, calls:control |
  | SALES_REP | read |
  | VIEWER | None |

- **Campaign approval is deliberately not a role permission.** New `apps/api/src/modules/voice/campaign-approval.ts` provides `canApproveCampaign({ role, voiceCampaignApprover, userId, createdById, impersonating })`, a pure function with tests. Granting `voiceCampaignApprover` is owner-only and audited. Its endpoint arrives in phase 7 with campaigns, so the column simply stays false until then.
- Feature flags `voice_ai` and `voice_outbound`: rows in the existing `FeatureFlag` table, **off for everyone**. No seed change; checking a flag that doesn't exist reads as off.
- `apps/api/src/lib/voice-guard.ts`: `voiceOutboundBlockReason()`, modelled on `outbound-guard.ts`. It returns a reason unless `VOICE_OUTBOUND_ENABLED === 'true'`, which is not set anywhere. Plus `env.ts`: **no change** (`env.ts` has someone else's edits, and this variable is read directly with a safe default).

### 4.5 Not in Phase 1
Voice API routes, webhooks, the telephony package, `apps/voice-runtime`, UI pages, the internal API and runtime tokens, the service extraction for leads and meetings (moved to phase 5, where the tools use it), the retention job (phase 3, once recordings exist).

## 5. Outbound activation gate (recorded now, enforced in phase 7)

Outbound stays off until **all** of these are true and recorded:
1. The org has confirmed, with evidence, its sender/PE registration with its provider.
2. The org has attested that it gave the written auto-dialer notice to its originating access provider (reg. 4).
3. The number series matches the campaign purpose: 140 for promotional; 1600 or an allotted service series for service calls.
4. Promotional campaigns have a preference/DND check.
5. Indian counsel has signed off on disclosure, recording and consent wording.
6. The env switch, org flag, number, agent and campaign approval are all on (the five gates in the audit).
7. Your separate explicit approval.

## 6. Credentials for the voice worker (decision 4: threat model)

| Threat | Control |
|---|---|
| A leaked worker token is used for another call or tenant | Per-call JWT, `aud=voice-runtime`. Claims are org, workspace, agent, call and the allowed tools. TTL is max call length + 60 s. Every internal call checks its claims against the stored `VoiceCall`. |
| The provider key leaks from the worker | Fetched at bootstrap over the internal network with that token. Held only in memory, never written to disk, environment, logs, transcripts or room metadata. Pino redaction gains `apiKey`, `authorization` and `credential*`. |
| Provider keys are long-lived (most LLM, STT and TTS vendors issue no per-call keys) | Where a vendor offers ephemeral tokens, mint one per call (e.g. OpenAI Realtime client secrets, Gemini Live ephemeral tokens). Otherwise the org key is used in memory only, and the risk is stated in the settings UI. |
| A browser obtains credentials | The browser test call gets only a LiveKit room token (join-only, one room, 15 min). Provider keys never reach any browser endpoint. |
| Rotation | The runtime-token signing key gets a `kid` and is rotated by overlap. Org provider keys are rotated through the existing provider settings, and the next call picks up the new key. A revoked key fails closed: the call is transferred or ended. |
| An impersonating support admin | Gets no runtime tokens and cannot approve campaigns. |

## 7. Latency, barge-in and handoff targets (phase 4/6 acceptance)

- From end of caller speech to first audio from the agent: **≤ 800 ms p50, ≤ 1.5 s p95**, measured with the runtime's metrics on browser test calls.
- Barge-in: agent audio stops within **≤ 300 ms** of detected caller speech. Partial LLM output is discarded.
- Streaming everywhere: STT partials, LLM tokens, sentence-chunked TTS.
- Handoff: `transfer_to_human` hands off cold first, with a spoken bridge line. On failure it falls back to a callback `FollowUp`. Warm transfer comes after it's proven on a real trunk (phase 9).

## 8. Test plan

### Baseline (run 2026-12-20, before any change)
The API suite on `neqtra_ai_a16_test`: **331 passed, 7 failed, 14 skipped** (31 files). The 7 failures exist **before** any voice change. I didn't investigate them; several assert global row counts, which a shared test DB breaks.
- Studio publish/rollback
- Durable worker tick
- B-2/Q-4 plan quotas (someone else's untracked suite)
- D2 invitations
- D5 logout
- Stage 1.3A export block
- Stage 1.1 F7 session revoke

**Rule: Phase 1 may not add a failure. The same 7 are allowed until someone fixes them.**

### New tests in Phase 1
| Test file | Covers |
|---|---|
| `apps/api/src/lib/phone.test.ts` | Normalisation: `+91 98765 43210`, `098765 43210`, `0091…`, `9876543210`, landline with STD code, US `+1…`, garbage → null |
| `apps/api/src/voice-phase1.test.ts` | Creating a contact with only a phone → 201, `email` null, `phoneE164` set. Neither email nor phone → 400. Two phone-only contacts in one workspace → both allowed. Email uniqueness still enforced. Lead create with phone only reuses the contact by `phoneE164`. `/leads/duplicates` survives null emails. |
| same | **Send guard:** AI reply, human send and sequence step to a contact with no email → `BLOCKED_NO_EMAIL`; no provider call (mock adapter asserts zero dispatches); the sequence stops with `STOPPED_NO_EMAIL`. |
| same | **Tenant isolation:** a phone lookup in workspace A never returns workspace B's contact. Voice tables can't be read across orgs by the new pure helpers. |
| same | **Permissions:** the role matrix for each `voice:*`. `canApproveCampaign` covers owner ✓, agency admin ✗, agency admin with flag ✓, creator = approver ✗, impersonating ✗, non-member platform admin ✗. |
| same | **Defaults:** a new `VoiceAgentProfile` has inbound, outbound and recording all false. A new `VoiceOrgSettings` has outbound false, recording false, retention 30. `voiceOutboundBlockReason()` is non-null with the env unset. |
| `apps/web/src/web.test.ts` additions (this file has someone else's edits, so append only) | Contact and lead rows render a phone when email is null |

Regression run after Phase 1:
- Full API suite (expect 331 + new, with only the same 7 failing)
- `npm run typecheck` in api, web and packages
- Web tests
- `ai-engine` and `integrations` suites
- `prisma validate`

### Migration procedure (after your approval only)
1. Write the schema change and the migration folder (`--create-only`, so nothing is applied).
2. `pg_dump` the **test** DB to the scratchpad, then `prisma migrate deploy` on `neqtra_ai_a16_test` only, then run the suites.
3. The dev DB `neqtra_ai` is untouched **unless you separately approve** applying it there, with a `pg_dump` first.
4. No production database step.

## Appendix A: schema diff (`schema.prisma`)

Generated against the current working file and validated with `prisma validate`.

```diff
@@ -364,6 +364,11 @@
   experienceVersions     ExperienceConfigVersion[]
   experiencePointers     ExperienceActivePointer[]
   platformAnnouncements  PlatformAnnouncement[]
+  voiceSettings          VoiceOrgSettings?
+  phoneNumbers           PhoneNumber[]
+  voiceCalls             VoiceCall[]
+  callConsents           CallConsent[]
+  callingCampaigns       CallingCampaign[]
 
   @@index([slug])
   @@index([status])
@@ -404,6 +409,7 @@
   userId         String   @db.Uuid
   role           OrgRole  @default(SALES_REP)
   invitedById    String?  @db.Uuid
+  voiceCampaignApprover Boolean @default(false) // explicit grant by ORG_OWNER; audited
   joinedAt       DateTime @default(now())
   createdAt      DateTime @default(now())
   updatedAt      DateTime @updatedAt
@@ -628,6 +634,7 @@
   testSessions   AgentTestSession[]
   replyDrafts    AIReplyDraft[]
   policies       AIExecutionPolicy[]
+  voiceProfile   VoiceAgentProfile?
 
   @@index([organizationId, workspaceId])
   @@index([workspaceId, status])
@@ -1283,8 +1290,9 @@
   workspaceId    String    @db.Uuid
   firstName      String
   lastName       String?
-  email          String
+  email          String?
   phone          String?
+  phoneE164      String?   // normalized from phone; lookup key for voice
   company        String?
   website        String?
   jobTitle       String?
@@ -1306,6 +1314,7 @@
   activityEvents ActivityEvent[]
 
   @@unique([workspaceId, email])
+  @@index([workspaceId, phoneE164])
   @@index([organizationId, workspaceId])
 }
 
@@ -2392,4 +2401,228 @@
   @@index([state, leaseExpiresAt])
   @@index([state, updatedAt])
   @@index([organizationId, state])
+}
+
+// ---------------------------------------------------------------------------
+// Voice AI (phase 1). Outbound and recording are off by default at every level.
+// ---------------------------------------------------------------------------
+
+enum VoiceCallDirection {
+  INBOUND
+  OUTBOUND
+}
+
+enum VoiceCallStatus {
+  QUEUED
+  RINGING
+  IN_PROGRESS
+  TRANSFERRING
+  TRANSFERRED
+  COMPLETED
+  NO_ANSWER
+  BUSY
+  FAILED
+  CANCELED
+  BLOCKED
 }
+
+enum PhoneNumberSeries {
+  STANDARD_10_DIGIT
+  SERIES_140
+  SERIES_1600
+  TOLL_FREE
+}
+
+enum CallConsentKind {
+  CONSENT_PROMOTIONAL
+  CONSENT_SERVICE
+  CONSENT_RECORDING
+  DO_NOT_CALL
+}
+
+enum CallingCampaignStatus {
+  DRAFT
+  PENDING_APPROVAL
+  APPROVED
+  RUNNING
+  PAUSED
+  COMPLETED
+  CANCELED
+}
+
+model VoiceOrgSettings {
+  id                     String   @id @default(uuid()) @db.Uuid
+  organizationId         String   @unique @db.Uuid
+  recordingEnabled       Boolean  @default(false)
+  recordingRetentionDays Int      @default(30)
+  outboundEnabled        Boolean  @default(false)
+  defaultCallWindow      Json?
+  updatedById            String?  @db.Uuid
+  createdAt              DateTime @default(now())
+  updatedAt              DateTime @updatedAt
+
+  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+}
+
+model VoiceAgentProfile {
+  id               String   @id @default(uuid()) @db.Uuid
+  organizationId   String   @db.Uuid
+  workspaceId      String   @db.Uuid
+  agentId          String   @unique @db.Uuid
+  voiceProvider    String
+  voiceId          String
+  sttProvider      String
+  sttLanguage      String   @default("en-IN")
+  greeting         String?
+  disclosureText   String
+  inboundEnabled   Boolean  @default(false)
+  outboundAllowed  Boolean  @default(false)
+  recordingEnabled Boolean  @default(false)
+  maxCallSeconds   Int      @default(600)
+  transferTargets  Json?
+  createdAt        DateTime @default(now())
+  updatedAt        DateTime @updatedAt
+
+  agent AIAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)
+
+  @@index([organizationId, workspaceId])
+}
+
+model PhoneNumber {
+  id               String            @id @default(uuid()) @db.Uuid
+  organizationId   String            @db.Uuid
+  workspaceId      String            @db.Uuid
+  integrationId    String?           @db.Uuid
+  provider         String
+  providerNumberId String?
+  e164             String
+  series           PhoneNumberSeries @default(STANDARD_10_DIGIT)
+  inboundAgentId   String?           @db.Uuid
+  outboundEnabled  Boolean           @default(false)
+  status           String            @default("ACTIVE")
+  createdAt        DateTime          @default(now())
+  updatedAt        DateTime          @updatedAt
+
+  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+
+  @@unique([provider, e164])
+  @@index([organizationId, workspaceId])
+}
+
+model VoiceCall {
+  id                 String             @id @default(uuid()) @db.Uuid
+  organizationId     String             @db.Uuid
+  workspaceId        String             @db.Uuid
+  agentId            String?            @db.Uuid
+  phoneNumberId      String?            @db.Uuid
+  conversationId     String?            @unique @db.Uuid
+  contactId          String?            @db.Uuid
+  leadId             String?            @db.Uuid
+  campaignId         String?            @db.Uuid
+  initiatedById      String?            @db.Uuid
+  direction          VoiceCallDirection
+  status             VoiceCallStatus    @default(QUEUED)
+  fromE164           String
+  toE164             String
+  provider           String
+  providerCallId     String?
+  livekitRoom        String?
+  startedAt          DateTime?
+  answeredAt         DateTime?
+  endedAt            DateTime?
+  durationSec        Int                @default(0)
+  endReason          String?
+  transferredTo      String?
+  recordingRef       String?
+  recordingConsentAt DateTime?
+  recordingDeletedAt DateTime?
+  summary            String?
+  outcome            String?
+  idempotencyKey     String?            @unique
+  createdAt          DateTime           @default(now())
+  updatedAt          DateTime           @updatedAt
+
+  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+  events       VoiceCallEvent[]
+
+  @@unique([provider, providerCallId])
+  @@index([organizationId, workspaceId, createdAt])
+  @@index([workspaceId, status])
+  @@index([campaignId])
+}
+
+model VoiceCallEvent {
+  id             String   @id @default(uuid()) @db.Uuid
+  organizationId String   @db.Uuid
+  callId         String   @db.Uuid
+  type           String
+  payload        Json?
+  occurredAt     DateTime @default(now())
+
+  call VoiceCall @relation(fields: [callId], references: [id], onDelete: Cascade)
+
+  @@index([callId, occurredAt])
+  @@index([organizationId, occurredAt])
+}
+
+model CallConsent {
+  id             String          @id @default(uuid()) @db.Uuid
+  organizationId String          @db.Uuid
+  workspaceId    String          @db.Uuid
+  e164           String
+  contactId      String?         @db.Uuid
+  kind           CallConsentKind
+  source         String
+  evidence       Json?
+  recordedById   String?         @db.Uuid
+  revokedAt      DateTime?
+  createdAt      DateTime        @default(now())
+
+  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+
+  @@index([workspaceId, e164])
+  @@index([organizationId, kind])
+}
+
+model CallingCampaign {
+  id             String                @id @default(uuid()) @db.Uuid
+  organizationId String                @db.Uuid
+  workspaceId    String                @db.Uuid
+  agentId        String                @db.Uuid
+  phoneNumberId  String                @db.Uuid
+  name           String
+  purpose        String
+  status         CallingCampaignStatus @default(DRAFT)
+  callWindow     Json
+  maxConcurrent  Int                   @default(1)
+  maxPerHour     Int                   @default(30)
+  maxAttempts    Int                   @default(1)
+  createdById    String                @db.Uuid
+  approvedById   String?               @db.Uuid
+  approvedAt     DateTime?
+  createdAt      DateTime              @default(now())
+  updatedAt      DateTime              @updatedAt
+
+  organization Organization               @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+  recipients   CallingCampaignRecipient[]
+
+  @@index([organizationId, workspaceId, status])
+}
+
+model CallingCampaignRecipient {
+  id            String    @id @default(uuid()) @db.Uuid
+  campaignId    String    @db.Uuid
+  leadId        String?   @db.Uuid
+  contactId     String?   @db.Uuid
+  e164          String
+  status        String    @default("PENDING")
+  blockReason   String?
+  attempts      Int       @default(0)
+  lastCallId    String?   @db.Uuid
+  nextAttemptAt DateTime?
+
+  campaign CallingCampaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)
+
+  @@unique([campaignId, e164])
+  @@index([campaignId, status, nextAttemptAt])
+}
```

## Appendix B: migration SQL

Generated with `prisma migrate diff --from-schema-datamodel <current> --to-schema-datamodel <proposed> --script`.

```sql
-- CreateEnum
CREATE TYPE "VoiceCallDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "VoiceCallStatus" AS ENUM ('QUEUED', 'RINGING', 'IN_PROGRESS', 'TRANSFERRING', 'TRANSFERRED', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'CANCELED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "PhoneNumberSeries" AS ENUM ('STANDARD_10_DIGIT', 'SERIES_140', 'SERIES_1600', 'TOLL_FREE');

-- CreateEnum
CREATE TYPE "CallConsentKind" AS ENUM ('CONSENT_PROMOTIONAL', 'CONSENT_SERVICE', 'CONSENT_RECORDING', 'DO_NOT_CALL');

-- CreateEnum
CREATE TYPE "CallingCampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELED');

-- AlterTable
ALTER TABLE "OrganizationMember" ADD COLUMN     "voiceCampaignApprover" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "phoneE164" TEXT,
ALTER COLUMN "email" DROP NOT NULL;

-- CreateTable
CREATE TABLE "VoiceOrgSettings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "recordingRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "outboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "defaultCallWindow" JSONB,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceOrgSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAgentProfile" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "voiceProvider" TEXT NOT NULL,
    "voiceId" TEXT NOT NULL,
    "sttProvider" TEXT NOT NULL,
    "sttLanguage" TEXT NOT NULL DEFAULT 'en-IN',
    "greeting" TEXT,
    "disclosureText" TEXT NOT NULL,
    "inboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "outboundAllowed" BOOLEAN NOT NULL DEFAULT false,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "maxCallSeconds" INTEGER NOT NULL DEFAULT 600,
    "transferTargets" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceAgentProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhoneNumber" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "integrationId" UUID,
    "provider" TEXT NOT NULL,
    "providerNumberId" TEXT,
    "e164" TEXT NOT NULL,
    "series" "PhoneNumberSeries" NOT NULL DEFAULT 'STANDARD_10_DIGIT',
    "inboundAgentId" UUID,
    "outboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhoneNumber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceCall" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID,
    "phoneNumberId" UUID,
    "conversationId" UUID,
    "contactId" UUID,
    "leadId" UUID,
    "campaignId" UUID,
    "initiatedById" UUID,
    "direction" "VoiceCallDirection" NOT NULL,
    "status" "VoiceCallStatus" NOT NULL DEFAULT 'QUEUED',
    "fromE164" TEXT NOT NULL,
    "toE164" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerCallId" TEXT,
    "livekitRoom" TEXT,
    "startedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "endReason" TEXT,
    "transferredTo" TEXT,
    "recordingRef" TEXT,
    "recordingConsentAt" TIMESTAMP(3),
    "recordingDeletedAt" TIMESTAMP(3),
    "summary" TEXT,
    "outcome" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceCallEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceCallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "e164" TEXT NOT NULL,
    "contactId" UUID,
    "kind" "CallConsentKind" NOT NULL,
    "source" TEXT NOT NULL,
    "evidence" JSONB,
    "recordedById" UUID,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallingCampaign" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "phoneNumberId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" "CallingCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "callWindow" JSONB NOT NULL,
    "maxConcurrent" INTEGER NOT NULL DEFAULT 1,
    "maxPerHour" INTEGER NOT NULL DEFAULT 30,
    "maxAttempts" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallingCampaignRecipient" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "leadId" UUID,
    "contactId" UUID,
    "e164" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "blockReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastCallId" UUID,
    "nextAttemptAt" TIMESTAMP(3),

    CONSTRAINT "CallingCampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VoiceOrgSettings_organizationId_key" ON "VoiceOrgSettings"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceAgentProfile_agentId_key" ON "VoiceAgentProfile"("agentId");

-- CreateIndex
CREATE INDEX "VoiceAgentProfile_organizationId_workspaceId_idx" ON "VoiceAgentProfile"("organizationId", "workspaceId");

-- CreateIndex
CREATE INDEX "PhoneNumber_organizationId_workspaceId_idx" ON "PhoneNumber"("organizationId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneNumber_provider_e164_key" ON "PhoneNumber"("provider", "e164");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_conversationId_key" ON "VoiceCall"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_idempotencyKey_key" ON "VoiceCall"("idempotencyKey");

-- CreateIndex
CREATE INDEX "VoiceCall_organizationId_workspaceId_createdAt_idx" ON "VoiceCall"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "VoiceCall_workspaceId_status_idx" ON "VoiceCall"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "VoiceCall_campaignId_idx" ON "VoiceCall"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_provider_providerCallId_key" ON "VoiceCall"("provider", "providerCallId");

-- CreateIndex
CREATE INDEX "VoiceCallEvent_callId_occurredAt_idx" ON "VoiceCallEvent"("callId", "occurredAt");

-- CreateIndex
CREATE INDEX "VoiceCallEvent_organizationId_occurredAt_idx" ON "VoiceCallEvent"("organizationId", "occurredAt");

-- CreateIndex
CREATE INDEX "CallConsent_workspaceId_e164_idx" ON "CallConsent"("workspaceId", "e164");

-- CreateIndex
CREATE INDEX "CallConsent_organizationId_kind_idx" ON "CallConsent"("organizationId", "kind");

-- CreateIndex
CREATE INDEX "CallingCampaign_organizationId_workspaceId_status_idx" ON "CallingCampaign"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "CallingCampaignRecipient_campaignId_status_nextAttemptAt_idx" ON "CallingCampaignRecipient"("campaignId", "status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallingCampaignRecipient_campaignId_e164_key" ON "CallingCampaignRecipient"("campaignId", "e164");

-- CreateIndex
CREATE INDEX "Contact_workspaceId_phoneE164_idx" ON "Contact"("workspaceId", "phoneE164");

-- AddForeignKey
ALTER TABLE "VoiceOrgSettings" ADD CONSTRAINT "VoiceOrgSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceAgentProfile" ADD CONSTRAINT "VoiceAgentProfile_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AIAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneNumber" ADD CONSTRAINT "PhoneNumber_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCall" ADD CONSTRAINT "VoiceCall_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCallEvent" ADD CONSTRAINT "VoiceCallEvent_callId_fkey" FOREIGN KEY ("callId") REFERENCES "VoiceCall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallConsent" ADD CONSTRAINT "CallConsent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallingCampaign" ADD CONSTRAINT "CallingCampaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallingCampaignRecipient" ADD CONSTRAINT "CallingCampaignRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "CallingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

```

## Applied (2026-12-20)

- Phase 1 code changes made as listed in section 4.
- **Migration applied to `neqtra_ai_a16_test` only**, after a `pg_dump` backup kept at `/private/tmp/claude-501/s/360137078697/scratchpad/neqtra_ai_a16_test-before-voice-phase1.dump` (scratchpad).
  - `prisma migrate deploy` refused to run because the test DB already had a failed migration on record (`20261215120000_g10_outbound_delivery`, started 2026-12-18; its tables exist). Two later migrations were never recorded at all.
  - I left that record alone. The test DB matched the pre-voice schema on every table this migration touches, so I applied only `20261220000000_voice_phase1/migration.sql` with `prisma db execute`, then marked that one migration as applied with `prisma migrate resolve --applied`.
- The dev DB `neqtra_ai` is unchanged: `Contact.email` is still NOT NULL and there are no voice tables.
- Tests:
  - Phase 1: 24 new tests pass (`lib/phone.test.ts`, `voice-phase1.test.ts`).
  - Other suites: web 20/20, integrations 158/158, ai-engine 4/4. Typecheck clean for API and web.
  - Full API suite: 2–4 failures per run, and the failing tests change from run to run, with or without the new tests. Every failing suite passes when run alone, so these look like interference between test files running in parallel on the shared test DB, not regressions.
