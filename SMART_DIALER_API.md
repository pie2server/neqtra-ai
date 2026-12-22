# NEQTRA AI — Smart Dialer REST API Reference

All routes are mounted under `/api/v1/dialer` and require `Authorization: Bearer <jwt>`, `X-Organization-Id`, and `X-Workspace-Id` headers.

## Health & Softphone (Stage 2)
- `GET /api/v1/dialer/health` — Live Asterisk ARI + Dograh OSS v1.55.0 health & WebRTC signaling metadata.
- `GET /api/v1/dialer/sip-credentials` — Restricted per-user SIP registration credentials + ephemeral HMAC `coturn` ICE servers.
- `GET /api/v1/dialer/endpoints` — Live PJSIP endpoint statuses from Asterisk ARI.

## Call Queue, Imports & Power Dialer (Stages 3–4)
- `GET /api/v1/dialer/leads?tab=dialer|sequence&search=&page=1&limit=25` — Paginated, searchable queue leads.
- `POST /api/v1/dialer/leads` — Add a lead (E.164 validated, DNC checked).
- `POST /api/v1/dialer/leads/sync-crm` — Sync existing workspace CRM contacts with valid phone numbers into the queue.
- `POST /api/v1/dialer/leads/import-preview` — Preview & validate CSV import rows with `libphonenumber-js` E.164 parsing, duplicates, and DNC checks.
- `POST /api/v1/dialer/leads/import` — Commit validated CSV lead import into a dialer list.
- `POST /api/v1/dialer/leads/sync-sequences` — Sync active sales sequence leads with phone numbers into the queue.
- `PATCH /api/v1/dialer/leads/assign` — Bulk assign leads to an SDR.
- `POST /api/v1/dialer/leads/remove` — Bulk remove leads from queue.
- `POST /api/v1/dialer/callbacks` — Schedule a callback task (emits `callback.scheduled` webhook).
- `GET /api/v1/dialer/sessions/active` — Current active/paused Power Dialer session & reserved lead.
- `POST /api/v1/dialer/sessions` — Start a sequential Power Dialer session.
- `POST /api/v1/dialer/sessions/:id/{next,pause,resume,stop}` — Sequential queue progression and controls.

## Calls, Controls & Logs (Stage 3)
- `POST /api/v1/dialer/calls` — Initiate an authorized outbound call (`MANUAL`, `CLICK_TO_CALL`, `POWER_DIALER`).
- `GET /api/v1/dialer/calls` — Paginated, filterable Call Logs (excludes soft-deleted recordings).
- `GET /api/v1/dialer/calls/export` — Authorized CSV export of workspace Call Logs.
- `GET /api/v1/dialer/calls/:id` — Full call detail with events, dispositions, active recordings, transcript, and AI summary.
- `POST /api/v1/dialer/calls/:id/disposition` — Save call disposition (`DO_NOT_CALL` immediately updates `DoNotCallEntry`, revokes consent, emits `lead.opted_out`).
- `POST /api/v1/dialer/calls/:channelId/{hangup,hold,resume,transfer}` — Live ARI call controls.

## Dograh AI Voice Agents & Calendar Tools (Stage 5)
- `GET /api/v1/dialer/voice-providers` — STT/LLM/TTS capability catalog + live Dograh health.
- `GET /api/v1/dialer/dograh/workflows` — Fetch configured workflows from self-hosted Dograh.
- `GET|POST /api/v1/dialer/voice-agents`, `PATCH|DELETE /api/v1/dialer/voice-agents/:id` — Manage tenant voice agents & versions.
- `POST /api/v1/dialer/ai-calls` — Credit-reserved, policy-guarded AI voice call via Dograh v1.55.0.
- `POST /api/v1/dialer/ai-calls/:callSessionId/{sync,opt-out}` — Sync Dograh run status or trigger immediate opt-out.
- `GET /api/v1/dialer/voice-tools/availability` — Check verified calendar slots.
- `POST /api/v1/dialer/voice-tools/book-meeting` — Book verified meeting via existing `booking.service.ts` (emits `meeting.booked` webhook).

## Recordings, Transcription & AI Analysis (Stage 6)
- `GET /api/v1/dialer/recording-status` — Reports configuration status for private S3/MinIO storage and `WHISPER_SERVICE_URL`.
- `POST /api/v1/dialer/calls/:id/recording/upload-url` — Issue 5-min SigV4 `PUT` URL (requires `recordingEnabled`).
- `POST /api/v1/dialer/calls/:id/recording` — Register uploaded private recording (enforces tenant prefix & `consentVerified`).
- `GET /api/v1/dialer/calls/:id/recording/playback-url` — Issue 5-min SigV4 `GET` URL (`CALL_RECORDING_ACCESSED` audited).
- `DELETE /api/v1/dialer/calls/:id/recording/:recordingId` — Soft-delete recording (`CALL_RECORDING_DELETED` audited).
- `POST /api/v1/dialer/calls/:id/transcribe` — Transcribe recording via self-hosted `faster-whisper`.
- `POST /api/v1/dialer/calls/:id/transcript` — Persist authorized transcript text & speaker segments.
- `POST /api/v1/dialer/calls/:id/analyze` — Metered AI call summary & qualification extraction (1 credit).

## Unified Inbox, CRM Sync & Signed n8n Webhooks (Stage 7)
- `POST /api/v1/dialer/calls/:id/sync-inbox` — Sync call session into Unified Inbox (`channel: 'phone'`) & `ActivityEvent` timeline.
- `POST /api/v1/dialer/calls/:id/sync-crm` — Idempotently sync call activity to connected **HubSpot** (`/crm/v3/objects/calls`) and **GoHighLevel** (`/contacts/:id/notes`) integrations.
- `GET /api/v1/dialer/webhook-events` — List supported event names and recent signed `WebhookDelivery` logs.
- `POST /api/v1/dialer/calls/:id/dispatch-webhook` — Manually dispatch/replay a signed Smart Dialer webhook event (`X-Neqtra-Signature`, `X-Neqtra-Event`, `X-Idempotency-Key`).

### Supported Signed Webhook Events
`call.started`, `call.answered`, `call.completed`, `call.failed`, `call.transcribed`, `call.analyzed`, `lead.qualified`, `lead.opted_out`, `meeting.booked`, `callback.scheduled`.

## Numbers, Calling Policy & DNC
- `GET|POST /api/v1/dialer/numbers`, `PATCH|DELETE /api/v1/dialer/numbers/:id`
- `GET|PATCH /api/v1/dialer/settings`
- `GET|POST /api/v1/dialer/dnc`, `DELETE /api/v1/dialer/dnc/:id`
