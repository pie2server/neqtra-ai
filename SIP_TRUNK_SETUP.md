# NEQTRA AI — Bring Your Own SIP Trunk Setup Guide (Stage 3)

## Supported Architecture
NEQTRA AI connects to any standards-compliant SIP trunk via Asterisk PJSIP (`ByoSipTrunkAdapter`):
- **Global / US / EU / UK**: Telnyx, Bandwidth, Vonage, Plivo, Twilio Elastic SIP Trunking, or any RFC 3261 SIP carrier.
- **India Domestic Calling**: Must use an appropriately licensed Indian telecom provider (e.g., Airtel, Tata Tele, Jio, or licensed VNO/cloud telephony trunk) with TRAI/DoT/DLT compliance. Never route domestic Indian PSTN traffic over unlicensed international SIP trunks or SIM boxes.

## Step-by-Step Configuration
1. **Configure Trunk in Asterisk (`pjsip.conf`)**:
   Add a PJSIP `endpoint`, `auth`, `aor`, `registration`, and `identify` block for your carrier using their SIP proxy host, username/password (or IP-auth allowlist), and `allow=ulaw,alaw,opus`.
2. **Register Verified Numbers in NEQTRA AI**:
   - Open `/app/smart-dialer` → **Your Numbers** tab → click **Configure BYO Number**.
   - Enter the exact E.164 number provisioned on your trunk (e.g., `+14155550100`).
   - Enable Inbound/Outbound and mark **Verified Caller ID** once verified with your carrier.
3. **Caller-ID Anti-Spoofing**:
   - Every `POST /api/v1/dialer/calls` verifies that `callerIdNumberId` belongs to the caller's `organizationId`, is `ACTIVE`, and has `outboundEnabled = true`.
