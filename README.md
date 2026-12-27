# Neqtra AI

**Your AI Sales Team. Always On.**

Multi-tenant Autonomous AI Sales, Unified Inbox, Meeting Booking & Lead Management SaaS platform built with TypeScript, React 18, Express, Prisma/PostgreSQL, and multi-provider LLM orchestration — reconstructed to match the Underfive.ai product experience under Neqtra AI branding.

---

## Tech Stack

- **Frontend (`@neqtra/web`)**: React 18, TypeScript, Vite, Tailwind CSS (`DM Sans`, `Gloock`, `Inter`, `Newsreader`, `JetBrains Mono`), TanStack React Query, Zustand, React Hook Form + Zod, Recharts, Lucide Icons, custom provider SVGs
- **Backend (`@neqtra/api`)**: Node.js (`>=20`), Express, TypeScript, Zod, Pino logger, Helmet, Express Rate Limit, public API docs (`/docs.html`), Internal API (`/api/v1/*`), External REST API (`/api/external/v1/*`), and Streamable HTTP JSON-RPC MCP Server (`/api/mcp`)
- **AI Engine (`@neqtra/ai-engine`)**: Multi-provider LLM abstraction (OpenAI, Google Gemini, Anthropic, Ollama, OpenAI-compatible), intent classification, lead scoring, RAG chunk ranking, and message safety checks
- **Database (`@neqtra/database`)**: PostgreSQL + Prisma ORM (multi-tenant models keyed by `organizationId` and `workspaceId`, UUID primary keys)
- **Shared Packages**: `@neqtra/types`, `@neqtra/shared` (AES-256-GCM encryption, error classes, SHA-256 helpers), `@neqtra/integrations` (channel adapters, provider catalog, OAuth/PKCE, HMAC-SHA256 webhook signing)

---

## Monorepo Layout

```text
neqtra-ai/
├── apps/
│   ├── web/            # React + Vite frontend (public marketing site, /app/*, /admin/*)
│   ├── api/            # Express REST, SSE, External API (/api/external/v1) & MCP (/api/mcp)
│   └── ai-engine/      # Provider routing, classification, RAG, scoring & safety engine
├── packages/
│   ├── database/       # Prisma schema, migrations & seed script
│   ├── integrations/   # Gmail, Outlook, outreach, LinkedIn partners, CRM, calendar & webhooks
│   ├── shared/         # Shared errors, crypto (AES-256-GCM, SHA-256) & slug utilities
│   └── types/          # Shared TypeScript DTOs & RBAC permission helpers
└── docs/               # Stage specs, setup runbook, developer guide & historical artifacts
```

---

## Quick Start (Local Development)

### 1. Prerequisites
- Node.js `>= 20.0.0` and npm
- PostgreSQL (e.g., Docker `postgres:17-alpine`)
- Optional: Redis (queues/caching), Ollama (local LLM)

### 2. Configure Environment
```bash
cp .env.example .env
```
Update `DATABASE_URL` in `.env` to match your local PostgreSQL instance (for example port `5432` or `5433`), and set strong random values for `JWT_SECRET`, `JWT_REFRESH_SECRET`, and a 64-char hex `ENCRYPTION_KEY`. Never commit `.env` or real secrets.

### 3. Install, Migrate & Seed
```bash
npm install
npm run db:generate
npm run db:deploy
npm run db:seed
```

### 4. Start Dev Servers
```bash
# Terminal 1 — API server (http://localhost:4000, public API docs at http://localhost:5173/docs.html)
npm run dev:api

# Terminal 2 — Vite web app (http://localhost:5173, proxies /api -> http://localhost:4000)
npm run dev:web
```

### 5. Build, Typecheck & Test
```bash
npm run build
npm run typecheck
npm run test
```

---

## Engineering & Handover Documentation Index

### Claude Code Handover Suite (Root)
- **[CLAUDE_HANDOVER.md](CLAUDE_HANDOVER.md)** — Executive summary, changed files inventory, acceptance matrix & next phase engineering tasks
- **[ARCHITECTURE.md](ARCHITECTURE.md)** — System boundaries, auth/API-key security, multi-tenancy, SSE & MCP architecture
- **[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)** — Tokens, typography (`DM Sans`, `Gloock`, `Inter`, `Newsreader`, `JetBrains Mono`), palettes & UI primitives
- **[REFERENCE_AUDIT.md](docs/reports/REFERENCE_AUDIT.md)** — Observed reference inventory (`www.underfive.ai`, `app.underfive.ai`, `docs.underfive.ai`) & inaccessible areas
- **[REFERENCE_FIDELITY_REPORT.md](docs/reports/REFERENCE_FIDELITY_REPORT.md)** — Pixel/behavior parity comparison across desktop, tablet & mobile viewports
- **[API_REFERENCE.md](API_REFERENCE.md)** — Internal (`/api/v1/*`), External (`/api/external/v1/*`) & MCP (`/api/mcp`) endpoint contracts
- **[DATABASE.md](DATABASE.md)** — Multi-tenant Prisma models, workspace profile storage & migration notes
- **[INTEGRATIONS.md](INTEGRATIONS.md)** — 23-provider integration catalog, credential storage & honest configuration states
- **[TESTING.md](TESTING.md)** — Vitest/Supertest suite (`8/8` files, `39/39` tests), build/typecheck & browser QA results
- **[DEPLOYMENT.md](DEPLOYMENT.md)** — Production build, Postgres/Redis requirements & required environment variable reference
- **[KNOWN_ISSUES.md](KNOWN_ISSUES.md)** — Documented defects, external provider blockers & unverified runtime edges

### Legacy & Stage Documentation (`docs/`)
- **[Developer Guide](docs/developer-guide.md)** | **[Local Setup & Testing](docs/local-setup-and-testing.md)** | **[Architecture](docs/architecture.md)** | **[Database](docs/database.md)** | **[Roadmap](docs/roadmap.md)** | **[Development Status](DEVELOPMENT_STATUS.md)**
