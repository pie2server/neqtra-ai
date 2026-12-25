# NEQTRA AI — WebRTC & SIP.js Browser Softphone Setup (Stage 2)

## How Browser Calling Works
1. The browser loads `/app/smart-dialer` and mounts the isolated `WebRtcSoftphone` component (`sip.js@0.21.2`, MIT).
2. Clicking **Register Softphone** requests microphone permission and calls `GET /api/v1/dialer/sip-credentials`.
3. NEQTRA API returns:
   - Restricted per-user SIP credentials (never shared trunk or ARI admin credentials).
   - Time-limited HMAC `coturn` STUN/TURN ICE credentials (generated server-side with `TURN_STATIC_SECRET`).
4. `SIP.js` registers over WebSocket (`ws://127.0.0.1:8088/ws` locally; `wss://sip.neqtra.com:8089/ws` in production) and negotiates encrypted DTLS-SRTP audio with Asterisk.

## Step-by-Step Local Audio Verification

### Test 1 — Echo Audio Test (`*43`)
1. Start Asterisk + coturn (`docker compose -f docker-compose.telephony.yml --env-file .env.telephony up -d --build`).
2. Open `http://localhost:5173/app/smart-dialer`.
3. Select **Ext 1001** and click **Register Softphone** (allow microphone access).
4. Once the badge turns green (**registered**), click **Echo Audio Test (`*43`)**.
5. Speak into your microphone — you should hear Asterisk's echo prompt and your own voice echoed back in real time. Test **Mute**, **Hold/Resume**, and **End Call**.

### Test 2 — Browser-to-Browser Call (`1001` ↔ `1002`)
1. Open Tab A on `http://localhost:5173/app/smart-dialer` → select **Ext 1001** → **Register Softphone**.
2. Open Tab B on `http://localhost:5173/app/smart-dialer` → select **Ext 1002** → **Register Softphone**.
3. In Tab A, click **Extension 1002** to dial.
4. In Tab B, the **Incoming Call** banner appears — click **Answer** and verify two-way audio, timer, Mute, Hold, DTMF keypad, and Hang Up.
