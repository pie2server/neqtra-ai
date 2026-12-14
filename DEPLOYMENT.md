# DEPLOYMENT.md — Production Build & Infrastructure Requirements

## 1. Infrastructure Prerequisites

- **Runtime**: Node.js `>= 20.0.0` (ESM modules across `@neqtra/api` and workspace packages)
- **Database**: PostgreSQL `15+` (verified locally on PostgreSQL `17-alpine`)
- **Queue / Cache (Recommended for Production Workers)**: Redis `7+` (`REDIS_URL`)
- **Object Storage (Optional for large uploads)**: S3-compatible bucket (`S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION`)

---

## 2. Production Build Commands

```bash
# Install workspace dependencies cleanly
npm ci

# Generate Prisma Client and compile all packages + frontend bundle
npm run db:generate
npm run db:deploy
npm run build

# Verify zero type errors across all 7 workspace packages
npm run typecheck
```

Static frontend build outputs to `apps/web/dist/`. Backend compiled JS outputs to `apps/api/dist/` and `packages/*/dist/`.

---

## 3. Required Environment Variables (Zero Secret Values Included)

Configure in process environment or deployment secrets manager (see `.env.example`):

- **Core Server & CORS**:
  - `NODE_ENV=production`
  - `PORT` (default `4000`)
  - `APP_URL`, `API_URL`, `CORS_ORIGINS` (comma-separated allowed browser origins)
- **Database & Cache**:
  - `DATABASE_URL`
  - `REDIS_URL`
- **Cryptographic Keys & Auth**:
  - `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`
  - `ENCRYPTION_KEY` (exactly 64 hex chars / 32 bytes for AES-256-GCM integration & BYOK credential encryption)
- **LLM Providers (at least one key or tenant BYOK)**:
  - `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`
- **OAuth Apps (only required if enabling direct OAuth mailboxes/calendars)**:
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
  - `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI`
- **Billing Providers (required when enabling live checkout/webhooks)**:
  - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- **External Automation**:
  - `N8N_BASE_URL`, `N8N_API_KEY`
