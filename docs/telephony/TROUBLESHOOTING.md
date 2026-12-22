# NEQTRA AI — Local Telephony Troubleshooting (Stage 1)

## 1. Softphone Registration Fails (`401 Unauthorized`)
- **Cause**: Password mismatch between `.env.telephony` (used by `neqtra-asterisk`) and root `.env` (used by `apps/api`).
- **Fix**: Ensure `SIP_TEST_1001_PASSWORD` and `SIP_TEST_1002_PASSWORD` match in both `.env.telephony` and `.env`, then recreate Asterisk and restart the API:
  ```bash
  docker compose -f docker-compose.telephony.yml --env-file .env.telephony up -d --force-recreate asterisk
  ```

## 2. `1001 → 1002` Fails Immediately With Empty Endpoint
- **Cause**: `envsubst` without an allowlist strips Asterisk's `${EXTEN}` dialplan variable.
- **Verification**:
  ```bash
  docker exec neqtra-asterisk asterisk -rx "dialplan show neqtra-webrtc-outbound"
  ```
  Confirm `_100[1-2]` shows `Dial(PJSIP/${EXTEN},30,S(600))`.

## 3. Browser Microphone Blocked
- **Cause**: `navigator.mediaDevices.getUserMedia` requires `https://` or `http://localhost` / `http://127.0.0.1`. Opening the app over a LAN IP (`http://192.168.x.x:5173`) causes Chrome to block microphone access.
- **Fix**: Access the app at `http://localhost:5173/app/smart-dialer` for local testing, or configure HTTPS with a valid TLS certificate for remote access.

## 4. `neqtra-coturn` Shows `unhealthy`
- **Cause**: Using `turnutils_uclient -h` as a Docker healthcheck exits non-zero.
- **Fix**: `docker-compose.telephony.yml` uses `turnutils_stunclient 127.0.0.1 >/dev/null 2>&1 || exit 1`. Verify manually:
  ```bash
  docker exec neqtra-coturn turnutils_stunclient 127.0.0.1
  ```

## 5. No Audio / One-Way Audio in Local Docker Desktop
- Verify UDP RTP ports `10000-10099/udp` are mapped on `neqtra-asterisk` and not blocked by macOS firewall.
- Check live RTP stats in Asterisk during a call:
  ```bash
  docker exec neqtra-asterisk asterisk -rx "pjsip show channels"
  docker exec neqtra-asterisk asterisk -rx "rtp set debug on"
  ```

## 6. Outbound PSTN Numbers (`+1...`, `+91...`) Play "No Service"
- **Expected in Stage 1**: Real PSTN termination is intentionally disabled in Stage 1 local mode. Only `*43`, `1001`, and `1002` are permitted until a licensed SIP trunk is configured.
