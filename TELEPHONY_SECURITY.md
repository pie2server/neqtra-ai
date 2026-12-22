# NEQTRA AI — Telephony & AI Voice Security Assessment (Stage 1)

## 1. Multi-Tenant Isolation Boundaries

Every telephony entity is strictly partitioned by `organizationId` and `workspaceId`:

| Asset | Isolation Enforcement |
| --- | --- |
| **SIP Endpoints & Credentials** | Per-user unique PJSIP username (`u_<shortOrg>_<shortUser>`) + high-entropy encrypted password; never shared across tenants or users. |
| **SIP Trunks** | Managed by Super Admin (global or tenant-dedicated); trunk credentials encrypted at rest using existing AES-256-GCM (`@neqtra/shared`), never sent to browser. |
| **Outbound Caller ID** | Verified against `PhoneNumberAssignment` for the caller's `organizationId` + `workspaceId` on every call initiation. Arbitrary caller-ID spoofing is rejected with `403`. |
| **Call Authorization** | Browser `SIP.js` INVITEs hit a restricted Asterisk dialplan context that validates a short-lived, single-use call token issued by NEQTRA API after RBAC, consent, DNC, calling-hours, rate-limit, and credit checks pass. Direct SIP dialing cannot bypass backend policies. |
| **Recordings & Transcripts** | Stored in private S3-compatible bucket under `org/<orgId>/ws/<wsId>/calls/<callId>/`. Served only via short-lived signed URLs (e.g., 5-minute TTL) after `dialer:recordings:read` RBAC check + `AuditLog` write. Public bucket ACLs are forbidden. |
| **ARI / AMI / Dograh Admin** | Bound exclusively to internal Docker network (`127.0.0.1` / private bridge). Never exposed on public VPS interfaces or proxied to browser clients. |

---

## 2. Toll-Fraud & Abuse Prevention

1. **Destination Allowlists & Country Restrictions**:
   - Each organization has an explicit `CallingPolicy.allowedCountryCodes` allowlist (high-risk premium/satellite prefixes blocked globally by default).
2. **Concurrency & Duration Caps**:
   - Hard `maxConcurrentCalls` per workspace & organization (enforced via Redis atomic semaphore).
   - Hard `maxCallDurationSec` passed to Asterisk `Dial()` / ARI channel timer so runaway or stuck calls auto-terminate.
3. **Daily & Monetary Spend Limits**:
   - Pre-call credit reservation + `dailyCallLimit` + `dailySpendLimitCents` checked atomically before every origination.
4. **SIP Firewall & Rate Limiting**:
   - SIP trunk signaling restricted by provider IP allowlist in firewall + PJSIP `identify` match rules.
   - `coturn` uses time-limited HMAC ephemeral credentials (`use-auth-secret`) and denies relay to private RFC1918/loopback subnets (`denied-peer-ip`) to prevent SSRF via TURN.

---

## 3. Compliance, Consent & Regulatory Guardrails

- **Do-Not-Call (DNC) & Opt-Out**:
  - `DoNotCallEntry` checked on every import, queue enqueue, power-dialer step, sequence step, and manual/AI origination.
  - Recording a `DO_NOT_CALL` disposition or detecting an opt-out phrase during an AI call immediately adds the E.164 number to `DoNotCallEntry`, cancels pending callbacks/sequence enrollments, and ends outreach.
- **Calling Hours**:
  - Enforced against the **lead's local timezone** (derived from `Lead.timezone` or E.164 area/country code) using existing `lib/timezone.ts` helpers.
- **Recording Consent**:
  - Recording defaults to **disabled**. When enabled per org/workspace/campaign, supports configurable pre-call disclosure notice and jurisdiction policy flags, with retention period & automated deletion worker.
- **India Regulatory Compliance (TRAI / DoT / DLT)**:
  - Domestic Indian calling requires licensed Indian telecom providers and DLT/commercial calling compliance. International SIP trunks are blocked from domestic Indian termination unless explicitly verified and licensed. No SIM-box or caller-ID manipulation is permitted.

---

## 4. AI Voice & Prompt-Injection Defenses

- **Untrusted Voice Input**: Live STT utterances and post-call transcripts are treated strictly as untrusted data — wrapped in structured delimiters when passed to LLMs, never interpolated into system prompts.
- **Strict Tool Guardrails**:
  - Dograh AI voice agent tools are allowlisted per agent (calendar availability check, verified meeting booking, human transfer, opt-out logging).
  - Agents cannot invent pricing, discounts, or unverified meeting slots; meeting confirmation is only spoken after the calendar provider returns a verified booking ID.
- **Voice Cloning Prohibition**: No voice cloning features are included without explicit documented authorization.

---

## 5. Emergency Kill Switches (Backend + Telephony Enforced)

Super Admin (`admin:telephony:manage`) can trigger instant, audited kill switches stored in Redis + PostgreSQL and checked in both NEQTRA API and Asterisk ARI:
- Global outbound calling kill switch (`DISABLE_ALL_OUTBOUND_CALLS`)
- Global AI voice calling kill switch (`DISABLE_ALL_AI_VOICE_CALLS`)
- Per-tenant pause, per-trunk disable, per-number disable, per-campaign pause
- Active call termination (`POST /api/v1/admin/telephony/calls/:id/terminate` → Asterisk `DELETE /ari/channels/:channelId`)
