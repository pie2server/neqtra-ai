# REFERENCE_AUDIT.md — Underfive.ai Reconnaissance Record

Reference URLs inspected during Phase 0 via read-only browser sessions (strictly zero credentials stored or written to source control):
- **Public Website**: `https://www.underfive.ai/`
- **Authenticated SaaS App**: `https://app.underfive.ai/`
- **Developer & API Docs**: `https://docs.underfive.ai/`

---

## 1. Public Website Inventory (`https://www.underfive.ai/`)

- **Announcement Bar**: `32px` dark strip above navigation.
- **Navigation Shell**: Floating `.uf-nav-pill` (`~60px` height) with product dropdowns, Pricing, Integrations, Resources (`/mcp`, `/roadmap`, docs), Login, and primary CTA.
- **Landing Architecture**:
  - Eyebrow pill + `DM Sans` display headline + trust bar + hero mockup
  - 4-card overview grid (`What is ...?`)
  - Interactive 3-tab product workflow switcher (`How it works`)
  - Multi-provider integration tile grid (`23+` outbound, inbox, calendar, CRM, and Slack tools)
  - Expandable FAQ accordion
  - Dark conversion CTA section + 4-card highlight strip + 4-column footer
- **Dedicated Pages**: Features, Agents showcase, Integrations showcase, Pricing (Credit tiers + Infra tiers with Monthly/Annual 20% toggle), Contact (tool selector), MCP Overview, Book Demo, About, Roadmap, and Legal pages (`/privacy`, `/terms`, `/cookies`).

---

## 2. Documentation & External Platform Audit (`https://docs.underfive.ai/`)

- **`docs-public` External REST API**: Documented 84 operations under external workspace-scoped API keys (including `/me`, `/workspaces`, `/inbox-managers`, `/pending-approvals`, `/replies`, `/replies/:id/{approve|reject|redraft}`, `/threads`, `/leads`, `/workflows`, and `/analytics`).
- **`partner-api`**: 14 partner API paths noted.
- **MCP Server (`/mcp`)**: 47 documented tool capabilities across threads, inbox managers, approvals, leads, workspaces, and analytics via Streamable HTTP / JSON-RPC 2.0.

---

## 3. Authenticated Application Inventory (`https://app.underfive.ai/`)

Inspected after owner authentication:
- **Shell**: Warm cream sidebar (`#FAF8F5`, `256px` expanded / `64px` collapsed), workspace switcher with create workspace flow, sticky `53px` header bar with plan/credit badge, search modal/shortcut (`⌘K`), notifications popover, and profile dropdown.
- **Setup & Overview**: 4-step live onboarding card (`1/4` -> `4/4`) + empty analytics cards explaining metrics before first inbound replies arrive.
- **All Inbox Agents & Wizard**: Agent table (status, runs, approvals, quick inbox shortcut, edit/pause/duplicate/archive) + 4-step dedicated setup/edit wizard (Basics/Profile -> Playbook & File Knowledge + Live Dry-Run + Redraft History -> Working Hours & Guardrails -> Calendar Connect Share Link).
- **Unified Inbox**: Left conversation rail + Saved Custom Views (`+ Create view`) + View Imports modal + Channel/Category/Unread filters + Thread message pane + AI draft/approval bar (`Approve`, `Edit in composer`, `Reject`, `Takeover`, `5s` Delayed Send Undo).
- **Leads & Pipelines**: Search, filter dropdown, bulk select/assign/delete, configurable visible Columns popover, Quick Preview Drawer, CSV import/export, and dedicated Lead Detail view.
- **Automations & Follow-ups**: Overview metrics cards + `All`/`Live`/`Drafts` filter + Visual Workflow Canvas Builder (expanded trigger/AI/condition/CRM/approval/webhook nodes) + Test & Stop/Retry Settings Drawers + Templates + Sequences (`/app/follow-ups`) + Executions/Approvals log.
- **Meetings & Meeting Reminders**: Real slot availability checker, timezone selector, reschedule & no-show flows, calendar connection status, and Meeting Reminders view (`/app/meeting-reminders`).
- **Integrations Hub & Mailboxes**: Segmented channel/provider tabs (`Outbound tools`, `Calendar`, `Slack`, `CRMs`, `Messaging`, `Automation`, `Webhooks`), 2-step add tool modal, encrypted credential forms, test/sync actions, and dedicated `/app/mailboxes` (`Connected directly`, `From outbound tools`, `LinkedIn`).
- **Settings & Billing**: Left sub-nav (`Profile`, `Workspaces`, `Escalation rules`, `No-show flow`, `Cancellation flow`, `Usage`, `LLM / BYOK`, `Webhooks`) and plan/usage/invoice billing screen.

---

## 4. Inaccessible / Uninspectable Reference Areas (Truthfulness Log)

The following areas in the live reference could **not** be inspected directly during reconnaissance and were **never fabricated**:
1. **Slack OAuth target screen**: Blocked cleanly at external `slack.com` sign-in boundary during inspection.
2. **Populated Reference Inbox Thread & Populated Lead Detail Drawer**: The inspected authenticated reference account contained zero active inbox threads and zero leads, so thread bubble spacing and populated lead drawer sub-sections could not be visually copied line-for-line from live data.
3. **Nested `/senders` sub-filters** inside inactive reference integrations.
