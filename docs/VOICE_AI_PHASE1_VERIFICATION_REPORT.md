# Voice AI Phase 1: verification report

Date: 2026-12-20. Type: **read-only audit**. This report is the only file created. No source, schema, migration, test or doc was edited. No migration was applied and no database was written. The DB-backed test suite was **not** rerun (it writes rows); results below cite the runs made during Phase 1. Every item was checked again here.

## Phase 2 readiness decision

**Not ready to start Phase 2. Two items block it:**
1. **C-1** (local dev API broken by the unmigrated dev DB) must be resolved first.
2. **H-1** (voice tables lack foreign keys and tenant constraints) must be fixed by Phase 2's first migration, before any code writes to those tables.

With those two done, Phase 2 can start. M-3 (caller-ID parsing) is a Phase 2 code requirement, not a blocker. Outbound stays impossible: no code path can dial (section 7).

## Defect summary

| ID | Severity | Finding | New in Phase 1? |
|---|---|---|---|
| C-1 | **Critical** (local dev only) | The running dev API (`tsx watch`, reloaded 21:14:38) uses the regenerated Prisma client against the **unmigrated** dev DB `neqtra_ai`. Any read of a full `Contact` or `OrganizationMember` row fails with P2022, including the tenant lookup in `middleware/auth.ts:215`. | Yes |
| H-1 | **High** | Voice tables reference agents, numbers, conversations, contacts, leads and campaigns by bare UUID with no FK. `workspaceId` is never a FK. Nothing ties a row's org to the rows it points at. Cross-tenant pointers and dangling routing are possible. | Yes |
| M-1 | Medium | `toE164` turns non-Indian **national** formats into `+91` numbers: UK `020 7946 0958` → `+912079460958`; US `(415) 555-0134` → `+914155550134`. | Yes |
| M-2 | Medium | A phone-only lead attaches to the **oldest** contact with the same `phoneE164`, which can be a different person with an email (a shared line). `POST /contacts` never dedupes by phone, while `POST /leads` does. | Yes |
| M-3 | Medium | `toE164` returns null for `tel:`/`sip:` URIs and accepts invalid `+91 0 98765 43210` → `+9109876543210`. Phase 2 inbound caller IDs must be parsed first. | Yes |
| M-4 | Medium | `VoiceAgentProfile.organizationId` and `workspaceId` aren't constrained to the agent's org and workspace. | Yes |
| M-5 | Medium | The external API (`/api/external/v1`, API-key consumers) can now return `contact.email: null`. This is a public contract change. | Yes |
| M-6 | Medium (pre-existing) | The test DB's migration history is broken: `g10_outbound_delivery` is recorded as failed, and `d8_password_reset_tokens` isn't recorded at all. `prisma migrate deploy` on the test DB fails until the owner resolves it. | No |
| M-7 | Medium (pre-existing) | The full API suite is flaky because of cross-file interference on the shared test DB: a global outbox tick with a future clock, and global row counts. It masks real regressions. | No |
| L-1 … L-10 | Low | Section 10 | Mixed |

No High or Critical finding concerns production. Nothing was deployed, and the production database wasn't touched.

## 1. Migration and schema consistency

| Check | Result | Evidence |
|---|---|---|
| Migration file | 265 lines, `packages/database/prisma/migrations/20261220000000_voice_phase1/migration.sql` | — |
| Checksum | File SHA-256 `e0fe837d…dfee8` **equals** `_prisma_migrations.checksum` on `neqtra_ai_a16_test` | psql read |
| SQL ↔ schema | `prisma migrate diff --from-url <test DB> --to-schema-datamodel schema.prisma` shows only 4 lines of **pre-existing** drift: `updatedAt` defaults on `ExperienceActivePointer`, `ExperienceConfigVersion` and `PlatformAnnouncement`, plus one index rename. The dev DB has the same 4 lines, so they aren't from Phase 1. **No voice-related drift.** | migrate diff (read-only) |
| History | Test DB: voice migration recorded `finished_at 15:45:25 UTC`, `applied_steps_count 0`, because it was recorded with `migrate resolve --applied` after `db execute` (as documented in the Phase 1 plan). | psql read |
| Changes to existing tables | `Contact.email` DROP NOT NULL; `Contact.phoneE164` added (nullable) plus index `(workspaceId, phoneE164)`; `OrganizationMember.voiceCampaignApprover` BOOLEAN NOT NULL DEFAULT false. Nothing dropped or renamed. `@@unique([workspaceId, email])` is kept; Postgres allows many NULLs. | `schema.prisma:1293,1295,1317,412` |
| Dev DB `neqtra_ai` | **Not migrated** (correct per approval scope), which is the cause of C-1 | `migrate diff` vs dev DB lists every voice object |
| Production note | `CREATE INDEX "Contact_workspaceId_phoneE164_idx"` isn't `CONCURRENTLY`, so it locks writes while building on a large table | migration.sql line 240 |

### The pre-existing failed `g10_outbound_delivery` migration (not repaired)
- `_prisma_migrations` on the test DB: started 2026-12-18 19:35:16 UTC, no `finished_at`, error `42710 type "OutboundDeliveryState" already exists`.
- The objects **exist**, and the test DB matches the schema for them. So the schema reached the test DB by another route (most likely `prisma db push`) before `migrate deploy` ran.
- `20261218000000_d8_password_reset_tokens` isn't in the test DB's history either, but its tables exist (no drift).
- Dev DB: both migrations are recorded as finished.
- **Owner action (not done):** check that each migration's objects match, then `prisma migrate resolve --applied 20261215120000_g10_outbound_delivery` and the same for `d8`, on the test DB only.

## 2. Security and tenant isolation

- **No mass-assignment path to `voiceCampaignApprover`.** Every `organizationMember.update/upsert/create` writes explicit fields:
  - `team.routes.ts:297` and `admin.routes.ts:1246` write `role` only.
  - `lib/invitations.ts:49` writes role and inviter.
  - The zod schemas in `contacts.routes.ts` and `leads.routes.ts` strip unknown keys, so `phoneE164` can't be injected.
- **Phone lookups are workspace-scoped:**
  - `leads.routes.ts:162–166` filters on `workspaceId` from `resolveWorkspaceId` (validated by the tenant middleware).
  - The `voice-phase1.test.ts` isolation test passed: org B's lead with the same number got its own contact.
- **Voice tables (H-1).** Only these FKs exist:
  - `VoiceOrgSettings.org`
  - `VoiceAgentProfile.agent`
  - `PhoneNumber.org`
  - `VoiceCall.org`
  - `VoiceCallEvent.call`
  - `CallConsent.org`
  - `CallingCampaign.org`
  - `CallingCampaignRecipient.campaign`

  With no FK:
  - `VoiceCall`: agentId, phoneNumberId, conversationId, contactId, leadId, campaignId
  - `PhoneNumber`: inboundAgentId, integrationId
  - `CallingCampaign`: agentId, phoneNumberId
  - `CallConsent`: contactId
  - Every `workspaceId`; `VoiceCallEvent.organizationId`

  Consequences:
  - (a) `PhoneNumber.inboundAgentId` could name **another org's agent**, so its instructions and knowledge would answer org A's callers.
  - (b) Deleting an agent or conversation leaves dangling routing and history.

  **Recommended for the first Phase 2 migration:**
  - FKs with `onDelete: SetNull` for those references.
  - Workspace FKs.
  - A service-level assertion that every referenced row shares the org and workspace (or composite FKs on `(id, organizationId)`).
- `VoiceCall.idempotencyKey` and `@@unique([provider, providerCallId])` are global. They're safe as uniqueness keys, but webhook handlers must take the tenant from the stored row, as the audit plan says.

## 3. Impact of making email optional

**Central guard: complete.** Every contact-facing send reaches the provider only through `outbox.service.ts` `processDelivery` (`:449`). It runs `checkGuards` at reserve (`:461`) and again in `beforeDispatch` right before the provider call (`:476`). Both pass `channel: d.channel` (`:424,:479`), and `evaluateSendGuards` returns `BLOCKED_NO_EMAIL` (`:138`). All send entry points go through `sendThroughOutbox`:

| Path | Entry |
|---|---|
| Inbox human reply | `inbox.routes.ts:396` → `human-send.ts:142` |
| External API human send | `external.routes.ts:499` → `human-send.ts` |
| AI reply (auto) | `agent-lifecycle.service.ts:519` → `reply-policy.ts:177` |
| Approval delivery | `ai.routes.ts:1514`, `mcp.routes.ts:441`, `external.routes.ts:273` → `approveAndDeliver` → `reply-policy.ts` |
| Sequence step | `scheduler.ts:304`; stop mapping at `:77` |
| Recovery ticks | `runOutboxTick` → `processDelivery` |

No other code calls `adapter.sendMessage`: `getChannelAdapter` in `inbox.routes.ts:337` only checks the connection. `comm_notify_team` (workflows) and `lib/dev-mailbox.ts` (auth mail) send to users, not contacts. The error mappings are `human-send.ts:44` (422 `CONTACT_HAS_NO_EMAIL`) and `reply-policy.ts:320`.

**Readers of `Contact.email`:**
- Null-safe or changed: contacts create, patch, export and activity; leads create, duplicates (`:463` skips null), merge title, export; reports and analytics exports via `sanitizeCsvCell` (null → `""`); `scoreLead` (accepts null).
- Email always present:
  - Unchanged writers: `mcp.routes.ts:515`, `sync.service.ts:100,197`, `integrations.routes.ts:439`, `agent-lifecycle.service.ts:111`, `external.routes.ts:631`.
  - These never set `phone`, so `phoneE164` can't drift there.
- A grep for string methods on possibly-null emails found no unsafe use.

Leftovers: M-5 (external API contract), L-4 (non-email channels), L-5 (dormant HubSpot push), L-7 (blank secondary lines). CSV imports still require an email column, by design (Phase 1 plan 4.2). Dev DB data: 42 contacts, **0 with a phone, 0 without email**, so the missing `phoneE164` backfill affects no current dev data.

## 4. Phone normalisation

`apps/api/src/lib/phone.ts`. All 16 unit tests pass (rerun DB-free). Extra inputs probed with a scratch script:

| Input | Output | Verdict |
|---|---|---|
| `020 7946 0958` (UK national) | `+912079460958` | **Wrong country** (M-1) |
| `(415) 555-0134` (US national) | `+914155550134` | **Wrong country** (M-1) |
| `+91 0 98765 43210` | `+9109876543210` | Invalid, but accepted; won't match `+919876543210` (M-3) |
| `tel:+919876543210` | null | Phase 2 must strip URI schemes and `sip:` caller IDs (M-3) |
| `91 98765 43210` | `+919876543210` | OK |
| `+91 98765 43210 ext. 22` | `+919876543210` | OK; extension dropped |
| `140 123 4567` | `+911401234567` | OK |
| `1800 123 4567` (IN toll-free) | null | Acceptable |
| Two numbers in one field | null | OK |

The shortcut comment (`phone.ts:5–6`) states the India-only national limit. The defect is that it **misattributes** instead of returning null. Rule at `phone.ts:24`: any 10 digits not starting with 0 become `+91`.

## 5. Permissions

- Six permissions are added to the `Permission` union (`packages/types/src/index.ts:37–42`) and granted at `:75` (owner, all), `:104` (agency admin, all), `:125` (manager: read, calls:control) and `:139` (rep: read). Viewer gets none.
- **Backend enforcement:** no route uses any `voice:*` permission yet, because no voice routes exist. That is expected for Phase 1, and nothing is unprotected. `requirePermission` (`middleware/auth.ts:269`) is role-only, so it will enforce these once routes exist.
- No web code copies the role table (`TeamPage.tsx:43` imports `hasPermission` from the shared package).

## 6. Campaign approval and outbound gating

- `modules/voice/campaign-approval.ts`: a pure function. Approval requires the owner role, or the explicit `voiceCampaignApprover` flag. Self-approval and impersonation are refused. Platform admins have no tenant role without membership (`auth.ts:215–232`). **It isn't called anywhere**, and no API can set `voiceCampaignApprover`.
- `lib/voice-guard.ts`: `VOICE_OUTBOUND_ENABLED` isn't defined in `.env`, `.env.example`, `apps/api/.env` or the process environment, and **nothing calls the guard**.
- **No outbound capability exists:**
  - No voice routes, telephony package, dialer job or runtime.
  - Nothing reads `VoiceOrgSettings.outboundEnabled`, `PhoneNumber.outboundEnabled`, `VoiceAgentProfile.outboundAllowed` or the campaign tables.
  - All of them default to false or DRAFT.
- **Conclusion:** campaign approval cannot enable outbound calling in the inbound-only scope. The campaign tables are dormant. Phase 2 must add no routes for them (L-2).

## 7. The eight new tables

| Table | Tenant columns | FKs | Indexes and uniques | Notes |
|---|---|---|---|---|
| VoiceOrgSettings (`schema.prisma:2453`) | org (unique) | org | org unique | Defaults: outbound off, recording off, 30 days |
| VoiceAgentProfile (`:2467`) | org, ws | agent (cascade) | agentId unique; (org, ws) | M-4; all switches default false |
| PhoneNumber (`:2491`) | org, ws | org | (provider, e164) unique; (org, ws) | H-1 (inboundAgentId); `status` is a string (L-3) |
| VoiceCall (`:2512`) | org, ws | org | conversationId unique; idempotencyKey unique; (provider, providerCallId) unique; 3 indexes | H-1 |
| VoiceCallEvent (`:2554`) | org | call (cascade) | (call, time); (org, time) | org not a FK |
| CallConsent (`:2568`) | org, ws | org | (ws, e164); (org, kind) | Dormant in Phase 2 except DO_NOT_CALL |
| CallingCampaign (`:2587`) | org, ws | org | (org, ws, status) | Dormant |
| CallingCampaignRecipient (`:2612`) | via campaign | campaign (cascade) | (campaign, e164) unique | Dormant; status is a string |

## 8. UI changes (contacts and leads)

**Code review:**
- `ContactsPage.tsx`: posts `email`/`phone` as null when empty (`:68`). Submit is enabled with an email or a phone (`:304`). Hint text added. The list shows `email ?? phone ?? '—'`.
- `LeadsPage.tsx`: validation (`:143–144`); posts `email || undefined` (`:158`). The row aria-label now uses the name, not the email. Subtitle and list fall back to phone.
- `LeadDetailsPage`, `InboxPage` (`:1089,:1392`), `OverviewPage`, `AgentsPage`, `AgentSetupPage`: null-safe fallbacks.
- `PipelinePage.tsx:216` and `InboxPage.tsx:1035` render blank when there's no company and no email (L-7).

**Browser (Playwright, existing dev server :5173):**
- The browser had **no stored session** (checked `localStorage`, no tokens), so no refresh or login ran and no DB writes happened.
- `/app/contacts` at 1440×900 and `/app/leads` at 390×844 both redirected to `/login`, as expected without a session.
- From the app origin, all eight changed pages import and compile in the live Vite server. There were 0 console errors and 0 warnings, 0 API requests, and no horizontal overflow at 390 px.
- **Limitation:** the forms and lists behind login weren't exercised. Signing in creates session rows (forbidden here), and C-1 makes tenant routes fail on this dev API anyway. Phone-only creation was verified through the API tests instead (`voice-phase1.test.ts`).

## 9. Tests and the flaky-suite investigation

**Rerun now (no DB):**
- API typecheck ✓, web typecheck ✓
- `lib/phone.test.ts` 16/16 ✓
- Web tests 20/20 ✓

**Phase 1 runs (same code, test DB):**
- `voice-phase1.test.ts` + `phone.test.ts`: 24/24 ✓
- Integrations 158/158 ✓, ai-engine 4/4 ✓
- Full API suite: baseline 7 failed / 331 passed. After Phase 1: 3, 2, 4 and 3 failures over four runs, with different tests each time. Two of those runs excluded the new tests.

**Root causes (M-7, pre-existing, test design):**
1. **Global outbox tick with a future clock.**
   - `outbound-send-guard.test.ts:405,422,428,441` calls `runOutboxTick(future())`. `g10-outbound-reliability.test.ts:504,977,992` calls `runOutboxTick(later())`.
   - `runOutboxTick` (`outbox.service.ts:625`) selects **every** PENDING delivery older than 30 s relative to the given time, with **no org filter**. A future clock makes every in-flight delivery in the shared DB look orphaned.
   - Even the org-scoped `runWorkerRecoveryTick` calls the unscoped `runOutboxTick()` (`scheduler.ts:511`). Tests in `audit-verification`, `continuation-80pct` and `distributed-infra` call it.
   - The result: another file's tick claims a G2 delivery mid-request, so G2's own call sees `IN_PROGRESS` and the route returns **202** (`inbox.routes.ts:408`) where the test expects 429. That is the exact failure observed ("expected 202 to be 429").
   - The same mechanism fits "Approvals and delivery > a failed delivery leaves the approval PENDING".
2. **Global row counts.** `team-invitations.test.ts:90,96` asserts on `prisma.organization.count()` while other files register orgs in parallel. The new `voice-phase1.test.ts` registers 2 orgs and adds to this. Similar global assertions explain the Studio, quotas and session tests.
3. **Proof it isn't a product defect:** every failing suite passes in isolation: g10 + admin-control-center 59/59 twice; ai-reply-business-logic + g10 56/56. The failures move between runs, and they appear with or without Phase 1's tests.

**Recommended (not done):**
- Run DB suites with `fileParallelism: false`, or give each file its own schema.
- Scope test ticks by org.
- Replace global counts with org-scoped counts.

## 10. Low findings

- **L-1** `voice:*` permissions are defined but not enforced yet (no routes). The Phase 2 routes must use `requirePermission`.
- **L-2** The campaign and consent tables, `canApproveCampaign` and `voiceOutboundBlockReason` are unused. Keep them dormant in Phase 2.
- **L-3** `PhoneNumber.status` and `CallingCampaignRecipient.status` are free strings, not enums.
- **L-4** Non-email channels (`whatsapp`, `linkedin`) still use `contact.email ?? ''` as the recipient. A phone-only contact on those channels gets `''`, and the guard covers only `email`. The model of using email for every channel predates Phase 1.
- **L-5** `tier-adapters.ts:818` (HubSpot `upsertContact`) would send `email: null`. It has no callers.
- **L-6** A phone like `abc` satisfies "email or phone" but normalises to null, leaving a contact with no reachable identity.
- **L-7** Blank secondary text when there's no company and no email (`PipelinePage.tsx:216`, `InboxPage.tsx:1035`).
- **L-8** `VoiceCall.idempotencyKey` is globally unique rather than org-scoped.
- **L-9** A non-concurrent index build in the migration (production rollout note).
- **L-10** The test DB voice migration is recorded with `applied_steps_count 0`, a side effect of `migrate resolve`. The checksum is correct.

## 11. Other agents' uncommitted work is intact

- The working tree has 55 entries: 30 tracked and 2 untracked belong to the other agent; 15 tracked and 8 untracked are mine (Phase 1 plus docs). `InboxPage.tsx` is the one file we both edited.
- **Byte-level proof:**
  - I rebuilt the tracked diff as it would be without my changes: the other agent's 30 files as they are now, `InboxPage.tsx` with my four replacements undone, and my 15 files at HEAD. I hashed it in a scratch work tree with a copied index, so the repo wasn't touched.
  - Result: `04f8c6a15de15d0f`. That **equals** the hash recorded before any voice work.
- **Timestamps:** all of the other agent's files were last modified 2026-12-19 00:47 – 2026-12-20 15:21, before Phase 1 began (21:12).
- **InboxPage:** with my edits undone, its diff has the same 15 hunks as recorded before Phase 1. One header moved by a line (`-233,0 +235,7` → `-232,0 +234,7`): the same 7-line insertion, aligned differently by the diff algorithm.
- Nothing was committed, stashed, reset or reverted. HEAD is `a610437`. The `guna` Gmail integration wasn't touched.

## 12. Recommended order before Phase 2 (for approval, none applied)

1. **C-1:** apply `20261220000000_voice_phase1` to the dev DB `neqtra_ai` (back it up first), or accept that the local dev stack is down until then.
2. **M-6:** the migration owner resolves the test DB history.
3. **H-1 and M-4:** the first Phase 2 migration adds the FKs, workspace FKs and same-tenant checks.
4. **M-1 and M-3:** return null for non-`+` national numbers outside India, or adopt `libphonenumber-js`. Parse `tel:`/`sip:` caller IDs. Reject `+91 0…`.
5. **M-2:** decide the phone-matching policy (match only contacts with no email, or require a unique match) and apply it to both contact and lead creation.
6. **M-5:** document the nullable `email` in the external API.
7. **M-7:** serialise or isolate the DB test files, so the suite becomes a reliable regression signal before Phase 2 adds more DB tests.
