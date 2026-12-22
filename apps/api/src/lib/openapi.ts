export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Neqtra AI API',
    version: '1.0.0',
    description: 'Autonomous AI Sales & Lead Management SaaS REST API',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  paths: {
    '/health': {
      get: {
        summary: 'Health check',
        responses: { '200': { description: 'Service is healthy' } },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new user and initial organization/workspace',
        responses: { '201': { description: 'Account created' } },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate with email and password',
        responses: { '200': { description: 'Authenticated' } },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate refresh token and obtain new access token',
        responses: { '200': { description: 'Tokens rotated' } },
      },
    },
    '/auth/me': {
      get: {
        summary: 'Get authenticated user profile, organizations, and workspaces',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'User profile' } },
      },
    },
    '/organizations': {
      get: {
        summary: 'List organizations the user belongs to',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Organizations list' } },
      },
      post: {
        summary: 'Create a new organization',
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Organization created' } },
      },
    },
    '/workspaces': {
      get: {
        summary: 'List workspaces for the active organization',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Workspaces list' } },
      },
      post: {
        summary: 'Create a workspace in the active organization',
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Workspace created' } },
      },
    },
    '/analytics/dashboard': {
      get: {
        summary: 'Get real-time database metrics for the overview dashboard',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Dashboard metrics' } },
      },
    },
    '/contacts': {
      get: { summary: 'List workspace contacts with search & pagination', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Contacts list' } } },
      post: { summary: 'Create a contact with duplicate email detection', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Contact created' } } },
    },
    '/contacts/import': {
      post: { summary: 'Import contacts from CSV', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Import summary' } } },
    },
    '/contacts/export': {
      get: { summary: 'Export contacts as CSV', security: [{ bearerAuth: [] }], responses: { '200': { description: 'CSV file' } } },
    },
    '/leads': {
      get: { summary: 'List leads with search, filters, sorting, and pagination', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Leads list' } } },
      post: { summary: 'Create a lead and link to contact & default pipeline stage', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Lead created' } } },
    },
    '/leads/{id}': {
      get: { summary: 'Get comprehensive lead profile with conversations, notes, and timeline', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Lead profile' } } },
      patch: { summary: 'Update lead fields, stage, owner, or custom fields', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Lead updated' } } },
    },
    '/leads/import': {
      post: { summary: 'Import leads from CSV with duplicate detection', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Import summary' } } },
    },
    '/leads/export': {
      get: { summary: 'Export leads as CSV', security: [{ bearerAuth: [] }], responses: { '200': { description: 'CSV file' } } },
    },
    '/leads/merge': {
      post: { summary: 'Merge duplicate leads with full audit history', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Merged lead' } } },
    },
    '/pipelines': {
      get: { summary: 'List workspace pipelines with stage counts, deal values, and weighted revenue', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Pipelines' } } },
      post: { summary: 'Create custom pipeline with stages and probabilities', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Pipeline created' } } },
    },
    '/pipelines/move-lead': {
      post: { summary: 'Move a lead between pipeline stages (transaction-safe)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Lead moved' } } },
    },
    '/conversations': {
      get: { summary: 'List Unified Inbox conversations with semantic views and filters', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Conversations list' } } },
      post: { summary: 'Create a conversation with optional initial message', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Conversation created' } } },
    },
    '/conversations/folders': {
      get: { summary: 'Inbox folder badge counts and labels in use', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Folder counts and labels' } } },
    },
    '/conversations/auto-reply': {
      get: { summary: 'Auto-reply mode and setup status', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Auto-reply status' } } },
      put: { summary: 'Set auto-reply to OFF, DRAFT or SEND', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Auto-reply status' } } },
    },
    '/conversations/bulk': {
      post: { summary: 'Move conversations to Trash or restore them', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Number updated' } } },
    },
    '/conversations/delete-forever': {
      post: { summary: 'Permanently delete conversations in Trash or Spam', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Number deleted' } } },
    },
    '/conversations/folder-rules': {
      get: { summary: 'List sender and domain folder rules', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Folder rules' } } },
    },
    '/conversations/folder-rules/{ruleId}': {
      delete: { summary: 'Delete a folder rule', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Rule deleted' } } },
    },
    '/conversations/{id}/move': {
      post: { summary: 'Move a conversation to a folder, optionally always for its sender or domain', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Conversation moved' } } },
    },
    '/conversations/{id}/messages': {
      post: { summary: 'Send outbound message via configured adapter or ingest inbound message', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Message recorded/sent' } } },
    },
    '/conversations/{id}/assign': {
      post: { summary: 'Assign or transfer a conversation with audit history', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Conversation assigned' } } },
    },
    '/conversations/{id}/notes': {
      post: { summary: 'Add internal note to a conversation', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Note created' } } },
    },
    '/team': {
      get: { summary: 'List team members with workload metrics and pending invitations', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Team overview' } } },
    },
    '/team/invitations': {
      post: { summary: 'Invite a team member with RBAC role', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Invitation created' } } },
    },
    '/team/invitations/accept': {
      post: { summary: 'Accept a team invitation token', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Invitation accepted' } } },
    },
    '/events/stream': {
      get: { summary: 'Authenticated tenant-scoped Server-Sent Events stream', security: [{ bearerAuth: [] }], responses: { '200': { description: 'SSE stream' } } },
    },
    '/ai/providers': {
      get: { summary: 'List AI providers & capability metadata (credentials never exposed)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Providers' } } },
      post: { summary: 'Add or update encrypted organization AI provider credentials', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Provider saved' } } },
    },
    '/ai/providers/{id}/test': {
      post: { summary: 'Test live connectivity against configured AI provider', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Connection test result' } } },
    },
    '/ai/agents': {
      get: { summary: 'List workspace AI agents', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Agents' } } },
      post: { summary: 'Create AI agent with version 1 snapshot and execution policy', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Agent created' } } },
    },
    '/ai/agents/{id}/test': {
      post: { summary: 'Run isolated Agent Playground test (no real customer messages)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Playground response' } } },
    },
    '/ai/agents/{id}/activate': {
      post: { summary: 'Activate tested AI agent for production', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Activated' } } },
    },
    '/ai/classify': {
      post: { summary: 'Classify customer message intent, sentiment, priority, and safety', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Classification result' } } },
    },
    '/ai/replies/generate': {
      post: { summary: 'Generate RAG-grounded contextual reply with execution-mode governance', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Draft / approval / dispatch result' } } },
    },
    '/ai/approvals': {
      get: { summary: 'List Approval Center requests', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Approvals' } } },
    },
    '/ai/approvals/{id}/approve': {
      post: { summary: 'Approve or edit-and-approve an AI reply with auditable decision', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Approved' } } },
    },
    '/ai/approvals/{id}/reject': {
      post: { summary: 'Reject an AI reply with audit reason', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Rejected' } } },
    },
    '/ai/usage': {
      get: { summary: 'Get AI token usage and estimated/actual costs', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Usage summary' } } },
    },
    '/ai/tools': {
      get: { summary: 'List allowlisted AI tools', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Tools' } } },
    },
    '/knowledge/documents': {
      get: { summary: 'List tenant-isolated RAG knowledge documents', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Documents' } } },
      post: { summary: 'Ingest, chunk, and embed knowledge document', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Document ready' } } },
    },
    '/knowledge/retrieve': {
      post: { summary: 'Test tenant-isolated RAG semantic retrieval', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Ranked citations' } } },
    },
    '/integrations/catalog': {
      get: { summary: 'List all supported integration providers and capability matrices', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Provider catalog' } } },
    },
    '/integrations': {
      get: { summary: 'List workspace integrations, accounts, sync jobs, and logs', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Integrations' } } },
    },
    '/integrations/{provider}/connect': {
      post: { summary: 'Start OAuth 2.0 + PKCE flow or save encrypted provider credentials', security: [{ bearerAuth: [] }], responses: { '201': { description: 'OAuth URL or saved integration' } } },
    },
    '/integrations/{id}/test': {
      post: { summary: 'Execute real provider connection test and update status honestly', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Connection test result' } } },
    },
    '/integrations/{id}/sync': {
      post: { summary: 'Run tracked incremental sync job (Gmail/Outlook/CRM)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Sync job' } } },
    },
    '/integrations/{id}/mappings': {
      get: { summary: 'Get CRM field mappings and conflict policies', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Mappings' } } },
      patch: { summary: 'Update CRM field mappings and conflict policies', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated mappings' } } },
    },
    '/webhooks': {
      get: { summary: 'List signed outgoing webhook endpoints and recent deliveries', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Endpoints' } } },
      post: { summary: 'Create webhook endpoint with generated HMAC-SHA256 signing secret', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created endpoint' } } },
    },
    '/meetings': {
      get: { summary: 'List workspace meetings', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Meetings' } } },
      post: { summary: 'Schedule meeting with double-booking prevention and idempotency', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Meeting created' } } },
    },
    '/meetings/settings': {
      get: { summary: 'Booking page settings', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Settings' } } },
      patch: { summary: 'Update booking page settings', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Settings' } } },
    },
    '/public/booking/{slug}': {
      get: { summary: 'Public booking page details', responses: { '200': { description: 'Booking page' } } },
      post: { summary: 'Book a time as a guest', responses: { '201': { description: 'Booked' }, '409': { description: 'Time no longer free' } } },
    },
    '/meetings/availability': {
      get: { summary: 'Retrieve non-overlapping availability slots for a date', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Availability slots' } } },
    },
  },
};
