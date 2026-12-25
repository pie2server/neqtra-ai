# NEQTRA AI — Local Telephony Setup (Stage 1)

This guide sets up local browser-to-browser WebRTC calling (`1001`, `1002`, and echo test `*43`) using Asterisk 20 LTS and coturn in Docker—**without purchasing a SIP trunk and with PSTN calls explicitly disabled**.

## Prerequisites
- Docker Desktop running
- Existing Neqtra AI stack (`neqtra-ai-2-postgres`, `neqtra-ai-2-redis`, `apps/api` on `:4000`, `apps/web` on `:5173`)
- Modern Chromium/Safari/Firefox browser with microphone access on `http://localhost:5173`

## 1. Create Secure Local Environment Variables

Copy `.env.telephony.example` to `.env.telephony` and replace all `REPLACE_WITH_*` placeholders with strong random secrets (`openssl rand -base64 24`):

```bash
cp .env.telephony.example .env.telephony
```

Ensure the same telephony keys are present in your root `.env` (which `apps/api/.env` symlinks to) so the backend issues matching SIP.js extension credentials, ARI auth, and ephemeral TURN ICE credentials.

> **Security**: `.env.telephony` and `.env` are git-ignored. Never commit real passwords or expose `ASTERISK_ARI_PASSWORD` or `TURN_STATIC_SECRET` to the frontend.

## 2. Build & Start Asterisk and coturn

```bash
docker compose -f docker-compose.telephony.yml --env-file .env.telephony up -d --build
```

Verify both containers are **healthy**:

```bash
docker ps --filter "name=neqtra-" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

Expected output:
- `neqtra-asterisk` → `Up ... (healthy)`
- `neqtra-coturn` → `Up ... (healthy)`

## 3. Start Neqtra API & Web

```bash
npm run dev:api
npm run dev:web
```

## 4. Test Browser Softphone Locally

1. Open `http://localhost:5173/app/smart-dialer` in **Tab A** and sign in.
2. In the **Softphone** bar, select extension `1001` and click **Connect**. Allow microphone permission.
3. Verify status turns green: **Ready (1001)**.
4. Dial `*43` (Echo Test): you should hear the Asterisk echo prompt and hear your own voice echoed back.
5. Open `http://localhost:5173/app/smart-dialer` in **Tab B**, select extension `1002`, and click **Connect**.
6. From **Tab A (`1001`)**, dial `1002`. **Tab B (`1002`)** shows an incoming call notification—click **Answer**.
7. Test **Mute**, **Hold**, **DTMF keypad**, and **Hang up**.
8. Open the **Call Logs** tab to confirm the local call session is recorded under your tenant workspace.
