# G10.2: Dev migration execution report

Date: 2026-12-15. Nothing was staged, committed, pushed or deployed. `OUTBOUND_OUTBOX_ENABLED` is not set in any env file.

## 1. Dispatch boundary (Decision 3), implemented before the migration

The reserve commit no longer authorizes the provider call on its own:
- Immediately before the provider is called, `outbox.service.ts` re-reads every guard without holding a lock. This happens through a new `beforeDispatch` hook in `lib/adapters.ts`, which runs after credentials and the OAuth refresh.
- The guards checked are: deleted contact, closed or archived conversation, human takeover, opt-out, approval withdrawn, enrollment inactive.
- If a guard fails, the provider is never called. The delivery becomes `FAILED` with the guard code (a definite block, not UNKNOWN), and a manual send returns 409.
- A close that lands during the provider call keeps the real provider outcome, `SENT`, and the conversation stays `CLOSED`.
- Unknown outcomes are still held and never resent automatically.

New tests in `g10-outbound-reliability.test.ts`, in both flag states:

| Change committed between the reserve and dispatch | Result |
|---|---|
| Close | `BLOCKED_CLOSED`, 0 sends |
| Opt-out | `BLOCKED_OPTED_OUT`, 0 sends |
| Takeover | `BLOCKED_HUMAN_TAKEOVER`, 0 sends |
| Close, manual reply | 409, 0 sends |
| Close during the provider call | message `SENT`, conversation `CLOSED`, 1 send |

The window that remains is the few milliseconds between the guard check and the request leaving the process.

## 2. Target verification

| Check | Result |
|---|---|
| Env files (`.env`, `apps/api/.env`, `packages/database/.env`) | All point at `localhost:5433/neqtra_ai` (credentials not printed) |
| Dev API process (port 4000) | Connected to `127.0.0.1:5433` only |
| Port 5433 | Container `neqtra-postgres`, PostgreSQL 17.12 |
| Before deploying | A shell guard aborted unless the URL matched `localhost:5433/neqtra_ai?` |
| BLV1 and test DBs | Untouched. `neqtra_ai_blv1_test` still has no table |

## 3. Pre-migration checks

| Check | Result |
|---|---|
| Migration history | 13 applied = 13 folders, none failed or rolled back, last `20261212233000_enterprise_platform_studio`. `prisma migrate status`: up to date |
| SQL vs Prisma schema | The migration's SQL statements match `prisma migrate diff` (pre-G10 schema → current schema) exactly. **No mismatch** |
| Dev DB vs schema | The G10.2 objects, plus 4 pre-existing drift lines (3 `updatedAt DROP DEFAULT`, 1 index rename on `Experience*` / `PlatformAnnouncement`). They are also present against the pre-G10 schema, so they predate G10 and are unrelated. Not touched |
| SQL review | Additive only: 2 enums, 1 `ADD VALUE 'UNKNOWN'`, 1 table, 6 indexes, 2 FKs. No change to existing columns or data |
| Transaction dry run | Passed earlier on `neqtra_ai_g10_1_txcheck` (`BEGIN … ROLLBACK`, exit 0) |

**Backup**
- File: `/Users/apple/.gemini/antigravity/scratch/neqtra-backups/neqtra_ai-pre-g10_2-20261215.dump`
  - `pg_dump -Fc`, 667,301 bytes
  - sha256 `3d77362c9ec9cd10ab957c639ea1b2cd40e2c7f38830dd0c978900d561f4b8bd`
- Restore verified: restored into a new DB, `neqtra_ai_backup_verify_20261215`, with `--exit-on-error`. Row counts are identical across all 102 tables (5,709 rows). The verify DB is kept.

## 4. Migration result

- The folder moved from `prisma/proposed-migrations/` to `prisma/migrations/20261215120000_g10_outbound_delivery/`. Its header says it is applied to dev only. The empty `proposed-migrations` folder was removed.
- `prisma migrate deploy` applied **only** `20261215120000_g10_outbound_delivery`. The history row shows finished, not rolled back, 1 step. `migrate status`: up to date (14).

Verified on `neqtra_ai`:

| Object | Result |
|---|---|
| `OutboundDelivery` | 35 columns, 0 rows. `idempotencyScope` is `text NOT NULL` |
| Unique indexes | `(organizationId, idempotencyScope, idempotencyKey)` and `messageId` |
| Other indexes | pkey, `(organizationId, state)`, `(state, leaseExpiresAt)`, `(state, updatedAt)` |
| Constraints | PK; FK `organizationId` → Organization CASCADE; FK `conversationId` → Conversation CASCADE |
| Enums | `OutboundDeliveryState` = PENDING, PROCESSING, SENT, FAILED, UNKNOWN. `MessageDeliveryStatus` gained `UNKNOWN` |
| Remaining drift | Only the 4 pre-existing lines |
| Dev API health | `outbound: { tableReady: true, unknownStatusEnabled: false }` |

## 5. Smoke test on dev

Ran in a test process against `neqtra_ai`, with the flag off. The provider was an in-process fake (nothing left the machine), all addresses were `.test`, and the dev mail sender is not configured.

| Step | Result |
|---|---|
| 3 concurrent sends, same key | 201, 202, 202 |
| Retry, same key | 200 |
| Different body, same key | 409 `CONFLICT` |
| Totals | **1 provider call**, 1 delivery `SENT`, scope = the workspace id, key `manual:<key>`, 1 outbound message `SENT`, 0 left in flight |

The throwaway tenant stays in dev, because deletion is not allowed: org `0c15a901-6b72-45a2-853f-06902c789816`, named "G10.2 dev smoke …".

## 6. Tests (this round)

| Suite | Result |
|---|---|
| API, flag off (`neqtra_ai_g10_2_test`) | 25 files, **261/261** (256 + 5 new boundary tests) |
| API, flag on | 25 files, **261/261** |
| Integrations | 151/151 |
| Typecheck and build | `apps/api` and `packages/integrations` typecheck clean; `apps/api` builds. The other workspaces are unchanged this round (clean in G10.2) |

## 7. Production PostgreSQL version: NOT VERIFIED

- The repository has no deploy manifests and no CI workflows.
- The only env files are `.env` (local), `.env.example` (local) and `.env.staging.example`, which points at `staging-pg.internal`, an example host.
- No production connection is available to me, so I did not run `SHOW server_version` against production, and production must not be migrated.
- To verify it, someone with read-only access runs `SELECT version();` (or the provider console shows the engine version). It must be ≥ 12.

## 8. Remaining risks

1. Production version is unverified (§7). It blocks the production migration.
2. A guard that commits in the milliseconds between the dispatch check and the request leaving the process cannot be honoured. A message already with the provider cannot be recalled.
3. The 4 pre-existing schema drift lines on dev are untouched and unrelated, but a future `prisma migrate dev` would try to fix them.
4. The smoke-test tenant and `neqtra_ai_backup_verify_20261215` remain in Postgres (no deletions). The backup file is outside the repo.
5. Rollback for dev is to restore the dump, or drop the G10 objects. Neither was done.
6. The other G10.2 risks still apply (`G10_2_OUTBOX_RELIABILITY_REMEDIATION_REPORT.md` §8). That report still describes the migration folder as proposed; it now lives in `prisma/migrations/`.

Stopping for review. Nothing is committed.
