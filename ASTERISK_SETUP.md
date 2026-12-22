# NEQTRA AI — Asterisk 22 LTS Setup Guide (Stage 2)

## Overview
NEQTRA AI runs Asterisk as an isolated internal telephony container (`neqtra-asterisk`) using **PJSIP** for WebRTC/SIP signaling, **ARI** for backend call orchestration, and **Stasis (`neqtra-dialer`)** for policy-guarded call control.

## Files Included
- `infra/telephony/asterisk/Dockerfile` — Multi-arch (`arm64` + `amd64`) Debian Bookworm Asterisk container with self-signed dev DTLS/WSS certs.
- `infra/telephony/asterisk/config/pjsip.conf.tmpl` — WebRTC transports (`ws`/`wss`), DTLS-SRTP + ICE template, and local test endpoints `1001` & `1002`.
- `infra/telephony/asterisk/config/ari.conf.tmpl` — Internal ARI user (never exposed to browser).
- `infra/telephony/asterisk/config/http.conf.tmpl` — Internal HTTP (`:8088`) and WSS (`:8089`) server.
- `infra/telephony/asterisk/config/extensions.conf.tmpl` — Echo test (`*43`), local peer calls (`1001` ↔ `1002`), and Stasis outbound policy hook.
- `infra/telephony/asterisk/config/rtp.conf.tmpl` — RTP media range (`10000-10099` local) with ICE & strict RTP.

## Quick Start (Local Docker Desktop)
1. Copy the telephony env template:
   ```bash
   cp .env.telephony.example .env.telephony
   ```
2. Add the same `ASTERISK_ARI_*`, `SIP_*`, and `TURN_*` variables to your root `.env` so `apps/api` can reach Asterisk ARI.
3. Build and start Asterisk + coturn:
   ```bash
   docker compose -f docker-compose.telephony.yml --env-file .env.telephony up -d --build
   ```
4. Verify Asterisk is healthy:
   ```bash
   docker exec neqtra-asterisk asterisk -rx "pjsip show endpoints"
   ```
   You should see endpoints `1001` and `1002` listed.
5. Verify NEQTRA API connectivity:
   Open `/app/smart-dialer` in your browser and confirm the top status badge shows **Asterisk Connected**.

## Security Notes
- Port `8088` (ARI) is bound strictly to `127.0.0.1` in `docker-compose.telephony.yml` — never expose ARI to the public internet.
- Legacy `chan_sip.so` and unused channel drivers are explicitly disabled in `modules.conf.tmpl`.
