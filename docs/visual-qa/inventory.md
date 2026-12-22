# Neqtra AI — Customer Dashboard & Admin Route Inventory

Discovered directly from [App.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/App.tsx).

## Customer Dashboard Routes (`/app/*`)

| Slug | Route | Component | Category |
|---|---|---|---|
| `overview` | `/app` | `OverviewPage` | Core Dashboard |
| `inbox` | `/app/inbox` | `InboxPage` | Messaging |
| `leads` | `/app/leads` | `LeadsPage` | CRM |
| `contacts` | `/app/contacts` | `ContactsPage` | CRM |
| `pipeline` | `/app/pipeline` | `PipelinePage` | CRM |
| `meetings` | `/app/meetings` | `MeetingsPage` | Scheduling |
| `agents` | `/app/agents` | `AgentsPage` | AI Workforce |
| `agents-new` | `/app/agents/new` | `AgentSetupPage` | AI Workforce (Wizard) |
| `automations` | `/app/automations` | `AutomationPage` | Workflows |
| `knowledge` | `/app/knowledge` | `KnowledgePage` | RAG Knowledge Base |
| `mailboxes` | `/app/mailboxes` | `MailboxesPage` | Channels |
| `integrations` | `/app/integrations` | `IntegrationsHubPage` | Integrations |
| `analytics` | `/app/analytics` | `AnalyticsPage` | Reporting |
| `notifications` | `/app/notifications` | `NotificationsPage` | Alerts |
| `team` | `/app/team` | `TeamPage` | Organization |
| `settings` | `/app/settings` | `SettingsPage` | Profile & Security |
| `billing` | `/app/billing` | `BillingPage` | Billing & Subscription |
| `api-keys` | `/app/api-keys` | `ApiKeysPage` | Developer |
| `setup` | `/app/setup` | `SetupWizardPage` | Onboarding |
| `phone` | `/app/phone` | `PhoneAppPage` | Mobile Companion |

## Separate Admin Routes (`/admin/*`)

| Slug | Route | Component | Notes |
|---|---|---|---|
| `admin-overview` | `/admin` | `AdminOverviewPage` | Separate Super Admin QA section |
