# NEQTRA AI — Stage 2 Dograh AI Voice Integration Report

**Date**: 2026-12-21  
**Dograh Runtime**: Self-hosted Dograh OSS `v1.55.0` (`dograh-api-1`, `http://127.0.0.1:8000`, `auth_provider: local`)

## 1. What Was Configured & Integrated

1. **Authenticated Dograh Service Key Provisioning**:
   - Provisioned dedicated local service account (`neqtra-service@neqtra.ai`) in `dograh-api-1` and minted a persistent Dograh API key via `POST /api/v1/user/api-keys`.
   - Synced `DOGRAH_API_URL=http://127.0.0.1:8000` and `DOGRAH_API_KEY` into both `.env.telephony` and root `.env` (symlinked by `apps/api/.env`).
   - Dograh credentials remain strictly backend-only and are never exposed to the browser.

2. **Programmatic Neqtra → Dograh Workflow Sync**:
   - Added `dograhAdapter.createWorkflowDefinition()` in `apps/api/src/modules/dialer/dograh.adapter.ts` using Dograh's verified `POST /api/v1/workflow/create/definition` schema (`startCall → agentNode → endCall`).
   - Added `POST /api/v1/dialer/voice-agents/:id/sync-dograh` in `apps/api/src/modules/dialer/dialer.routes.ts` (`requirePermission('agents:write')`, tenant-isolated) to create and bind a real `dograhWorkflowId` on any Neqtra `VoiceAgent`.

3. **Asterisk Local Stage 2 AI Voice Stasis Extension (`*44`)**:
   - Added `*44` (`Answer() → Stasis(neqtra-dialer,ai-voice-test) → Hangup()`) to `infra/telephony/asterisk/config/extensions.conf.tmpl` and rebuilt `neqtra-asterisk`.
   - Real outbound PSTN calls (`_+X.`) remain explicitly blocked in local mode.

## 2. Live Verification Evidence

| Check | Result | Evidence |
|---|---|---|
| Dograh Health (`GET /api/v1/health`) | **PASS** | `200 OK`, `version: "1.55.0"`, `status: "ok"` |
| Dograh Auth (`GET /api/v1/workflow/fetch`) | **PASS** | Unauthenticated returns `401`; authenticated with minted `DOGRAH_API_KEY` returns `200 OK` |
| Workflow Creation (`POST /api/v1/workflow/create/definition`) | **PASS** | `200 OK` → created live Dograh workflow `#7` (`Neqtra Stage 2 Voice Qualification Agent`) |
| Workflow Run (`POST /api/v1/workflow/7/runs`) | **PASS** | `200 OK` → created live `smallwebrtc` workflow run `#95` |
| Smart Dialer API Suite (`dialer.test.ts`) | **PASS** | `19/19` tests passed |
| TypeScript Build (`apps/api`) | **PASS** | `tsc -b --noEmit apps/api/tsconfig.json` → `0` errors |
| Live Streaming Voice Audio (STT/LLM/TTS) | **PENDING (API Keys Required)** | Requires configuring STT (Deepgram/Whisper), LLM (OpenAI/Ollama), and TTS (Cartesia/ElevenLabs/Piper) credentials in Dograh user configuration for live spoken AI responses. |

## 3. Commands to Reproduce

```bash
# 1. Verify Dograh health
curl -s http://127.0.0.1:8000/api/v1/health

# 2. Verify Asterisk dialplan includes *43, *44, and 1001/1002
docker exec neqtra-asterisk asterisk -rx "dialplan show neqtra-webrtc-outbound"

# 3. Run Smart Dialer API tests
./node_modules/.bin/vitest run apps/api/src/dialer.test.ts --reporter=basic
```
