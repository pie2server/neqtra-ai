# PACKAGE TEST COVERAGE REPORT — NEQTRA AI

**Date:** 2026-12-12  
**Test Runner:** Vitest `v2.1.9` executed via root `npm run test` (`npm --workspaces --if-present run test`) after all final code changes (`task-1621`).

---

## 1. Cross-Workspace Execution Summary

| Workspace | Test Files | Tests Passed | Duration | Scope Covered |
| :--- | :--- | :--- | :--- | :--- |
| `@neqtra/api` (`apps/api`) | 13 / 13 passed | 62 / 62 passed | `3.75s` | Full API integration tests against live Postgres 16 + Redis 7, 2-process OS BullMQ workers, P0 remediation, Stage 1–6 journeys, Admin, External REST/MCP, and `security-hardening.test.ts` (SSRF, IDOR, CSV injection). |
| `@neqtra/ai-engine` (`apps/ai-engine`) | 1 / 1 passed | 4 / 4 passed | `273ms` | `ai-engine.test.ts`: Prompt injection/opt-out/complaint/keyword detectors, `<untrusted_data>` delimiter sanitization, reply grounding guards (unverified pricing/meeting confirmation), RAG chunking/embeddings/cosine ranking, classification, deterministic lead scoring & `MockAIProviderTransport`. |
| `@neqtra/web` (`apps/web`) | 1 / 1 passed | 4 / 4 passed | `233ms` | `web.test.ts`: `useAuthStore` session/org/workspace switching & logout reset, `api` HTTP client tenant headers + transparent `401` refresh & retry + failed-refresh session clearing, `useToastStore` push/dismiss, Tailwind `cn()` helper. |
| `@neqtra/integrations` (`packages/integrations`) | 1 / 1 passed | 4 / 4 passed | `262ms` | `integrations.test.ts`: OAuth2 PKCE S256 verifier/challenge generation, HMAC verification across `neqtra-v1`, `slack-v0`, `hubspot-v3`, and `hmac-sha256` with 5-min replay protection, 27-entry `PROVIDER_CATALOG` metadata & adapter validation, distributed rate-limiter hook invocation & HTTP `429` retry backoff. |
| **TOTAL (All Tested Workspaces)** | **16 / 16 passed** | **74 / 74 passed** | — | **0 failed, 0 skipped.** |

*Note: Workspace packages `@neqtra/types`, `@neqtra/shared`, and `@neqtra/database` are validated via strict TypeScript builds (`npm run build`), `npm run typecheck`, `prisma validate`, and `@neqtra/api` runtime integration tests.*

---

## 2. Files Added / Updated for Package Coverage

- `apps/api/src/security-hardening.test.ts` (3 security regression tests covering `ssrf.ts`, `inbox.routes.ts` cross-tenant idempotency IDOR, and `csv.ts` formula neutralization)
- `packages/integrations/src/integrations.test.ts` (+ `package.json` `"test"` script & `tsconfig.json` `"exclude"`)
- `apps/ai-engine/src/ai-engine.test.ts` (+ `package.json` `"test"` script & `tsconfig.json` `"exclude"`)
- `apps/web/src/web.test.ts` (+ `package.json` `"test"` script)
- Root `package.json` updated `"build"` script to build all 7 packages in topological order (`types -> shared -> database -> integrations -> ai-engine -> api -> web`).

---

## 3. Remaining Coverage Gaps (Recommended Next)

1. Component-level DOM interaction tests for `apps/web` complex UI pages (`AutomationPage.tsx` drag-and-drop canvas, `LeadsPage.tsx` column persistence, `InboxPage.tsx` approval actions) using `@testing-library/react` + `jsdom` or Playwright E2E in CI.
2. Live external sandbox test runbook execution (`STAGING_INTEGRATION_CHECKLIST.md`) with real test-mode vendor tokens (non-mocked HTTP).
