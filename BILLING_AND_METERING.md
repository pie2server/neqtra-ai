# NEQTRA AI — Smart Dialer Billing & Metering

## 1. Integer-Micros Precision (No Floating-Point Drift)

All Smart Dialer monetary amounts are calculated and stored as **integer micros**:

```text
$1.00 USD = 1,000,000 micros
$0.015/min = 15,000 micros/min
$0.060/min = 60,000 micros/min
```

Functions in `apps/api/src/modules/dialer/analytics-billing.service.ts`:
- `computeBillableSeconds(durationSec, incrementSec)` — rounds answered call durations up to the configured increment (default `60s`); returns `0` for unanswered/zero durations.
- `calculateCallCostBreakdown(...)` — computes `telephonyMicros`, `aiVoiceMicros`, `transcriptionMicros`, `customerChargeMicros`, `providerCostMicros`, and `marginMicros` using integer arithmetic.

---

## 2. Approved Rate Card Precedence

No call is charged unless an approved `TelephonyRateCard` exists in PostgreSQL. Resolution order:

1. Organization override matching `(organizationId, countryCode, direction)`
2. Global country rate card matching `(null, countryCode, direction)`
3. Global fallback matching `(null, 'DEFAULT', direction)`

If none exists, `POST /api/v1/dialer/calls/:id/reconcile-billing` honestly returns `{ reconciled: false, reason: 'no_approved_rate_card' }` instead of fabricating prices.

---

## 3. Idempotent Usage & Reconciliation

Reconciliation runs inside `prisma.$transaction`:
- Upserts `TelephonyUsageEvent` with unique `idempotencyKey = usage:<callSessionId>:<usageType>` (`TELEPHONY_MINUTE`, optional `AI_VOICE_MINUTE`, optional `TRANSCRIPTION_MINUTE`).
- Upserts `TelephonyCostRecord` per `callSessionId` with `providerCostMicros`, `customerChargeMicros`, and `marginMicros`.
- Updates `CallSession.billableSec` and `CallSession.finalCostMicros`.

Repeated calls to `reconcile-billing` never double-deduct or duplicate usage rows.

---

## 4. AI Voice Credit Pre-Reservation

For Dograh AI calls (`POST /api/v1/dialer/ai-calls`), estimated AI credits are atomically reserved inside PostgreSQL before dialing and refunded automatically if Dograh initiation fails. Call transcript analysis (`POST /api/v1/dialer/calls/:id/analyze`) reserves and meters **1 AI credit** via the existing `executeMeteredAICall()` + `recordAIUsage()` pipeline.
