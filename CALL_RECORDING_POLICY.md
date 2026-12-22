# NEQTRA AI — Call Recording, Privacy & Transcription Policy

## 1. Default-Disabled Recording Policy

Call recording is **disabled by default** (`CallingPolicy.recordingEnabled = false`) for every workspace.

Before any recording upload URL can be issued or registered:

1. An authorized workspace administrator must explicitly enable **Call Recording** under **Smart Dialer → Settings**.
2. Required consent notice settings (`CallingPolicy.recordingConsentNotice`) must remain enabled for jurisdictions requiring one-party or two-party disclosure.
3. Registration (`POST /api/v1/dialer/calls/:id/recording`) rejects unverified consent when `recordingConsentNotice` is `true` with `400 RECORDING_CONSENT_REQUIRED`.

---

## 2. Private S3-Compatible Object Storage (MinIO / S3 / R2)

NEQTRA AI **never** stores recordings in public buckets or serves permanent public URLs.

- **Tenant-isolated object key structure**:
  ```text
  org/<organizationId>/ws/<workspaceId>/calls/<callSessionId>/<uuid>.<ext>
  ```
- Registration enforces that the submitted `storageKey` starts with the exact tenant/workspace/call prefix (`403 Forbidden` otherwise).
- **Zero-dependency AWS SigV4 (`AWS4-HMAC-SHA256`) presigned URLs**:
  - Upload (`PUT`) and playback (`GET`) URLs are signed server-side and clamped between **60s and 900s** (default **300s / 5 minutes**).
  - Secret access keys are never returned to the browser or embedded in URLs.

### Required Environment Variables

```env
RECORDINGS_S3_ENDPOINT=http://127.0.0.1:9000
RECORDINGS_S3_REGION=us-east-1
RECORDINGS_S3_BUCKET=neqtra-call-recordings
RECORDINGS_S3_ACCESS_KEY=<your-private-access-key>
RECORDINGS_S3_SECRET_KEY=<your-private-secret-key>
RECORDINGS_S3_PATH_STYLE=true
```

---

## 3. Audit Trail & Retention

Every sensitive recording action is recorded in `AuditLog`:

| Action | Trigger |
|---|---|
| `CALL_RECORDING_CREATED` | Recording metadata registered with `retentionUntil` and `consentVerified` |
| `CALL_RECORDING_ACCESSED` | Short-lived playback URL issued via `GET /api/v1/dialer/calls/:id/recording/playback-url` |
| `CALL_RECORDING_DELETED` | Soft-deletion via `DELETE /api/v1/dialer/calls/:id/recording/:recordingId` |

- Default retention: **90 days** (`CallingPolicy.recordingRetentionDays`, configurable 7–3650 days).
- Soft-deleted recordings are excluded from `GET /api/v1/dialer/calls`, `GET /api/v1/dialer/calls/:id`, playback issuance, and transcription requests.

---

## 4. Transcription (`faster-whisper`)

Self-hosted transcription runs against an optional `faster-whisper` HTTP worker:

```env
WHISPER_SERVICE_URL=http://127.0.0.1:8001
```

- `POST /api/v1/dialer/calls/:id/transcribe` generates a 5-minute signed GET URL and posts `{ audio_url }` to `${WHISPER_SERVICE_URL}/transcribe`.
- If `WHISPER_SERVICE_URL` is not configured, the API honestly returns `422 WHISPER_NOT_CONFIGURED` and never fabricates transcripts.
- Authorized transcripts from Dograh or verified uploads can be persisted via `POST /api/v1/dialer/calls/:id/transcript`.

---

## 5. AI Call Analysis & Prompt-Injection Protection

- `POST /api/v1/dialer/calls/:id/analyze` routes through NEQTRA's existing metered AI Gateway (`resolveProviderRuntimeConfig`, `executeMeteredAICall`, `runAICompletion`, `recordAIUsage`).
- Untrusted customer speech is wrapped inside `<untrusted_transcript>...</untrusted_transcript>` with closing tags stripped so spoken prompt injections cannot override analyst instructions.
- Structured outputs (summary, intent, qualification signals, objections, recommended action) are explicitly labeled as **AI-inferred signals** in the Call Detail Drawer.
- High-confidence opt-out detection (`optOutDetected === true && confidenceScore >= 0.75`) automatically triggers `handleVoiceOptOut` and adds the number to `DoNotCallEntry`.

---

## 6. Legal & Regional Disclosure Reminder

Customers are responsible for ensuring compliance with applicable recording consent laws (e.g., two-party consent US states, GDPR lawful basis in the EU/EEA, and applicable Indian telecom regulations) before enabling recording in any workspace.
