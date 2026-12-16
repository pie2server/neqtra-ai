# Unified Inbox — "AI reply generation failed" investigation

| | |
|---|---|
| Date | 2026-12-15 |
| Mode | Read-only investigation. No application code, schema, environment or credentials were changed for this report. |
| Repository | `neqtra-ai`, branch `stage-g9-baseline`. Earlier uncommitted work (mailbox auto-sync, Ollama provider save fix) is untouched. |
| Verdict | **Root cause confirmed.** The inbox asks the seeded **platform OpenAI provider (no API key)** instead of the organization's Ollama provider. The engine throws a plain `Error`, which the API turns into a generic 500. Ollama is never contacted. |

## How this was established

- **Dev database (`neqtra_ai`), read-only:** queried the guna organization's agent and providers, and ran the real `resolveProviderRuntimeConfig()` for the guna organization. That is a read-only lookup; key values were never printed.
- **Isolated test database (`neqtra_ai_blv1_test`):** reproduced the exact setup and called the real route through supertest. The probe is in the scratchpad (`blv1-probes/probes/h-inbox-ai-reply.test.ts`).
  - The setup: an org Ollama provider (blank key, `http://127.0.0.1:11434`, `llama3.2:latest`), one DRAFT agent in APPROVAL_REQUIRED mode with no model, and a conversation whose only message is "Hello".
  - The real local Ollama was called only in the "working path" comparison (§5).
- **Not done:**
  - I did not click the button in the live dev app. In AUTONOMOUS mode that button can send real email (§7).
  - The dev API's console log is in your terminal and not readable from here. The original exception below comes from the reproduction, which uses the same provider resolution as the dev database (§4).

## 1. Exact failing execution path

1. `apps/web/src/pages/app/InboxPage.tsx:1238`: the **Draft AI Reply** button runs `generateAiReplyMutation`.
2. `InboxPage.tsx:457-462`: `POST /api/v1/ai/replies/generate` with body `{ conversationId }`.
3. `apps/api/src/modules/ai/ai.routes.ts:1135`: `requirePermission('inbox:reply')`, then zod parsing.
4. `ai.routes.ts:1157`: the conversation is looked up by organization and workspace (OK), with the last 12 messages.
5. `ai.routes.ts:1170-1187`: agent selection. No `agentId` is sent, so the route takes the most recently updated agent with status ACTIVE, TESTING **or DRAFT**. Here that is "guna's Sales Agent" (DRAFT, no `modelId`).
6. `ai.routes.ts:1189`: `executeMeteredAICall` reserves 1 credit.
7. `ai.routes.ts:1198`: `resolveProviderRuntimeConfig({ providerId: agent?.model?.providerId /* undefined */ })`.
8. `apps/api/src/modules/ai/ai.runtime.ts:63-70`: with no `providerId`, it runs `findFirst` where `organizationId = org OR NULL`, ordered by `[{ organizationId: 'desc' }, { isDefault: 'desc' }]`.
   - **PostgreSQL sorts NULLs first in descending order**, so the platform providers (`organizationId IS NULL`) rank above the organization's own provider.
   - The result is the seeded platform **"OpenAI"**: no stored key, `OPENAI_API_KEY` empty, model `gpt-4o`.
9. `ai.routes.ts:1231`: `engine.classifyMessage` reaches `apps/ai-engine/src/services.ts:108` (`transport.complete`), then `providers.ts:265`, then `callSingleModel`.
10. **`apps/ai-engine/src/providers.ts:51`:** `throw new Error('OpenAI API key is not configured')`.
11. `ai.runtime.ts` `executeMeteredAICall` releases the credit reservation and rethrows.
12. `apps/api/src/middleware/error-handler.ts`: it's not an `AppError` or `ZodError`, so it is logged as "Unhandled API error" and answered with **500 `INTERNAL_SERVER_ERROR` "An unexpected error occurred"**.
13. `InboxPage.tsx:473-481`: the toast shows "AI reply generation failed — An unexpected error occurred."

## 2. Failed API request and response (reproduced)

```
POST /api/v1/ai/replies/generate
Authorization: Bearer <token>   X-Organization-Id: <org>   X-Workspace-Id: <ws>
{"conversationId":"<uuid>"}

HTTP/1.1 500
{"success":false,"error":{"code":"INTERNAL_SERVER_ERROR","message":"An unexpected error occurred"}}
```

## 3. Original backend exception

```
Error: OpenAI API key is not configured
  at callSingleModel                       (apps/ai-engine/src/providers.ts:51:13)
  at HttpAIProviderTransport.complete      (apps/ai-engine/src/providers.ts:265:32)
  at AIIntelligenceEngine.classifyMessage  (apps/ai-engine/src/services.ts:108:24)
```

The error handler logs this as `{ err, path, method } 'Unhandled API error'`. The message contains no credentials.

## 4. Selected agent, provider and model

| | Expected | Actual (dev database, guna organization) |
|---|---|---|
| Agent | an ACTIVE agent | **"guna's Sales Agent", status DRAFT**, APPROVAL_REQUIRED, `modelId` = null (the only agent) |
| Provider | organization's "Local Ollama" (OLLAMA, `http://127.0.0.1:11434`, `llama3.2:latest`) | **platform "OpenAI"** (`organizationId` NULL, no stored key) |
| Model | `llama3.2:latest` | **`gpt-4o`** (the platform provider's first enabled model) |
| API key | none needed | none present, so the request fails before any network call |

Contributing facts:
- The organization's Ollama provider has **0 `AIModel` rows**. No application code creates `AIModel` rows for an organization provider; only the seed creates them for platform providers.
- The agent form (`AgentsPage.tsx`) has no model picker.
- So an agent **cannot be linked** to the organization's Ollama provider through the product, and resolution always falls through to provider ordering.

## 5. Was Ollama reached?

- **In the reported setup: no.** The failure happens at `providers.ts:51`, before any HTTP request.
- **The working path, for comparison:** the same setup with the agent linked to an `AIModel` (`llama3.2:latest`) on the organization's Ollama provider returned **201 in about 4.9 s** with a 190-character draft. It produced one `AIUsageRecord` (`OLLAMA` / `llama3.2:latest`, 1 credit).
- This confirms that:
  - the API runs on macOS directly and reaches `127.0.0.1:11434`, because `OLLAMA_ALLOW_PRIVATE_NETWORK=true` is set in the local `.env`;
  - the Ollama adapter's native format is correct (`POST /api/chat`, `stream:false`, `format:'json'` for classification, response read from `message.content`). The engine does **not** expect an OpenAI-shaped response from Ollama;
  - prompt construction from the conversation history (one inbound "Hello") works; a short or minimal context does not cause the failure.

## 6. Root cause

1. **Primary.** `ai.runtime.ts:63-70` orders providers by `organizationId DESC`, which puts NULLs first in PostgreSQL. **Platform providers therefore outrank the tenant's own provider** whenever an agent has no model, and the guna agent always has none. This affects every caller of `resolveProviderRuntimeConfig` without a `providerId`:
   - `ai.routes.ts:217, 657, 1047, 1198, 1494`;
   - `agent-lifecycle.service.ts:259` (automatic replies);
   - `workflows/engine.ts:128`;
   - `external.routes.ts:435`.
2. **Why it reaches the user as a generic 500.** Provider and engine failures are plain `Error`s. Nothing maps them to an `AppError`, so the user sees "An unexpected error occurred" instead of "AI provider OpenAI has no API key".
3. **Why the user can't work around it.** There is no way in the product to give an agent a model on the organization's provider (§4).

## 7. Business logic impact

| Check | Result | Evidence |
|---|---|---|
| Only the intended active agent is selected | **FAIL** | A newer DRAFT agent beat an older ACTIVE agent (reproduced). The route also accepts DRAFT agents (`ai.routes.ts:1179-1184`). |
| Correct organization provider and model used | **FAIL** | The platform OpenAI / `gpt-4o` is used instead of the organization's Ollama (dev database and reproduction). |
| Failed generation does not consume credits | **PASS** | Credits 100 → 100, 0 usage records, after the 500 (reproduced). |
| Successful generation charges once | PASS | 100 → 99, 1 usage record (reproduced). |
| Messages not duplicated | **PASS** | The message count stayed 1 through both the failure and the success (reproduced). |
| "Draft" does not send email | **PASS for APPROVAL_REQUIRED** (0 outbound, reproduced). **FAIL by design for AUTONOMOUS** (static) | `ai.routes.ts:1302-1330`: in AUTONOMOUS mode with `safeToAutoSend` and `send_email` allowlisted, the **Draft** button sends the email itself. |
| "Draft" is side-effect free | **FAIL** | In APPROVAL_REQUIRED mode a successful draft creates a PENDING `ApprovalRequest` and sets the conversation to **AWAITING_APPROVAL** (reproduced). It also overwrites `conversation.intent` and lead score. |
| Human takeover / closed rules respected | **FAIL** (static) | The route checks neither `assignedToId` nor `status`. Drafting on a CLOSED conversation sets AWAITING_APPROVAL (same code as above). |
| Provider failures are recoverable | **FAIL** | A generic 500 with no actionable message; nothing persisted for retry (reproduced). |
| Credentials never exposed | PASS for this failure. **Risk** (static) | The missing-key message contains no secrets, and provider responses go through `sanitizeProvider`. But `providers.ts:72,130,184,224` copy up to 240 characters of the provider's error body into the `Error`, which is logged. OpenAI's 401 body includes a masked fragment of the key. Do not forward those messages to the UI as they are (§8 item 2). |
| The same path is used by automatic replies | **Partly** | Automatic replies (`agent-lifecycle.service.ts`) use the same `resolveProviderRuntimeConfig`, so the same wrong provider is chosen. Agent selection there differs (`orderBy status asc`, BLV1-010) but also prefers DRAFT. |

There is also an environment observation: the dev database holds about 110 `AIProvider` rows created by earlier test runs. Their organizations no longer exist, so they don't affect selection, but they show the test suite was once run against `neqtra_ai`.

## 8. Minimal proposed fix (not implemented)

1. **Prefer the tenant's provider** in `ai.runtime.ts:68`:
   `orderBy: [{ organizationId: { sort: 'desc', nulls: 'last' } }, { isDefault: 'desc' }, { updatedAt: 'desc' }]`.
   - Prisma 6 supports `nulls` on optional fields.
   - With this alone, the guna setup resolves to "Local Ollama" with `llama3.2:latest` (from its `defaultModelKey`), with no `AIModel` row needed.
   - Platform providers remain the fallback for organizations that have none.
2. **Recoverable, safe provider errors.** In `executeMeteredAICall` (where the reservation is already released on failure), rethrow non-`AppError` failures as `AppError(502, 'AI_PROVIDER_ERROR', 'AI provider <TYPE> failed: <reason>')`.
   - `<reason>` comes only from known safe categories: "API key is not configured", "HTTP <status>", "timeout", "unreachable". Never from the provider's response body.
   - The full error stays in the server log only.
   - The toast then reads e.g. "AI provider OPENAI failed: API key is not configured".
3. **Agent selection** in `ai.routes.ts:1179-1184`: when no `agentId` is given, consider `ACTIVE` agents only, falling back to `TESTING`, never `DRAFT`. If none exists, use no agent (the route already handles `agent = null` with default instructions).
   - **Scope choice for review:** with your current data (only a DRAFT agent), this makes drafting run without an agent until the agent is activated. Fix 1 alone already resolves the reported error.
4. Not in the minimal fix, but recommended:
   - a model picker in the agent form, or creating an `AIModel` from the provider's `defaultModelKey` when the provider is saved;
   - a draft-only mode for the button, so it never queues approvals or sends;
   - takeover and closed checks (BLV1-009).

## 9. Regression tests required

1. **Provider precedence.** An organization with an OLLAMA provider plus seeded platform providers: `resolveProviderRuntimeConfig({organizationId})` returns OLLAMA with the organization's `defaultModelKey`. An organization without providers still gets the platform default.
2. **Draft AI Reply end to end** (fake transport): the reported setup returns 201 with `providerType=OLLAMA` in the usage record.
3. **Provider failure:** a provider without a key returns **502 `AI_PROVIDER_ERROR`** with a safe message. Credits unchanged, 0 usage records, 0 drafts, conversation status unchanged.
4. **Error sanitizing:** a provider error body containing `sk-…` is never present in the HTTP response.
5. **Agent selection:** a newer DRAFT and an older ACTIVE agent mean the ACTIVE agent is used. Only DRAFT means no agent (or the agreed behaviour).
6. **No auto-send from Draft:** an AUTONOMOUS agent with `send_email` allowlisted gives 0 provider sends from `/ai/replies/generate` (if fix 4b is accepted).
7. **No duplicate messages:** inbox message count unchanged after the draft succeeds and after it fails.

## Git status

The only new file is this report. Other changes in the working tree are from earlier, separately requested work:
- auto-sync: `index.ts`, `integrations.routes.ts`, `sync.service.ts`, `gmail.ts`;
- Ollama save fix: `ai.routes.ts` apiKey schema, `error-handler.ts`, `stage1-3a-security.test.ts`.

Nothing was staged or committed.
