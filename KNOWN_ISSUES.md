# KNOWN_ISSUES.md — Verified Open Defects, Blockers & Limitations

Updated post Prompts 1–6 completion & verification (`2026-12-12`).

---

## 1. Open Visual / UX Issues

1. **Workflow 2D Builder Default Node Overlap (`AutomationPage.tsx`)**:
   - Observed directly during browser QA (`/app/automations` at `1280×800`): clicking to add a 5th node places `delay_5` at default grid coordinate `(264, 148)`, partially overlapping `Score >= 80?` at `(340, 120)` on template workflows until the user drags the card or clicks `Auto-arrange`.
   - **Recommended Fix**: Compute free grid cell offset in `addNodeToCanvas` checking bounding boxes of existing nodes.
2. **Mobile Responsive Sidebar vs Tablet Breakpoint**:
   - Confirmed resolved for `/app/integrations` (`Webhooks` tab no longer clips at `1280×800`) and `/app/leads` (`Columns` persist cleanly, modals portal above sticky header at `z-[60]`).

---

## 2. Functional & Worker Scope Boundaries

1. **Scheduler Uses PostgreSQL Polling Rather Than Multi-Node Redis/BullMQ**:
   - `apps/api/src/workers/scheduler.ts` recovers stalled runs, processes due `WorkflowSchedule` delays, and executes `WorkflowEnrollment` sequences reliably using PostgreSQL atomic claim updates (`updateMany`), surviving process restarts on a single API node without requiring Redis. Horizontal multi-worker deployments at high scale should layer BullMQ on `REDIS_URL`.
2. **UTC Business Hours Evaluation**:
   - `isBusinessHourUtc()` in `apps/api/src/workers/scheduler.ts` and `isWithinWorkingHours()` in `agent-lifecycle.service.ts` evaluate `08:00–18:00` / configured hours in UTC; per-IANA timezone conversion (`Intl.DateTimeFormat` with `Workspace.timezone`) is queued for the remaining 20% polish.

---

## 3. External Credential & Reference Limitations (Unchanged Truthfulness Guard)

1. **Live 3rd-Party Vendor APIs**: All 26 external vendor connectors (`GMAIL`, `OUTLOOK`, `SMARTLEAD`, `INSTANTLY`, `LEMLIST`, `EMAIL_BISON`, `PLUSVIBE`, `HEYREACH`, `EXPANDI`, `AIMFOX`, `GETSALES`, `LINKEDIN_PARTNER`, `HUBSPOT`, `SALESFORCE`, `PIPEDRIVE`, `CLOSE`, `ATTIO`, `GOHIGHLEVEL`, `GOOGLE_CALENDAR`, `MICROSOFT_CALENDAR`, `CALENDLY`, `CAL_COM`, `SLACK`, `FIRECRAWL`, `N8N`, `AIRSCALE`) plus live Stripe/Razorpay checkout remain `BLOCKED_BY_EXTERNAL_CREDENTIALS` until live sandbox/production credentials are placed in `.env` or encrypted workspace vault.
2. **AI Engine Tests Used Mock Transport (`NODE_ENV=test`)**: Real OpenAI/Gemini/Anthropic runtime completion testing requires setting vendor API keys.
3. **Reference App Uninspectable Screens**: Live `slack.com` OAuth screen, populated Underfive inbox threads (`0` in reference workspace), populated Lead drawers (`0` in reference workspace), and nested `/senders` filters were inaccessible during reconnaissance.
4. **Local Test Artifacts**: Manual browser smoke QA created `E2E Lead` (`e2e-verify@neqtra.local`) and cloned a QA workflow template inside the `demo@neqtra.local` local dev workspace on `localhost:5433`.
