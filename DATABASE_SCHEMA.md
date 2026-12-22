# NEQTRA AI — Smart Dialer Database Schema (Stage 3)

**Migration:** `packages/database/prisma/migrations/20261219113500_smart_dialer_foundation/migration.sql`  
**Strategy:** 100% additive — zero modifications or drops to existing tables or customer records.

## Enums Added (8)
- `CallDirection` (`INBOUND`, `OUTBOUND`)
- `CallMode` (`MANUAL`, `CLICK_TO_CALL`, `POWER_DIALER`, `AI_VOICE`)
- `CallLifecycleStatus` (16 states: `QUEUED`, `VALIDATING`, `RESERVED`, `INITIATING`, `RINGING`, `ANSWERED`, `IN_PROGRESS`, `ON_HOLD`, `TRANSFERRING`, `COMPLETED`, `BUSY`, `NO_ANSWER`, `REJECTED`, `CANCELLED`, `FAILED`, `OPTED_OUT`)
- `CallDispositionType` (12 dispositions: `INTERESTED`, `NOT_INTERESTED`, `QUALIFIED`, `MEETING_BOOKED`, `CALLBACK_REQUESTED`, `NO_ANSWER`, `BUSY`, `WRONG_NUMBER`, `VOICEMAIL`, `DO_NOT_CALL`, `EXISTING_CUSTOMER`, `FOLLOW_UP_REQUIRED`)
- `DialerSessionStatus`, `DialerQueueItemStatus`, `ConsentStatus`, `PhoneNumberStatus`

## Tables Added (26, Tenant-Scoped)
1. **Telephony Infrastructure**: `TelephonyProvider`, `SipTrunk`, `SipEndpoint`, `PhoneNumber`, `PhoneNumberAssignment`
2. **Call Queue & Scheduling**: `DialerList`, `DialerLead`, `DialerSession`, `DialerQueueItem`, `CallbackTask`
3. **Call Lifecycle & Outcomes**: `CallSession`, `CallEvent` (with unique `(callSessionId, providerEventId)` idempotency), `CallAttempt`, `CallDisposition`
4. **Recording & Intelligence**: `CallRecording`, `CallTranscript`, `CallSummary`
5. **AI Voice Agents**: `VoiceAgent`, `VoiceAgentVersion`, `VoiceAgentExecution`
6. **Compliance & Governance**: `CallingPolicy` (recording & AI calling default `false`), `ContactConsent`, `DoNotCallEntry`
7. **Metering & Margin Accounting**: `TelephonyRateCard`, `TelephonyUsageEvent` (unique `idempotencyKey`), `TelephonyCostRecord`

## Rollback Strategy
Because all 26 tables and 8 enums are strictly additive and isolated, rollback is a clean reverse `DROP TABLE ... CASCADE` + `DROP TYPE` script without impacting any existing CRM, Inbox, Billing, or Admin table.
