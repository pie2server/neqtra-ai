# NEQTRA AI — Stage 1 Local Telephony Test Report

**Date**: 2026-12-20  
**Scope**: Local Asterisk 20.11.1 + coturn 4.6.2 + SIP.js WebRTC Softphone + Neqtra API (No PSTN)

## Summary Matrix

| # | Test Case | Status | Evidence |
|---|---|---|---|
| 0 | Container Health (`neqtra-asterisk`, `neqtra-coturn`) | **PASS** | Both containers report `Up ... (healthy)` after fixing coturn healthcheck (`turnutils_stunclient 127.0.0.1`) and Asterisk `envsubst` allowlist. |
| 1 | Register Extension `1001` | **PASS** | Live SIP-over-WebSocket (`ws://127.0.0.1:8088/ws`) Digest MD5 REGISTER returned `SIP/2.0 200 OK`. |
| 2 | Register Extension `1002` | **PASS** | Live SIP-over-WebSocket Digest MD5 REGISTER returned `SIP/2.0 200 OK` concurrently with `1001`. |
| 3 | Dial `*43` & Verify Microphone Echo | **PENDING (Manual Mic Confirmation)** | Asterisk dialplan verified (`*43 → Answer → Playback(demo-echotest) → Echo → Hangup`), `/var/lib/asterisk/sounds/en/demo-echotest.gsm` present, `WebRtcSoftphone.tsx` wired. Physical microphone/speaker audio requires user confirmation in browser. |
| 4 | Call Extension `1002` from `1001` | **PENDING (Manual Browser Confirmation)** | Asterisk dialplan bug (`${EXTEN}` stripped by `envsubst`) was discovered and fixed (`Dial(PJSIP/${EXTEN},30,S(600))` verified live in `asterisk -rx "dialplan show neqtra-webrtc-outbound"`). Two-tab browser audio requires user confirmation. |
| 5 | Verify Two-Way Audio | **PENDING (Manual Mic/Speaker Confirmation)** | DTLS-SRTP + ICE + Opus/PCMU configured on `1001`/`1002`; coturn authenticated STUN/TURN verified. Physical two-way audio requires user confirmation. |
| 6 | Verify Incoming Call Handling | **PASS (Code/Signaling) / PENDING (Live Audio)** | `WebRtcSoftphone.tsx` handles `onInvite` → `ringing_in` state, logs inbound `CallSession`, and wires `accept()` / `reject()`. |
| 7 | Verify Mute, Hold, DTMF & Hang Up | **PASS (Code) / PENDING (Live Audio)** | `toggleMute`, `toggleHold`, `sendDtmf`, and `hangupCall` verified in `WebRtcSoftphone.tsx` + `tsc` 0 errors. |
| 8 | Verify Call History & Tenant Isolation | **PASS** | Added `POST /api/v1/dialer/calls/webrtc-log` and `PATCH /api/v1/dialer/calls/:id/webrtc-complete` scoped to `organizationId` + `workspaceId`; `apps/api/src/dialer.test.ts` (19/19 tests) passed. |
| 9 | Verify Failed Registration Handling | **PASS** | Live SIP REGISTER with wrong password for `1001` rejected by Asterisk with `SIP/2.0 401 Unauthorized`; `WebRtcSoftphone.tsx` surfaces `onReject` status code & reason. |
| 10 | Verify Unauthorized Users Cannot Call / PSTN Blocked | **PASS** | Unauthenticated `GET /api/v1/dialer/sip-credentials` and `POST /api/v1/dialer/calls/webrtc-log` returned `401 Unauthorized`. `GET /sip-credentials` hardened to `leads:write`. Asterisk dialplan blocks `_+X.` with `ss-noservice`. |
| 11 | Verify coturn STUN/TURN Auth & No Anonymous Relay | **PASS** | `turnutils_stunclient 127.0.0.1` returned RFC 5780 reflexive address; authenticated `turnutils_uclient` succeeded in allocation (loopback peer blocked by SSRF guard); anonymous `turnutils_uclient` failed with `ERROR: Cannot complete Allocation`. |
| 12 | Verify Asterisk ARI Connectivity & No Credential Leak | **PASS** | Backend ARI `GET /ari/asterisk/info` returned `200 OK` (`Asterisk 20.11.1`). ARI port bound strictly to `127.0.0.1:8088`; ARI password never returned by `/dialer/health` or `/dialer/sip-credentials`. |

## Automated Suite Results
- `tsc -b --noEmit apps/api/tsconfig.json`: **0 errors**
- `tsc -b --noEmit apps/web/tsconfig.json`: **0 errors**
- `vitest run apps/api/src/dialer.test.ts`: **19/19 passed**

## Commands to Reproduce

```bash
# 1. Container health
docker ps --filter "name=neqtra-" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# 2. Asterisk PJSIP endpoints & dialplan
docker exec neqtra-asterisk asterisk -rx "pjsip show endpoints"
docker exec neqtra-asterisk asterisk -rx "dialplan show neqtra-webrtc-outbound"

# 3. Coturn STUN test
docker exec neqtra-coturn turnutils_stunclient 127.0.0.1

# 4. Smart Dialer API unit/integration tests
./node_modules/.bin/vitest run apps/api/src/dialer.test.ts --reporter=basic
```
