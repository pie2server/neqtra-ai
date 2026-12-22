# NEQTRA AI — Dograh AI Integration Guide (Verified Local Docker Instance)

## Installed Local Environment (Verified 2026-12-19)
- **Container**: `dograh-api-1` (`ghcr.io/dograh-hq/dograh-api:latest`)
- **Verified Version**: `1.55.0` (`edition: community`, `deployment_mode: oss`, `auth_provider: local`)
- **Compose Project**: `/Users/medavarapu/dograh/docker-compose.yaml`
- **API Base URL**: `http://127.0.0.1:8000`
- **Companion MinIO S3 Storage**: `minio` (`127.0.0.1:9000` API, `127.0.0.1:9001` Console)
- **Docker Network**: `dograh_app-network`

> **No duplicate Dograh containers are created.** NEQTRA AI connects directly to your existing Dograh instance over `http://127.0.0.1:8000` (with NEQTRA AI remaining the sole customer-facing UI and control plane).

## Verified Dograh v1.55.0 API Endpoints Used by NEQTRA AI
Inspected directly from `GET http://127.0.0.1:8000/api/v1/openapi.json`:
- `GET /api/v1/health` — Service version, edition, and health check
- `GET /api/v1/health/active-calls` — Live concurrent AI voice call count
- `GET /api/v1/workflow/fetch` — List configured voice agent workflows
- `POST /api/v1/workflow/{workflow_id}/runs` — Create workflow run (`{ mode, name }` → returns `id`)
- `POST /api/v1/telephony/initiate-call` — Initiate an authorized outbound AI voice call using verified `InitiateCallRequest` (`workflow_id`, `workflow_run_id`, `phone_number`, `telephony_configuration_id`, `from_phone_number_id`)
- `GET /api/v1/workflow/{workflow_id}/runs/{run_id}` — Retrieve execution status, transcript URL, recording URL, and gathered context
- `GET /api/v1/organizations/telephony-configs` — Discover Dograh telephony configurations
- `GET /api/v1/user/configurations/voices/{provider}` — List available voices per provider
- `POST /api/v1/workflow-recordings/transcribe` — Trigger recording transcription

## Configuration
Add to your root `.env` (never commit real API keys):
```env
DOGRAH_API_URL=http://127.0.0.1:8000
DOGRAH_API_KEY=<your-local-dograh-bearer-token-when-calling-authenticated-endpoints>
```

## Starting Your Existing Dograh Stack
```bash
docker start dograh-postgres-1 dograh-redis-1 minio dograh-api-1
```
Then open `/app/smart-dialer` in NEQTRA AI — the top status bar will automatically display **`Dograh v1.55.0 · Xms`**.
