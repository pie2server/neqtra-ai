# NEQTRA AI — Local Telephony Configuration Reference (Stage 1)

## Architecture Overview

```text
Browser Tab A (1001 / SIP.js) ──WS :8088──┐
                                           ├──► Asterisk 20 LTS (PJSIP + DTLS-SRTP + ICE)
Browser Tab B (1002 / SIP.js) ──WS :8088──┘         ▲
                                                    │ ARI HTTP/WS (127.0.0.1:8088 ONLY)
                                                    │
                                            Neqtra API (:4000)
                                                    │ Ephemeral HMAC-SHA1 TURN creds
                                                    ▼
                                            coturn (:3478 STUN/TURN)
```

## Asterisk Configuration Files (`infra/telephony/asterisk/config/`)

| File | Purpose | Key Settings |
|---|---|---|
| `pjsip.conf.tmpl` | PJSIP transports & WebRTC endpoints | `transport-ws`, `transport-wss`, `webrtc=yes`, `dtls_auto_generate_cert=yes`, `ice_support=yes`, `media_encryption=dtls`, `rtcp_mux=yes`, `use_avpf=yes`, `rtp_symmetric=yes`, `direct_media=no`. Authenticated endpoints `1001` and `1002` only (no anonymous guest endpoint). |
| `extensions.conf.tmpl` | Local dialplan | `*43` → `Answer()`, `Playback(demo-echotest)`, `Echo()`, `Hangup()`. `_100[1-2]` → `Dial(PJSIP/${EXTEN},30,S(600))`. `_+X.` and `_X.` → blocked with `Playback(ss-noservice)` (no real PSTN calls enabled in Stage 1). |
| `http.conf.tmpl` | HTTP / WebSocket server | `enabled=yes`, `bindport=8088`, `tlsenable=yes`, `tlsbindaddr=0.0.0.0:8089`, `enablestatic=no`. |
| `ari.conf.tmpl` | Asterisk REST Interface | Bound to `127.0.0.1:8088` in Docker Compose; `allowed_origins=http://127.0.0.1:4000,http://localhost:4000`; authenticated single backend user. |
| `rtp.conf.tmpl` | RTP & ICE media engine | `rtpstart=10000`, `rtpend=10099`, `icesupport=yes`, `strictrtp=yes`, `probation=4`. |
| `docker-entrypoint.sh` | Template renderer | Uses explicit `envsubst` allowlist (`ASTERISK_ARI_USER`, `ASTERISK_ARI_PASSWORD`, `ASTERISK_EXTERNAL_IP`, `SIP_TEST_1001_PASSWORD`, `SIP_TEST_1002_PASSWORD`) so Asterisk runtime variables such as `${EXTEN}` are preserved. |

## coturn Configuration (`docker-compose.telephony.yml`)
- **Image**: `coturn/coturn:4.6.2`
- **Authentication**: `--use-auth-secret` with `--static-auth-secret` (RFC 8489 ephemeral HMAC-SHA1 credentials generated server-side by `generateTurnCredentials()` in `apps/api/src/modules/dialer/asterisk-ari.adapter.ts`). Anonymous relay is disabled.
- **SSRF Protection**: `--denied-peer-ip` blocks `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, and `127.0.0.0/8`.
- **Healthcheck**: `turnutils_stunclient 127.0.0.1 >/dev/null 2>&1 || exit 1`.

## Backend API Security & Tenant Isolation (`apps/api/src/modules/dialer/dialer.routes.ts`)
- `GET /api/v1/dialer/health`: Verifies backend ARI connectivity without returning ARI credentials.
- `GET /api/v1/dialer/sip-credentials`: Requires JWT auth + tenant context + `leads:write` permission. Returns only extension credentials (`1001` or `1002`) and time-limited TURN credentials; never returns ARI secrets or `TURN_STATIC_SECRET`.
- `POST /api/v1/dialer/calls/webrtc-log` & `PATCH /api/v1/dialer/calls/:id/webrtc-complete`: Records local WebRTC softphone calls into `CallSession` strictly scoped to `organizationId`, `workspaceId`, and `userId`, with `billableSec: 0` and `metadataJson.pstnEnabled: false`.
