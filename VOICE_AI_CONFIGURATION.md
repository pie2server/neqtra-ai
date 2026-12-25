# NEQTRA AI — Voice AI Provider Configuration & Safety Guide (Stage 5)

## 1. Architecture Overview
NEQTRA AI orchestrates autonomous voice calls through your self-hosted **Dograh OSS `v1.55.0`** instance (`http://127.0.0.1:8000`) while keeping NEQTRA AI as the sole customer-facing UI, policy engine, credit ledger, and calendar booking verifier.

**Default Safety Posture**:
- `CallingPolicy.aiVoiceCallingEnabled` defaults to **`false`**.
- New `VoiceAgent` records default to **`enabled: false`**.
- Calls require an active, verified tenant-owned Caller ID, passing DNC/consent checks, lead local-timezone calling hours, and atomic pre-call credit reservation (`SELECT ... FOR UPDATE` on `Subscription`).
- Failed Dograh initiation calls automatically refund reserved credits idempotently and mark the call `FAILED` — calls are never fabricated.

## 2. Configurable Voice Pipeline Providers

| Layer | Provider ID | Type | License | Env Variable | Notes |
| --- | --- | --- | --- | --- | --- |
| **STT** | `faster-whisper` | Self-hosted | MIT | `WHISPER_SERVICE_URL` | Great for post-call CPU transcription; GPU recommended for streaming <800ms latency. |
| **STT** | `deepgram` | Cloud | Commercial API | `DEEPGRAM_API_KEY` | Low-latency streaming STT inside Dograh. |
| **STT** | `openai-whisper-cloud` | Cloud | Commercial API | `OPENAI_API_KEY` | Cloud transcription fallback. |
| **LLM** | `neqtra-gateway` | Internal | NEQTRA | *(reuses org AI config)* | Enforces existing NEQTRA AI budgets & provider keys. |
| **LLM** | `ollama` | Self-hosted | MIT *(check weights)* | `OLLAMA_BASE_URL` | Verify per-model license (Apache-2.0 Qwen/Mistral vs Llama Community License). |
| **LLM** | `openai-compatible` | Cloud | Commercial API | `OPENAI_API_KEY` | Low-latency streaming LLM endpoint. |
| **TTS** | `piper` | Self-hosted | GPL-3.0-or-later | `PIPER_TTS_URL` | Isolated HTTP service; `CC-BY-NC` voice IDs are blocked automatically. |
| **TTS** | `elevenlabs` | Cloud | Commercial API | `ELEVENLABS_API_KEY` | Voice cloning requires explicit authorization. |
| **TTS** | `cartesia` | Cloud | Commercial API | `CARTESIA_API_KEY` | Ultra-low-latency streaming TTS. |

## 3. Verified Dograh OSS `v1.55.0` Call Flow
1. `POST /api/v1/workflow/{workflow_id}/runs` with `{ mode: "outbound", name: "neqtra-<shortId>" }` (returns `run.id`).
2. `POST /api/v1/telephony/initiate-call` with verified `InitiateCallRequest`:
   ```json
   {
     "workflow_id": 12,
     "workflow_run_id": 456,
     "phone_number": "+14155552671",
     "telephony_configuration_id": null,
     "from_phone_number_id": null
   }
   ```
3. Sync run outcome via `POST /api/v1/dialer/ai-calls/:callSessionId/sync` (calls `GET /api/v1/workflow/{workflow_id}/runs/{run_id}`).
4. Auth headers supported by Dograh: `Authorization: Bearer <key>` and `X-API-Key: <key>` (configure `DOGRAH_API_KEY` in root `.env`).

## 4. Prompt-Injection Defense & Verified Calendar Booking
- `buildSafeVoiceAgentPrompt()` wraps all lead metadata & prior notes inside `<untrusted_lead_data>...</untrusted_lead_data>` delimiters and enforces self-identification, opt-out handling, and zero hallucinated pricing/availability.
- **Calendar Tool Endpoints**:
  - `GET /api/v1/dialer/voice-tools/availability` — Real workspace booking slots (`getBookingPage` + `getSlots`).
  - `POST /api/v1/dialer/voice-tools/book-meeting` — Advisory-locked `bookMeeting()`. Returns `verified: true` **only** when the connected calendar provider confirmed the event (`status === 'CONFIRMED'`); otherwise saves as `PROPOSED` with `verified: false`.
