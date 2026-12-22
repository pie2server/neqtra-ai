# NEQTRA AI — Super Admin Telephony Controls & Emergency Kill Switches

All platform-wide telephony controls are mounted under **`/api/v1/admin/telephony`** (implemented in `apps/api/src/modules/admin/admin-telephony.routes.ts`) and protected by `requireAuth` + `requirePlatformAdmin` + scoped `requireAdminPermission(...)`.

The existing Super Admin UI is intentionally preserved without redesign.

---

## 1. Platform Overview & Financial Visibility

- `GET /api/v1/admin/telephony/overview` (`admin:overview:read`)
  - Live **Asterisk ARI** & **Dograh OSS v1.55.0** health
  - Active call count, 24h failed calls, active Power Dialer sessions, enabled SIP trunks, active phone numbers
  - Reconciled platform totals: `providerCostMicros`, `customerChargeMicros`, `marginMicros`

---

## 2. Rate Cards & Customer Pricing

- `GET /api/v1/admin/telephony/rate-cards` (`admin:billing:manage`)
- `POST /api/v1/admin/telephony/rate-cards` (`admin:billing:manage`) — create/update global (`organizationId: null`) or tenant-specific rate cards (`TELEPHONY_RATE_CARD_SAVED` audited)
- `DELETE /api/v1/admin/telephony/rate-cards/:id` (`admin:billing:manage`) — delete rate card (`TELEPHONY_RATE_CARD_DELETED` audited)

---

## 3. Tenant Calling Policies & Limits

- `GET /api/v1/admin/telephony/policies` (`admin:orgs:read`)
- `PATCH /api/v1/admin/telephony/policies/:workspaceId` (`admin:orgs:manage`) — override `allowedCountries`, `maxConcurrentCalls`, `maxCallDurationSec`, `dailyCallLimit`, `dailySpendLimitCents`, `recordingEnabled`, `recordingRetentionDays`, `aiVoiceCallingEnabled`, `outboundCallingDisabled` (`TELEPHONY_POLICY_UPDATED` audited).

---

## 4. Backend-Enforced Emergency Kill Switches

- `POST /api/v1/admin/telephony/emergency` (`admin:orgs:manage`)
  - Requires explicit `reason` (4–500 chars) and writes an `AuditLog` entry (`TELEPHONY_EMERGENCY_<ACTION>`).
  - Enforced directly in backend policy & telephony services (never frontend-only).

| Action | Backend Effect |
|---|---|
| `DISABLE_ALL_OUTBOUND` | Sets `outboundCallingDisabled: true` on all `CallingPolicy` rows |
| `ENABLE_ALL_OUTBOUND` | Clears `outboundCallingDisabled: false` on all `CallingPolicy` rows |
| `DISABLE_ALL_AI_VOICE` | Sets `aiVoiceCallingEnabled: false` on all `CallingPolicy` rows |
| `PAUSE_TENANT` | Disables outbound & AI calling for target `organizationId` or `workspaceId` |
| `RESUME_TENANT` | Re-enables outbound calling for target `organizationId` or `workspaceId` |
| `DISABLE_SIP_TRUNK` | Sets `SipTrunk.enabled = false` |
| `DISABLE_NUMBER` | Sets `PhoneNumber.status = 'DISABLED'` & `outboundEnabled = false` |
| `STOP_QUEUED_DIALING` | Stops all `ACTIVE` / `PAUSED` `DialerSession` queues |
| `TERMINATE_ACTIVE_CALL` | Sends ARI hangup (if live channel) and transitions `CallSession` to `CANCELLED` |
