# END-TO-END CUSTOMER WORKFLOW REPORT — NEQTRA AI

**Date:** 2026-12-12  
**Test Suite Evidence:** `apps/api/src/staging-validation.test.ts` (executed against live PostgreSQL 17 & Redis 7 via Express app)  
**Integrity Notice:** Live external email send/receive, live Google OAuth/Calendar booking, and live OpenAI completions are marked **`BLOCKED`** where credentials/authorized recipients are unavailable. Internal DB/API/AI-harness workflow steps that passed locally are explicitly tagged as internal/mocked-AI harness runs.

---

## Step-by-Step Execution Matrix (Phase 3 Steps 1–14)

| Step | Scenario Action | Status | Evidence / Observation |
| :--- | :--- | :--- | :--- |
| **1** | Create new Organization and additional Workspace (`Europe/London`) | **PASS** | `POST /api/v1/auth/register` (`201`) + `POST /api/v1/workspaces` (`201`), verified persisted in PostgreSQL. |
| **2** | Create restricted user (`VIEWER`) via invitation & verify RBAC denial | **PASS** | `POST /api/v1/team/invitations` (`201`) → `POST /api/v1/team/invitations/accept` (`200`) → `VIEWER` calling `POST /api/v1/ai/agents` returned **`403 Forbidden`**. |
| **3** | Connect a **real** email provider (Gmail/Outlook live OAuth + mailbox) | **BLOCKED** | Missing `GOOGLE_CLIENT_ID`/`SECRET` & `MICROSOFT_CLIENT_ID`/`SECRET`. Smartlead secret-vault connect (`201` returning `whsec_in_...`) tested cleanly without live vendor verification. |
| **4** | Import small test lead CSV (`Alex Buyer`) | **PASS** | `POST /api/v1/leads/import` returned `201` with `imported: 1`, creating persistent `Contact` & `Lead`. |
| **5** | Create Sales AI Agent, pass Playground test & activate | **PASS** | `POST /api/v1/ai/agents` (`201`) → `POST /api/v1/ai/agents/:id/test` (`200`) → `POST /api/v1/ai/agents/:id/activate` (`200`, verified `AGENT_TEST_REQUIRED` enforced before test). *(Used `MockAIProviderTransport` in test env.)* |
| **6** | Start an actual outbound email interaction with an **authorized live recipient** | **BLOCKED** | No live mailbox credentials (`Gmail`/`Outlook`/`Smartlead`) or authorized external email inbox configured. |
| **7** | Receive an **actual external reply** over provider network/webhook | **BLOCKED** | Replaced locally by signed inbound webhook delivery `POST /api/v1/integrations/inbound/smartlead/:id` (`201` with wire `req.rawBody` HMAC); live external cloud delivery `BLOCKED`. |
| **8** | Verify conversation matching and contact updates | **PASS** | Inbound signed webhook matched `Alex Buyer` by email, created/updated `Conversation` and `Message` (`GET /api/v1/conversations` `200`). |
| **9** | Generate AI response via `/ai/process-incoming` | **PASS** *(Mocked LLM)* | `POST /api/v1/ai/process-incoming` returned `201` and queued a `PENDING` `ApprovalRequest` record. *(Live OpenAI key absent.)* |
| **10** | Test approval queue workflow & authorized sending control | **PARTIAL / PASS (Approval); BLOCKED (Live Send)** | Approval state transition (`POST /api/v1/ai/approvals/:id/reject` → `200 REJECTED`, preserving human gate) passed; **live** authorized email dispatch on approve blocked without live vendor credentials (previously verified with mocked Gmail/Smartlead HTTP in `p0-remediation.test.ts`). |
| **11** | Book a real Google Calendar meeting | **BLOCKED** | Missing Google OAuth credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`). |
| **12** | Verify CRM Lead & Activity updates | **PASS** | Verified persistent `Lead` record and >=1 `ActivityEvent` in PostgreSQL for Org A / Workspace 1. |
| **13** | Verify AI usage credits & billing state | **PASS** *(Mocked LLM)* | Verified `Subscription.creditsRemaining` decremented atomically after `/process-incoming` and refunded cleanly on provider error (`Phase 4`). Live Stripe/Razorpay charge lifecycle `BLOCKED`. |
| **14** | Verify Tenant B & secondary Workspace isolation | **PASS** | Tenant B querying `/conversations/:convId` returned `404`; Org A's second workspace (`EMEA`) querying `/leads` returned `0` rows. |
