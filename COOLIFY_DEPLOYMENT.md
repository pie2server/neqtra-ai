# NEQTRA AI — Hostinger VPS & Coolify Production Deployment Guide (Smart Dialer)

> **Important**: Do **not** deploy telephony services to production without explicit approval, a valid public IP, TLS certificates, firewall rules, and a licensed SIP trunk provider.

---

## 1. Architecture on Hostinger VPS + Coolify

HTTP reverse proxies (Traefik/Nginx inside Coolify) cannot carry raw SIP UDP or RTP media ranges. Deploy:

- **Coolify-managed HTTP services**:
  - Frontend (`apps/web`) — `app.neqtra.com`
  - API (`apps/api`) — `api.neqtra.com` (keeps ARI internal-only on private Docker network)
  - Dograh OSS (`v1.55.0`) — private internal network or restricted `voice.neqtra.com`
  - PostgreSQL, Redis, MinIO (private S3-compatible bucket for call recordings)
- **Host-networked / explicit-port telephony services**:
  - **Asterisk 22 LTS** — `sip.neqtra.com`
  - **coturn (STUN/TURN)** — `turn.neqtra.com`
  - **Optional `faster-whisper` worker** — internal-only (`http://whisper:8001`)

---

## 2. Hostinger DNS Records (No Cloudflare Required)

Point `A` records directly to your Hostinger VPS public IPv4 address:

| Host | Type | Value | Proxy |
|---|---|---|---|
| `sip.neqtra.com` | `A` | `<VPS_PUBLIC_IP>` | DNS Only |
| `turn.neqtra.com` | `A` | `<VPS_PUBLIC_IP>` | DNS Only |
| `voice.neqtra.com` | `A` | `<VPS_PUBLIC_IP>` | DNS Only (if external access needed) |

---

## 3. Firewall Ports (UFW / Hostinger Panel)

| Port / Range | Protocol | Service | Exposure |
|---|---|---|---|
| `80`, `443` | TCP | Coolify Traefik (HTTP/HTTPS + ACME TLS) | Public |
| `5061` | TCP | Asterisk PJSIP TLS (SIP trunk signaling) | Restrict to SIP trunk provider IPs |
| `8089` | TCP | Asterisk Secure WebSocket (`wss://sip.neqtra.com:8089/ws`) | Public (per-user auth) |
| `10000-10199` | UDP | Asterisk RTP / DTLS-SRTP media | Public |
| `3478` | TCP/UDP | coturn STUN/TURN | Public |
| `5349` | TCP | coturn TURNS (TLS) | Public |
| `49152-49252` | UDP | coturn TURN relay port range | Public |
| `8088` | TCP | Asterisk ARI HTTP/WS | **PRIVATE ONLY (never expose publicly)** |
| `5432`, `6379`, `9000` | TCP | PostgreSQL, Redis, MinIO | **PRIVATE ONLY** |

---

## 4. TLS Certificates

Use Let's Encrypt (`certbot` standalone or Coolify DNS/HTTP challenge) for `sip.neqtra.com` and `turn.neqtra.com`. Mount certificate and key read-only into Asterisk (`http.conf`, `pjsip.conf`) and `coturn` (`turnserver.conf`).

Set `external_media_address=<VPS_PUBLIC_IP>` and `external_signaling_address=<VPS_PUBLIC_IP>` in Asterisk PJSIP transport configuration so NAT traversal works behind public IPv4.

---

## 5. Production Environment Variables

In Coolify API service settings (never commit to Git):

```env
# Asterisk ARI (private internal network)
ASTERISK_ARI_BASE_URL=http://asterisk:8088/ari
ASTERISK_ARI_USERNAME=<strong-random-user>
ASTERISK_ARI_PASSWORD=<strong-random-password>
ASTERISK_STASIS_APP=neqtra-dialer
SIP_WS_PUBLIC_URL=wss://sip.neqtra.com:8089/ws
SIP_DOMAIN=sip.neqtra.com

# coturn ephemeral HMAC auth
TURN_URLS=stun:turn.neqtra.com:3478,turns:turn.neqtra.com:5349?transport=tcp
TURN_STATIC_SECRET=<64-hex-random-secret>

# Dograh OSS v1.55.0
DOGRAH_BASE_URL=http://dograh-api:8000
DOGRAH_API_KEY=<dograh-api-key>

# Private S3/MinIO Recording Storage
RECORDINGS_S3_ENDPOINT=http://minio:9000
RECORDINGS_S3_REGION=us-east-1
RECORDINGS_S3_BUCKET=neqtra-call-recordings
RECORDINGS_S3_ACCESS_KEY=<minio-access-key>
RECORDINGS_S3_SECRET_KEY=<minio-secret-key>
RECORDINGS_S3_PATH_STYLE=true

# Optional faster-whisper transcription worker
WHISPER_SERVICE_URL=http://whisper:8001
```

---

## 6. India & International Telecom Compliance

- For domestic calling in India, use appropriately licensed telecom operators (e.g., PRI/SIP trunks licensed under DoT/TRAI) and comply with DLT and commercial communication regulations.
- Do **not** route domestic India PSTN calls through unlicensed international VoIP trunks or SIM-box gateways.
- Configure `CallingPolicy.allowedCountries`, `dailyCallLimit`, `maxConcurrentCalls`, and `maxCallDurationSec` before enabling live calling.

---

## 7. Pre-Launch Checklist

1. Verify `GET /api/v1/dialer/health` returns `asterisk.connected: true` and `dograh.connected: true`.
2. Confirm port `8088` (ARI) is **unreachable** from the public internet.
3. Confirm `CallingPolicy.recordingEnabled` defaults to `false` and `aiVoiceCallingEnabled` defaults to `false`.
4. Confirm approved `TelephonyRateCard` rows exist via `POST /api/v1/admin/telephony/rate-cards`.
5. Run one controlled test call to an authorized test number before opening outbound calling to any tenant.
