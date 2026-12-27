# Local Setup, Database & Testing Runbook

Practical reference for running, migrating, seeding, and testing `neqtra-ai` locally.

---

## 1. Environment Variables (`.env`)

Copy `.env.example` to `.env` at the repository root (`.env` is gitignored):

| Group | Variables | Notes |
|---|---|---|
| **Server & URLs** | `NODE_ENV`, `PORT`, `APP_URL`, `API_URL`, `CORS_ORIGINS` | API defaults to `PORT=4000`; Vite dev server runs on `5173` and proxies `/api` to `http://localhost:4000`. |
| **Database & Cache** | `DATABASE_URL`, `REDIS_URL` | PostgreSQL connection string (e.g., `postgresql://neqtra:neqtra_dev_password@localhost:5433/neqtra_ai?schema=public`). |
| **Auth & Crypto** | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `ENCRYPTION_KEY` | `ENCRYPTION_KEY` must be 64 hex chars (32 bytes) for AES-256-GCM secret encryption. |
| **AI Providers** | `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL` | Optional platform fallbacks; organizations can also store encrypted BYOK providers in DB. |
| **OAuth & Mail** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI` | Required for live Gmail/Outlook OAuth flows. |
| **Billing** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Required for live Stripe/Razorpay checkout & webhook verification. |
| **Storage & n8n** | `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION`, `N8N_BASE_URL`, `N8N_API_KEY` | Optional S3 object storage & n8n integration. |

---

## 2. Local PostgreSQL Setup (Docker)

If you don't already have PostgreSQL running locally:

```bash
docker run -d \
  --name neqtra-postgres \
  -e POSTGRES_USER=neqtra \
  -e POSTGRES_PASSWORD=neqtra_dev_password \
  -e POSTGRES_DB=neqtra_ai \
  -p 127.0.0.1:5433:5432 \
  postgres:17-alpine
```

Verify connectivity:
```bash
docker exec neqtra-postgres pg_isready -U neqtra -d neqtra_ai
```

---

## 3. Prisma Migrations & Seeding

All root scripts wrap `@neqtra/database`:

```bash
# Regenerate Prisma Client after schema.prisma edits
npm run db:generate

# Create and apply a new migration during development
npm run db:migrate

# Apply existing migrations (safe for CI / fresh DBs)
npm run db:deploy

# Upsert default Plans, AI Providers/Models, AI Tools, and Roles
npm run db:seed
```

### Creating a Super Admin Locally
Sign up through `/register` (or `POST /api/v1/auth/register`), then promote the user in PostgreSQL:

```bash
docker exec neqtra-postgres psql -U neqtra -d neqtra_ai \
  -c "UPDATE \"User\" SET \"isPlatformAdmin\" = true, \"adminPermissions\" = ARRAY['*'] WHERE email = 'you@example.com';"
```

New admins have no admin permissions by default (`adminPermissions = []`). The first (bootstrap) admin needs `'*'` set explicitly as above; after that, grant scoped permissions from the admin console. Admins cannot change their own permissions.

---

## 4. Running the Dev Servers

```bash
# API server with tsx watch (http://localhost:4000, public API docs at http://localhost:5173/docs.html)
npm run dev:api

# Frontend Vite dev server (http://localhost:5173)
npm run dev:web
```

Health check:
```bash
curl http://localhost:4000/api/v1/health
```
Expected response when PostgreSQL is reachable:
```json
{"success":true,"data":{"status":"healthy","service":"neqtra-api","database":"connected"}}
```

---

## 5. Running Tests & Checks

```bash
# Full build across all workspace packages
npm run build

# Strict TypeScript check across all 7 workspaces
npm run typecheck

# Run all Vitest suites in apps/api (requires live PostgreSQL)
npm run test
```

Run a single API test file:
```bash
npm --workspace=@neqtra/api exec -- vitest run src/stage1.test.ts
```

Existing integration test suites in `apps/api/src/`:
- `stage1.test.ts` — Auth, RBAC, multi-tenancy & isolation
- `stage2.test.ts` — Inbox, contacts, leads CRM, pipelines & team
- `stage3.test.ts` — AI providers, agents, playground, approvals & RAG
- `stage4.test.ts` — Integrations hub, OAuth/PKCE, webhooks & meetings
- `stage5.test.ts` — Visual workflows, DAG execution, sequences & notifications
- `stage6.test.ts` — Analytics, usage quotas, Stripe/Razorpay webhooks, reports, API keys & admin
- `admin-dashboard.test.ts` — Super admin controls & `/auth/runtime` flag/plan sync

---

## 6. Common Troubleshooting

- **Vite `/api` returns `500 Internal Server Error`**: Ensure `@neqtra/api` is running on the target port configured in `apps/web/vite.config.ts` (`http://localhost:4000`) and both `dev:api` and `dev:web` can bind/connect on loopback.
- **`P1001: Can't reach database server at localhost:5433`**: Check `docker ps` to confirm `neqtra-postgres` is running and `DATABASE_URL` in `.env` matches the host port.
- **Type errors in `apps/api` or `apps/web` after editing `packages/*`**: Run `npm run build` so `@neqtra/types`, `@neqtra/shared`, and `@neqtra/database` emit fresh `dist/` declarations.
