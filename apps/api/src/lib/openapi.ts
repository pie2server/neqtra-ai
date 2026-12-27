import { env } from '../config/env.js';

/**
 * The public API, as shown on /docs.html and in llms.txt. A test compares it with the routes in
 * modules/external, so a new or changed route has to be described here too.
 */
type Schema = Record<string, unknown>;

const text = (description?: string, example?: string): Schema => ({ type: 'string', description, example });
const id = (description?: string): Schema => ({ type: 'string', format: 'uuid', description });
const time = (description?: string): Schema => ({ type: 'string', format: 'date-time', description });
const count = (description?: string, example?: number): Schema => ({ type: 'integer', description, example });
const flag = (description?: string): Schema => ({ type: 'boolean', description });
const oneOf = (values: string[], description?: string): Schema => ({ type: 'string', enum: values, description });
const orNull = (schema: Schema): Schema => ({ ...schema, type: [schema.type, 'null'] });
const list = (items: Schema): Schema => ({ type: 'array', items });
const object = (properties: Record<string, Schema>, required?: string[]): Schema => ({
  type: 'object',
  properties,
  required,
});
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });

const CHANNELS = ['email', 'linkedin', 'whatsapp', 'webhook'];
const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'EDITED_AND_APPROVED', 'REJECTED', 'EXPIRED'];

const schemas: Record<string, Schema> = {
  Error: object({
    success: { type: 'boolean', const: false },
    error: object({
      code: text('A fixed word your program can check', 'VALIDATION_ERROR'),
      message: text('What went wrong, for people', 'Request validation failed: email'),
      details: { type: 'object', description: 'Only sometimes there, for example the fields that were wrong' },
    }),
  }),
  Page: object({
    page: count('This page, starting at 1', 1),
    limit: count('Results per page', 25),
    total: count('All results, on every page together', 1),
  }),
  Workspace: object({
    id: id(),
    name: text(undefined, 'Main workspace'),
    slug: text(undefined, 'main-workspace'),
    timezone: text(undefined, 'Asia/Kolkata'),
    createdAt: time(),
  }),
  Agent: object({
    id: id(),
    name: text(undefined, 'Front desk'),
    description: orNull(text()),
    status: oneOf(['DRAFT', 'TESTING', 'ACTIVE', 'PAUSED', 'ARCHIVED']),
    executionMode: text('Whether the agent sends by itself or waits for your approval', 'APPROVAL_REQUIRED'),
    workspaceId: id(),
    createdAt: time(),
    updatedAt: time(),
  }),
  Contact: object({
    id: id(),
    firstName: text(undefined, 'Asha'),
    lastName: orNull(text(undefined, 'Rao')),
    email: orNull(text(undefined, 'asha@example.com')),
    phone: orNull(text()),
    company: orNull(text(undefined, 'Example Ltd')),
    jobTitle: orNull(text()),
    tags: list(text()),
    optedOut: flag('True when this person does not want messages'),
    createdAt: time(),
    updatedAt: time(),
  }),
  Lead: object({
    id: id(),
    contactId: id(),
    contact: ref('Contact'),
    source: text(undefined, 'website'),
    score: count('0 to 100', 80),
    status: text(undefined, 'New'),
    stage: { type: ['object', 'null'], description: 'The pipeline stage. Only when reading leads.' },
    dealValueCents: count('Deal value in the smallest unit of money', 250000),
    createdAt: time(),
    updatedAt: time(),
  }),
  Message: object({
    id: id(),
    conversationId: id(),
    direction: oneOf(['INBOUND', 'OUTBOUND']),
    senderType: text('Who wrote it', 'AI_AGENT'),
    bodyText: text(undefined, 'Thanks for your message. Tuesday at 10 works.'),
    deliveryStatus: text(undefined, 'SENT'),
    createdAt: time(),
  }),
  Thread: object({
    id: id(),
    channel: text(undefined, 'email'),
    subject: orNull(text(undefined, 'Price for 20 people')),
    status: text(undefined, 'OPEN'),
    intent: orNull(text('What the customer wants, as read by the AI', 'REQUESTING_PRICING')),
    unreadCount: count(),
    contact: ref('Contact'),
    messages: { ...list(ref('Message')), description: 'The newest message in a list, all of them for a single thread' },
    createdAt: time(),
    updatedAt: time(),
  }),
  Reply: object({
    id: id(),
    conversationId: id(),
    agentId: orNull(id()),
    proposedReply: text('What the AI wants to send', 'Hi Asha, Tuesday at 10 works.'),
    editedReply: orNull(text('Your version, if you changed it')),
    status: oneOf(APPROVAL_STATUSES),
    rejectionReason: orNull(text()),
    reviewedAt: orNull(time()),
    createdAt: time(),
  }),
  Meeting: object({
    id: id(),
    title: text(undefined, 'Intro call'),
    leadId: orNull(id()),
    startTime: time(),
    endTime: time(),
    timezone: text(undefined, 'Asia/Kolkata'),
    status: oneOf(['PROPOSED', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
    meetingUrl: orNull(text()),
    guestName: orNull(text()),
    guestEmail: orNull(text()),
    createdAt: time(),
  }),
  Workflow: object({
    id: id(),
    name: text(undefined, 'Welcome new leads'),
    description: orNull(text()),
    status: oneOf(['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED']),
    version: count(undefined, 1),
    createdAt: time(),
    updatedAt: time(),
  }),
  WorkflowRun: object({
    id: id(),
    workflowId: id(),
    status: oneOf(['PENDING', 'RUNNING', 'WAITING', 'AWAITING_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED']),
    triggerData: { type: ['object', 'null'] },
    error: orNull(text()),
    startedAt: time(),
    completedAt: orNull(time()),
  }),
  KnowledgeDocument: object({
    id: id(),
    title: text(undefined, 'Price list'),
    status: oneOf(['PENDING', 'PROCESSING', 'READY', 'FAILED']),
    sourceType: text(),
    createdAt: time(),
  }),
};

const json = (schema: Schema) => ({ 'application/json': { schema } });
const answer = (description: string, data: Schema, paged = false) => ({
  description,
  content: json(
    object({
      success: { type: 'boolean', const: true },
      data,
      ...(paged ? { meta: ref('Page') } : {}),
    })
  ),
});

const ERRORS: Record<number, string> = {
  400: 'Something in the request is missing or wrong',
  401: 'The key is missing, wrong, expired or revoked',
  403: 'The key does not have the permission for this',
  404: 'Not found in your workspace',
  409: 'Not possible in the present state, for example because the conversation is closed',
  422: 'The channel or the contact cannot receive this message',
  429: 'Too many requests. Wait for the number of seconds in RateLimit-Reset',
};

interface Operation {
  tag: string;
  summary: string;
  description?: string;
  /** The permission the key needs. */
  scope?: string;
  params?: unknown[];
  body?: Schema;
  optionalBody?: boolean;
  success: Record<number, unknown>;
  errors?: number[];
}

const operation = ({ tag, summary, description, scope, params = [], body, optionalBody, success, errors = [] }: Operation) => ({
  tags: [tag],
  summary,
  description: [description, scope ? `Needs the permission \`${scope}\`.` : 'Works with every key.']
    .filter(Boolean)
    .join('\n\n'),
  'x-scope': scope,
  parameters: params,
  requestBody: body && { required: !optionalBody, content: json(body) },
  responses: {
    ...success,
    ...Object.fromEntries(
      [...errors, 401, ...(scope ? [403] : []), 429]
        .sort()
        .map((status) => [status, { description: ERRORS[status], content: json(ref('Error')) }])
    ),
  },
});

const query = (name: string, schema: Schema, description: string) => ({ name, in: 'query', schema, description });
const paging = [
  query('page', { type: 'integer', minimum: 1, default: 1 }, 'Which page'),
  query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 25 }, 'Results per page'),
];
const withId = (what: string) => [{ name: 'id', in: 'path', required: true, schema: id(), description: `The ID of the ${what}` }];

const paths: Record<string, Record<string, ReturnType<typeof operation>>> = {
  '/me': {
    get: operation({
      tag: 'Account',
      summary: 'Check your API key',
      description: 'Tells which company and workspace the key belongs to and what it may do. A good first call.',
      success: {
        200: answer(
          'The key works',
          object({
            organization: object({ id: id(), name: text(undefined, 'Example Ltd'), slug: text(undefined, 'example-ltd'), status: text(undefined, 'ACTIVE') }),
            workspaceId: orNull(id('The workspace in use, or null when the key is for all of them')),
            apiKey: object({ id: id(), name: text(undefined, 'My website'), scopes: list(text(undefined, 'leads:read')) }),
          })
        ),
      },
    }),
  },
  '/workspaces': {
    get: operation({
      tag: 'Account',
      summary: 'List workspaces',
      scope: 'workspaces:read',
      success: { 200: answer('Your workspaces', list(ref('Workspace'))) },
    }),
  },
  '/inbox-managers': {
    get: operation({
      tag: 'Agents',
      summary: 'List agents',
      scope: 'agents:read',
      success: { 200: answer('Your agents, last changed first', list(ref('Agent'))) },
    }),
  },
  '/inbox-managers/{id}': {
    get: operation({
      tag: 'Agents',
      summary: 'Get an agent',
      description: 'Also returns its instructions, AI model and rules.',
      scope: 'agents:read',
      params: withId('agent'),
      success: { 200: answer('The agent', ref('Agent')) },
      errors: [400, 404],
    }),
  },
  '/inbox-managers/{id}/activate': {
    post: operation({
      tag: 'Agents',
      summary: 'Start an agent',
      description: 'From now on the agent answers new messages.',
      scope: 'agents:write',
      params: withId('agent'),
      success: { 200: answer('The agent is active', ref('Agent')) },
      errors: [400, 404],
    }),
  },
  '/inbox-managers/{id}/pause': {
    post: operation({
      tag: 'Agents',
      summary: 'Pause an agent',
      scope: 'agents:write',
      params: withId('agent'),
      success: { 200: answer('The agent is paused', ref('Agent')) },
      errors: [400, 404],
    }),
  },
  '/pending-approvals': {
    get: operation({
      tag: 'Replies',
      summary: 'List replies waiting for approval',
      scope: 'inbox:read',
      params: paging,
      success: { 200: answer('Newest first', list(ref('Reply')), true) },
    }),
  },
  '/replies': {
    get: operation({
      tag: 'Replies',
      summary: 'List AI replies',
      scope: 'inbox:read',
      params: [query('status', oneOf(APPROVAL_STATUSES), 'Only replies in this state'), ...paging],
      success: { 200: answer('Newest first', list(ref('Reply')), true) },
      errors: [400],
    }),
  },
  '/replies/generate': {
    post: operation({
      tag: 'Replies',
      summary: 'Let the AI answer a message',
      description:
        'Hand over a message from a customer. Neqtra saves the contact, lead and conversation, and an agent writes an answer. **If that agent is set to send by itself, the answer goes out to the customer.** Otherwise it waits for approval. Uses AI credits.',
      scope: 'inbox:reply',
      body: object(
        {
          contactEmail: { type: 'string', format: 'email', example: 'asha@example.com' },
          bodyText: text('What the customer wrote', 'How much is it for 20 people?'),
          subject: text(undefined, 'Price for 20 people'),
          firstName: text(undefined, 'Asha'),
          lastName: text(undefined, 'Rao'),
          company: text(undefined, 'Example Ltd'),
          channel: { ...oneOf(CHANNELS), default: 'email' },
          agentId: id('Leave out to let Neqtra pick the agent'),
        },
        ['contactEmail', 'bodyText']
      ),
      success: {
        201: answer(
          'What happened with the message',
          object({
            outcome: oneOf([
              'QUEUED_FOR_APPROVAL',
              'SENT_AUTONOMOUSLY',
              'HUMAN_TAKEOVER',
              'CONVERSATION_CLOSED',
              'BLOCKED_SAFETY',
              'DELIVERY_UNKNOWN',
              'AI_UNAVAILABLE',
            ]),
            conversationId: id(),
            leadId: id(),
            inboundMessageId: id(),
            approvalRequest: { ...ref('Reply'), description: 'The reply that waits for approval, or null' },
            outboundMessage: { ...ref('Message'), description: 'The message that was sent, or null' },
          })
        ),
      },
      errors: [400],
    }),
  },
  '/replies/{id}/approve': {
    post: operation({
      tag: 'Replies',
      summary: 'Approve and send a reply',
      description: 'Sends the reply to the customer. Add `editedReply` to send your own version instead.',
      scope: 'inbox:approve',
      params: withId('reply'),
      body: object({ editedReply: text(undefined, 'Hi Asha, Tuesday at 11 is better for us.') }),
      optionalBody: true,
      success: { 200: answer('Approved', object({ approval: ref('Reply'), delivered: flag('True once it was sent') })) },
      errors: [400, 404, 409, 422],
    }),
  },
  '/replies/{id}/reject': {
    post: operation({
      tag: 'Replies',
      summary: 'Reject a reply',
      description: 'Nothing is sent.',
      scope: 'inbox:approve',
      params: withId('reply'),
      body: object({ reason: { type: 'string', maxLength: 500, example: 'Wrong price' } }),
      optionalBody: true,
      success: { 200: answer('Rejected', ref('Reply')) },
      errors: [400, 404],
    }),
  },
  '/replies/{id}/redraft': {
    post: operation({
      tag: 'Replies',
      summary: 'Let the AI write it again',
      description: 'Replaces the proposed text. Nothing is sent. Uses 1 AI credit.',
      scope: 'inbox:reply',
      params: withId('reply'),
      body: object({
        modifier: oneOf(['shorter', 'longer', 'more_professional', 'friendlier', 'more_persuasive', 'translate']),
        targetLanguage: text('For `translate`', 'Hindi'),
      }),
      optionalBody: true,
      success: { 200: answer('The new text is in proposedReply', ref('Reply')) },
      errors: [400, 404],
    }),
  },
  '/threads': {
    get: operation({
      tag: 'Conversations',
      summary: 'List conversations',
      scope: 'inbox:read',
      params: [
        query('search', text(), 'Part of the subject or of the email address'),
        query('channel', text(undefined, 'email'), 'Only this channel'),
        ...paging,
      ],
      success: { 200: answer('Last changed first, each with its newest message', list(ref('Thread')), true) },
    }),
  },
  '/threads/{id}': {
    get: operation({
      tag: 'Conversations',
      summary: 'Get a conversation',
      description: 'With all its messages, oldest first.',
      scope: 'inbox:read',
      params: withId('conversation'),
      success: { 200: answer('The conversation', ref('Thread')) },
      errors: [400, 404],
    }),
  },
  '/threads/{id}/messages': {
    post: operation({
      tag: 'Conversations',
      summary: 'Send a message',
      description:
        'Sends your own text to the customer in this conversation. Send an `Idempotency-Key`, so that a repeated request never sends the message twice.',
      scope: 'inbox:reply',
      params: [
        ...withId('conversation'),
        {
          name: 'Idempotency-Key',
          in: 'header',
          schema: { type: 'string', maxLength: 128 },
          description: 'Any text that is different for each message',
        },
      ],
      body: object({ bodyText: { type: 'string', maxLength: 8000, example: 'Hi Asha, see you on Tuesday.' } }, ['bodyText']),
      success: {
        201: answer(
          'Sent',
          object({
            message: ref('Message'),
            delivered: flag(),
            outcome: oneOf(['SENT', 'ALREADY_SENT', 'IN_PROGRESS', 'UNKNOWN']),
            deliveryId: orNull(id()),
          })
        ),
        200: { description: 'This Idempotency-Key was already sent before. Nothing was sent again.' },
        202: { description: 'Still being sent, or the channel did not say whether it arrived. Look before you send again.' },
      },
      errors: [400, 404, 409, 422],
    }),
  },
  '/contacts': {
    get: operation({
      tag: 'Leads and contacts',
      summary: 'List contacts',
      scope: 'leads:read',
      params: paging,
      success: { 200: answer('Newest first', list(ref('Contact')), true) },
    }),
  },
  '/leads': {
    get: operation({
      tag: 'Leads and contacts',
      summary: 'List leads',
      scope: 'leads:read',
      params: [
        query('status', text(undefined, 'New'), 'Only leads with exactly this status'),
        query('search', text(), 'Part of the email address, first name or company'),
        ...paging,
      ],
      success: { 200: answer('Newest first', list(ref('Lead')), true) },
    }),
    post: operation({
      tag: 'Leads and contacts',
      summary: 'Create a lead',
      description:
        'If a contact with this email address exists, it is updated and used. Every call makes a new lead. Starts your workflows and webhooks for `lead.created`.',
      scope: 'leads:write',
      body: object(
        {
          firstName: text(undefined, 'Asha'),
          lastName: text(undefined, 'Rao'),
          email: { type: 'string', format: 'email', example: 'asha@example.com' },
          company: text(undefined, 'Example Ltd'),
          jobTitle: text(undefined, 'Office manager'),
          source: { ...text('Where the lead comes from', 'website'), default: 'external_api' },
          score: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
        },
        ['firstName', 'email']
      ),
      success: { 201: answer('Created', ref('Lead')) },
      errors: [400],
    }),
  },
  '/leads/{id}': {
    get: operation({
      tag: 'Leads and contacts',
      summary: 'Get a lead',
      scope: 'leads:read',
      params: withId('lead'),
      success: { 200: answer('The lead', ref('Lead')) },
      errors: [400, 404],
    }),
    patch: operation({
      tag: 'Leads and contacts',
      summary: 'Change a lead',
      description: 'Only the fields you send are changed.',
      scope: 'leads:write',
      params: withId('lead'),
      body: object({
        status: text(undefined, 'Qualified'),
        score: { type: 'integer', minimum: 0, maximum: 100, example: 80 },
        dealValueCents: { type: 'integer', minimum: 0, example: 250000 },
      }),
      success: { 200: answer('The changed lead', ref('Lead')) },
      errors: [400, 404],
    }),
  },
  '/meetings': {
    get: operation({
      tag: 'Meetings',
      summary: 'List meetings',
      description: 'The 50 meetings with the latest start time.',
      scope: 'meetings:read',
      success: { 200: answer('Latest start first', list(ref('Meeting'))) },
    }),
    post: operation({
      tag: 'Meetings',
      summary: 'Suggest a meeting',
      description: 'Saves the meeting in Neqtra as `PROPOSED`. Nobody is invited and no calendar is changed.',
      scope: 'meetings:write',
      body: object(
        {
          title: { type: 'string', minLength: 2, maxLength: 200, example: 'Intro call' },
          startTime: { ...time('In UTC'), example: '2027-01-05T10:00:00Z' },
          endTime: { ...time('In UTC'), example: '2027-01-05T10:30:00Z' },
          timezone: { ...text(undefined, 'Asia/Kolkata'), default: 'UTC' },
          leadId: id(),
        },
        ['title', 'startTime', 'endTime']
      ),
      success: { 201: answer('Saved', ref('Meeting')) },
      errors: [400],
    }),
  },
  '/workflows': {
    get: operation({
      tag: 'Workflows',
      summary: 'List workflows',
      scope: 'workflows:read',
      success: { 200: answer('Last changed first', list(ref('Workflow'))) },
    }),
  },
  '/workflows/{id}/execute': {
    post: operation({
      tag: 'Workflows',
      summary: 'Run a workflow',
      description: 'Runs it once with the data you send. Counts towards the workflow runs in your plan.',
      scope: 'workflows:write',
      params: withId('workflow'),
      body: object({ triggerData: { type: 'object', additionalProperties: true, example: { email: 'asha@example.com' } } }),
      optionalBody: true,
      success: { 201: answer('The run', ref('WorkflowRun')) },
      errors: [400, 404],
    }),
  },
  '/knowledge': {
    get: operation({
      tag: 'Knowledge',
      summary: 'List knowledge documents',
      description: 'The 50 newest documents your agents read from.',
      scope: 'knowledge:read',
      success: { 200: answer('Newest first', list(ref('KnowledgeDocument'))) },
    }),
  },
  '/integrations/campaigns': {
    get: operation({
      tag: 'Integrations',
      summary: 'List campaigns',
      description: 'Campaigns from the connected tools that have them.',
      scope: 'integrations:read',
      success: {
        200: answer(
          'Campaigns by connected tool',
          list(object({ integrationId: id(), provider: text(undefined, 'INSTANTLY'), campaigns: list({ type: 'object' }) }))
        ),
      },
    }),
  },
  '/analytics/summary': {
    get: operation({
      tag: 'Analytics',
      summary: 'Get your numbers',
      scope: 'analytics:read',
      success: {
        200: answer(
          'Totals up to now',
          object({
            leads: count(undefined, 42),
            conversations: count(undefined, 31),
            pendingApprovals: count(undefined, 2),
            activeAgents: count(undefined, 1),
            meetingsBooked: count(undefined, 7),
            aiRepliesSent: count(undefined, 58),
          })
        ),
      },
    }),
  },
};

const webhook = (event: string, summary: string, data: Record<string, Schema>) => ({
  post: {
    tags: ['Webhooks'],
    summary,
    security: [],
    requestBody: {
      content: json(
        object({
          id: text('Stays the same when the event is sent again'),
          event: { type: 'string', const: event },
          organizationId: id(),
          workspaceId: id(),
          timestamp: time(),
          data: object(data),
        })
      ),
    },
    responses: { 200: { description: 'Answer with any 2xx status to say you have it' } },
  },
});
const leadFields = {
  leadId: id(),
  contactId: id(),
  firstName: text(undefined, 'Asha'),
  lastName: orNull(text(undefined, 'Rao')),
  email: orNull(text(undefined, 'asha@example.com')),
  company: orNull(text(undefined, 'Example Ltd')),
  status: text(undefined, 'New'),
  score: count(undefined, 80),
};

const site = env.APP_URL.replace(/\/$/, '');

const introduction = `Use Neqtra from your own website, CRM or script: add leads, read conversations, approve the AI's replies and run workflows.

## Get an API key

1. Sign in to Neqtra and open **Integrations → MCP & API**.
2. Give the key a name, choose what it may do, and click **Generate Key**.
3. Copy it. It is shown only once.

Keep the key on your server. Anyone who has it can use your account, so never put it in a web page or an app.

## Send your first request

Put the key in the \`X-API-Key\` header of every request. \`Authorization: Bearer nq_live_…\` works too.

\`\`\`bash
curl ${site}/api/external/v1/me \\
  -H "X-API-Key: nq_live_your_key"
\`\`\`

## Workspaces

A key made inside a workspace works only there. If your key is for the whole company, choose the workspace with the \`X-Workspace-Id\` header.

## Permissions

Each call below names the permission it needs, such as \`leads:read\`. \`leads:*\` gives every permission for leads, and \`*\` gives all of them. Without the right one you get \`403\`.

## Answers and errors

Every answer has \`success\`. If it is \`true\`, the result is in \`data\`. If not, \`error.code\` is a fixed word for your program and \`error.message\` is a sentence for people.

\`\`\`json
{
  "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed: email" }
}
\`\`\`

## Pages

Long lists come in pages. Use \`?page=2&limit=50\`, with at most 100 per page. \`meta.total\` tells how many there are.

## Limits

600 requests a minute from one internet address. The \`RateLimit-Remaining\` and \`RateLimit-Reset\` headers show what is left. Above that you get \`429\`.

## Connect Claude and other AI tools (MCP)

Neqtra has an MCP server, so an AI assistant can use your account with the same key and permissions:

\`\`\`bash
claude mcp add --transport http neqtra ${site}/api/mcp \\
  --header "X-API-Key: nq_live_your_key"
\`\`\`

## Webhooks

Neqtra can call your address when something happens. Add it under **Integrations**, and save the signing secret that is shown once.

Answer with a \`2xx\` status in time (10 seconds by default). Otherwise Neqtra tries up to 3 times. An event can come twice, so ignore an \`id\` you have already seen.

To check that a call really comes from Neqtra, read the \`X-Neqtra-Signature\` header, which looks like \`t=1798395403,v1=5f2a…\`. Compute the HMAC-SHA256 of \`t\`, a dot and the raw body with your signing secret, and compare it with \`v1\`:

\`\`\`js
import crypto from 'node:crypto';

function isFromNeqtra(rawBody, header, secret) {
  const { t, v1 = '' } = Object.fromEntries(header.split(',').map((part) => part.split('=')));
  const expected = crypto.createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return fresh && v1.length === expected.length && crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
}
\`\`\``;

export const openApiSpec = {
  openapi: '3.1.0',
  info: { title: 'Neqtra API', version: '1.0.0', description: introduction },
  servers: [{ url: '/api/external/v1' }],
  security: [{ apiKey: [] }],
  tags: [
    'Account',
    'Agents',
    'Replies',
    'Conversations',
    'Leads and contacts',
    'Meetings',
    'Workflows',
    'Knowledge',
    'Integrations',
    'Analytics',
    'Webhooks',
  ].map((name) => ({ name })),
  paths,
  webhooks: {
    'lead.created': webhook('lead.created', 'New lead', leadFields),
    'conversation.message': webhook('conversation.message', 'A customer wrote', {
      ...leadFields,
      conversationId: id(),
      messageId: id(),
      channel: text(undefined, 'email'),
      subject: orNull(text(undefined, 'Price for 20 people')),
      messageText: text('The first 6,000 characters', 'How much is it for 20 people?'),
    }),
    'meeting.booked': webhook('meeting.booked', 'Meeting booked', {
      ...leadFields,
      meetingId: id(),
      title: text(undefined, 'Intro call'),
      startIso: time(),
      endIso: time(),
      timezone: text(undefined, 'Asia/Kolkata'),
      guestName: orNull(text(undefined, 'Asha Rao')),
      guestEmail: orNull(text(undefined, 'asha@example.com')),
    }),
  },
  components: {
    securitySchemes: {
      apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key', description: 'Your key from Integrations → MCP & API: `nq_live_…`' },
    },
    schemas,
  },
};

/** The same documentation as plain text, for AI assistants. */
export function llmsText(): string {
  const lines = [`# ${openApiSpec.info.title}`, '', introduction, '', '# Requests', '', `Base address: ${site}/api/external/v1`];
  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      lines.push('', `## ${method.toUpperCase()} ${path}`, '', `${op.summary}. ${op.description}`);
      for (const p of op.parameters as Array<{ name: string; in: string; description?: string }>) {
        lines.push(`- \`${p.name}\` (${p.in}): ${p.description}`);
      }
      if (op.requestBody) lines.push('', 'Body (JSON Schema):', '```json', JSON.stringify(op.requestBody.content['application/json'].schema), '```');
      lines.push('', `Answers: ${Object.entries(op.responses).map(([status, r]) => `${status} ${(r as { description: string }).description}`).join('; ')}`);
    }
  }
  lines.push('', '# Webhook bodies', '', '```json', JSON.stringify(openApiSpec.webhooks), '```');
  lines.push('', '# Objects', '', '```json', JSON.stringify(schemas), '```', '');
  return lines.join('\n');
}
