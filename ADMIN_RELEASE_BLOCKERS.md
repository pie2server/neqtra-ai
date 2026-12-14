# Neqtra AI — Admin Release Blockers

## Assessment Summary
The Unified Super Admin Control Center is functionally complete for local/staging verification (`24/24` Vitest files, `200/200` tests passing, `7/7` builds & typechecks passing, all `/admin/*` UI routes verified in browser with zero console errors). However, **production readiness cannot be declared** until the external configuration, infrastructure hardening, and live integration blockers below are resolved.

---

## Prioritized Release Blockers

### Blocker 1 (CRITICAL — External Config): External Storage & Vendor Credentials Unconfigured
- **Observed State**: On `/admin/system-health`, S3 Storage reports `Unconfigured (Bucket: neqtra-uploads)`. External billing (`STRIPE_*`, `RAZORPAY_*`), AI (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`), email OAuth (`GOOGLE_*`, `MICROSOFT_*`), and outbound provider API keys are absent from local `.env`.
- **Impact**: Real S3 file backup checks, live AI provider tests from `/admin/ai`, live Stripe/Razorpay plan/refund webhooks, and live email/calendar sync remain unverified against production vendor sandboxes (`BLOCKED` / `PARTIALLY IMPLEMENTED` in feature matrix).
- **Resolution**: Provision staging/production secrets per `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md` and run `LIVE_INTEGRATION_VALIDATION.md` before customer launch.

### Blocker 2 (HIGH — Security): Dedicated Staging/Production Cryptographic Secrets & Network Hardening
- **Observed State**: Local environment uses development `.env` keys (`JWT_SECRET`, `ENCRYPTION_KEY`) and unencrypted local Docker PostgreSQL (`localhost:5433`) and Redis (`127.0.0.1:6379`).
- **Impact**: Staging/production deployments must not reuse development secrets or unauthenticated non-TLS Redis/PostgreSQL connections.
- **Resolution**: Configure unique high-entropy `JWT_SECRET`, 32-byte `ENCRYPTION_KEY`, managed TLS PostgreSQL, Redis AUTH + TLS + `noeviction` AOF persistence, and strict CORS `FRONTEND_URL`.

### Blocker 3 (MEDIUM — Automated Operations Coverage): Deep Mutation Tests for `/admin/agents` & `/admin/workflows` Actions
- **Observed State**: `/admin/agents` and `/admin/workflows` (including execution retry and cancel endpoints) rendered cleanly in live browser QA (`HTTP 200`), and `admin-control-center.test.ts` verified RBAC/overview/orgs/credits/integrations/impersonation/settings, but `POST /admin/workflows/executions/:id/retry` and `/cancel` are not yet asserted in `admin-control-center.test.ts` (`IMPLEMENTED, VERIFICATION PENDING` in feature matrix).
- **Resolution**: Add targeted Supertest integration specs in `admin-control-center.test.ts` asserting `retry` idempotency and `cancel` state transitions on `WorkflowExecution`.

### Blocker 4 (LOW — UI Polish): Non-Blocking Visual Polish Items from Browser QA
- Native `<select>` height/baseline vertical alignment variance on macOS Chromium in filter bars (`AdminOrganizationsPage.tsx`, `AdminGovernancePages.tsx`).
- Literal backtick characters in plain UI description copy (`AdminPlansPage.tsx`, `AdminFeatureFlagsPage.tsx`).
- Add React Testing Library smoke render tests under `@neqtra/web` for `AdminLayout` and `ImpersonationBanner` alongside the existing store/client unit suite.
