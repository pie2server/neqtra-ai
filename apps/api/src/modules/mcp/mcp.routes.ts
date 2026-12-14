import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma, type Prisma } from '@neqtra/database';
import { rankKnowledgeChunks } from '@neqtra/ai-engine';
import { hasApiKeyScope, requireApiKey, type ApiKeyRequest } from '../../middleware/api-key.js';
import { getChannelAdapter } from '../../lib/adapters.js';
import { processIncomingMessageLifecycle } from '../ai/agent-lifecycle.service.js';
import { executeWorkflowRun } from '../workflows/engine.js';

export const mcpRouter = Router();

interface McpToolDef {
  name: string;
  description: string;
  requiredScope: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'list_workspaces',
    description: 'List active workspaces accessible to the API key.',
    requiredScope: 'workspaces:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_inbox_managers',
    description: 'List configured AI inbox agents and their status.',
    requiredScope: 'agents:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_inbox_manager_status',
    description: 'Activate or pause an AI inbox manager agent.',
    requiredScope: 'agents:write',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, status: { type: 'string', enum: ['ACTIVE', 'PAUSED'] } },
      required: ['id', 'status'],
    },
  },
  {
    name: 'list_threads',
    description: 'List recent inbox conversations with contact and latest message.',
    requiredScope: 'inbox:read',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', minimum: 1, maximum: 50 } },
    },
  },
  {
    name: 'search_conversations',
    description: 'Search inbox conversations by subject, contact email, or channel.',
    requiredScope: 'inbox:read',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, channel: { type: 'string' }, limit: { type: 'number' } },
      required: ['query'],
    },
  },
  {
    name: 'get_thread',
    description: 'Retrieve full conversation thread messages by conversation ID.',
    requiredScope: 'inbox:read',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'draft_reply',
    description: 'Run the autonomous AI sales lifecycle on a prospect message to generate a grounded draft/approval.',
    requiredScope: 'inbox:reply',
    inputSchema: {
      type: 'object',
      properties: {
        contactEmail: { type: 'string' },
        firstName: { type: 'string' },
        bodyText: { type: 'string' },
        agentId: { type: 'string' },
      },
      required: ['contactEmail', 'bodyText'],
    },
  },
  {
    name: 'list_pending_approvals',
    description: 'List AI reply drafts awaiting human approval.',
    requiredScope: 'inbox:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'approve_reply',
    description: 'Approve (optionally with edited text) and send a pending AI reply draft.',
    requiredScope: 'inbox:approve',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, editedReply: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'reject_reply',
    description: 'Reject a pending AI reply draft with a reason.',
    requiredScope: 'inbox:approve',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, reason: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'list_leads',
    description: 'List persistent CRM leads scoped to the tenant workspace.',
    requiredScope: 'leads:read',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', minimum: 1, maximum: 50 } },
    },
  },
  {
    name: 'create_lead',
    description: 'Create or upsert a contact + lead record.',
    requiredScope: 'leads:write',
    inputSchema: {
      type: 'object',
      properties: {
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        email: { type: 'string' },
        company: { type: 'string' },
        jobTitle: { type: 'string' },
      },
      required: ['firstName', 'email'],
    },
  },
  {
    name: 'update_lead',
    description: 'Update an existing lead pipeline status, score, or deal value.',
    requiredScope: 'leads:write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string' },
        score: { type: 'number' },
        dealValueCents: { type: 'number' },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_meetings',
    description: 'List upcoming and historical meetings.',
    requiredScope: 'meetings:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_meeting',
    description: 'Propose or schedule a meeting in the workspace calendar.',
    requiredScope: 'meetings:write',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        leadId: { type: 'string' },
        startTime: { type: 'string' },
        endTime: { type: 'string' },
        timezone: { type: 'string' },
      },
      required: ['title', 'startTime', 'endTime'],
    },
  },
  {
    name: 'list_workflows',
    description: 'List configured automation workflows.',
    requiredScope: 'workflows:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'trigger_workflow',
    description: 'Trigger a permitted workflow execution with optional triggerData.',
    requiredScope: 'workflows:write',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, triggerData: { type: 'object' } },
      required: ['id'],
    },
  },
  {
    name: 'list_knowledge_documents',
    description: 'List uploaded workspace knowledge documents.',
    requiredScope: 'knowledge:read',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_knowledge',
    description: 'Semantic/keyword search over approved workspace knowledge chunks.',
    requiredScope: 'knowledge:read',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'get_analytics_summary',
    description: 'Get real database KPIs for leads, conversations, approvals, meetings, and agents.',
    requiredScope: 'analytics:read',
    inputSchema: { type: 'object', properties: {} },
  },
];

mcpRouter.get('/', (_req, res) => {
  res.json({
    name: 'neqtra-mcp-server',
    version: '1.1.0',
    protocolVersion: '2024-11-05',
    transport: 'streamable-http-jsonrpc',
    endpoint: '/api/mcp',
    authentication: 'X-API-Key or Authorization: Bearer nq_live_...',
    toolsCount: MCP_TOOLS.length,
  });
});

mcpRouter.post('/', requireApiKey, async (req: ApiKeyRequest, res) => {
  const body = req.body as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  const rpcId = body?.id ?? null;
  if (!body || body.jsonrpc !== '2.0' || !body.method) {
    res.status(400).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    });
    return;
  }

  const ctx = req.apiKeyContext!;
  const tenantFilter = {
    organizationId: ctx.organizationId,
    ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}),
  };

  const resolveWs = async (): Promise<string | null> => {
    if (ctx.workspaceId) return ctx.workspaceId;
    const first = await prisma.workspace.findFirst({
      where: { organizationId: ctx.organizationId, deletedAt: null },
      select: { id: true },
    });
    return first?.id ?? null;
  };

  try {
    if (body.method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'neqtra-mcp-server', version: '1.1.0' },
          capabilities: { tools: { listChanged: false } },
        },
      });
      return;
    }

    if (body.method === 'notifications/initialized' || body.method === 'ping') {
      res.json({ jsonrpc: '2.0', id: rpcId, result: {} });
      return;
    }

    if (body.method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        },
      });
      return;
    }

    if (body.method === 'tools/call') {
      const toolName = typeof body.params?.name === 'string' ? body.params.name : '';
      const args = (body.params?.arguments ?? {}) as Record<string, unknown>;
      const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
      if (!toolDef) {
        res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: `Unknown MCP tool: ${toolName}` },
        });
        return;
      }

      if (!hasApiKeyScope(ctx.scopes, toolDef.requiredScope)) {
        res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: {
            code: -32003,
            message: `API key lacks required scope: ${toolDef.requiredScope}`,
          },
        });
        return;
      }

      let payload: unknown;

      switch (toolName) {
        case 'list_workspaces':
          payload = await prisma.workspace.findMany({
            where: {
              organizationId: ctx.organizationId,
              deletedAt: null,
              ...(ctx.workspaceId ? { id: ctx.workspaceId } : {}),
            },
            select: { id: true, name: true, slug: true, timezone: true },
          });
          break;

        case 'list_inbox_managers':
          payload = await prisma.aIAgent.findMany({
            where: { ...tenantFilter, deletedAt: null },
            select: { id: true, name: true, status: true, type: true, executionMode: true },
          });
          break;

        case 'update_inbox_manager_status': {
          const id = typeof args.id === 'string' ? args.id : '';
          const status = args.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
          const agent = await prisma.aIAgent.findFirst({
            where: { id, ...tenantFilter, deletedAt: null },
          });
          if (!agent) {
            res.status(404).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Agent not found' } });
            return;
          }
          payload = await prisma.aIAgent.update({ where: { id: agent.id }, data: { status } });
          break;
        }

        case 'list_threads': {
          const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
          payload = await prisma.conversation.findMany({
            where: tenantFilter,
            include: {
              contact: { select: { firstName: true, lastName: true, email: true, company: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: limit,
          });
          break;
        }

        case 'search_conversations': {
          const query = typeof args.query === 'string' ? args.query.trim() : '';
          const channel = typeof args.channel === 'string' ? args.channel.trim() : undefined;
          const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
          payload = await prisma.conversation.findMany({
            where: {
              ...tenantFilter,
              ...(channel ? { channel } : {}),
              ...(query
                ? {
                    OR: [
                      { subject: { contains: query, mode: 'insensitive' } },
                      { contact: { email: { contains: query, mode: 'insensitive' } } },
                    ],
                  }
                : {}),
            },
            include: {
              contact: { select: { firstName: true, lastName: true, email: true, company: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: limit,
          });
          break;
        }

        case 'get_thread': {
          const id = typeof args.id === 'string' ? args.id : '';
          payload = await prisma.conversation.findFirst({
            where: { id, ...tenantFilter },
            include: { contact: true, messages: { orderBy: { createdAt: 'asc' } } },
          });
          if (!payload) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Conversation not found' },
            });
            return;
          }
          break;
        }

        case 'draft_reply': {
          const wsId = await resolveWs();
          const contactEmail = typeof args.contactEmail === 'string' ? args.contactEmail.trim() : '';
          const bodyText = typeof args.bodyText === 'string' ? args.bodyText.trim() : '';
          if (!wsId || !contactEmail || !bodyText) {
            res.status(400).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'contactEmail and bodyText are required' } });
            return;
          }
          payload = await processIncomingMessageLifecycle({
            organizationId: ctx.organizationId,
            workspaceId: wsId,
            contactEmail,
            firstName: typeof args.firstName === 'string' ? args.firstName : undefined,
            bodyText,
            agentId: typeof args.agentId === 'string' ? args.agentId : undefined,
          });
          break;
        }

        case 'list_pending_approvals':
          payload = await prisma.approvalRequest.findMany({
            where: { ...tenantFilter, status: 'PENDING' },
            include: { agent: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
          });
          break;

        case 'approve_reply': {
          const id = typeof args.id === 'string' ? args.id : '';
          const editedReply = typeof args.editedReply === 'string' && args.editedReply.trim() ? args.editedReply.trim() : undefined;
          const approval = await prisma.approvalRequest.findFirst({
            where: { id, ...tenantFilter, status: 'PENDING' },
            include: { conversation: { include: { contact: true } } },
          });
          if (!approval) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Pending approval request not found' },
            });
            return;
          }
          const finalText = editedReply ?? approval.proposedReply;
          const decisionStatus = editedReply ? 'EDITED_AND_APPROVED' : 'APPROVED';
          const dispatch = await getChannelAdapter(approval.conversation.channel).sendMessage({
            organizationId: approval.organizationId,
            workspaceId: approval.workspaceId,
            channel: approval.conversation.channel,
            recipientAddress: approval.conversation.contact.email,
            subject: approval.conversation.subject ?? undefined,
            bodyText: finalText,
            idempotencyKey: `mcp_approval_${approval.id}`,
          });
          const updated = await prisma.approvalRequest.update({
            where: { id: approval.id },
            data: {
              status: decisionStatus,
              editedReply: editedReply ?? null,
              reviewedAt: new Date(),
            },
          });
          payload = { approval: updated, delivered: dispatch.delivered };
          break;
        }

        case 'reject_reply': {
          const id = typeof args.id === 'string' ? args.id : '';
          const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : 'Rejected via MCP';
          const approval = await prisma.approvalRequest.findFirst({
            where: { id, ...tenantFilter, status: 'PENDING' },
          });
          if (!approval) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Pending approval request not found' },
            });
            return;
          }
          payload = await prisma.approvalRequest.update({
            where: { id: approval.id },
            data: { status: 'REJECTED', rejectionReason: reason, reviewedAt: new Date() },
          });
          break;
        }

        case 'list_leads': {
          const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
          payload = await prisma.lead.findMany({
            where: { ...tenantFilter, deletedAt: null },
            include: { contact: { select: { firstName: true, lastName: true, email: true, company: true } } },
            orderBy: { createdAt: 'desc' },
            take: limit,
          });
          break;
        }

        case 'create_lead': {
          const email = typeof args.email === 'string' ? args.email.trim().toLowerCase() : '';
          const firstName = typeof args.firstName === 'string' ? args.firstName.trim() : '';
          const wsId = await resolveWs();
          if (!email || !firstName || !wsId) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'firstName and email are required' },
            });
            return;
          }
          const contact = await prisma.contact.upsert({
            where: { workspaceId_email: { workspaceId: wsId, email } },
            update: {
              firstName,
              lastName: typeof args.lastName === 'string' ? args.lastName : undefined,
              company: typeof args.company === 'string' ? args.company : undefined,
              jobTitle: typeof args.jobTitle === 'string' ? args.jobTitle : undefined,
            },
            create: {
              organizationId: ctx.organizationId,
              workspaceId: wsId,
              firstName,
              lastName: typeof args.lastName === 'string' ? args.lastName : null,
              email,
              company: typeof args.company === 'string' ? args.company : null,
              jobTitle: typeof args.jobTitle === 'string' ? args.jobTitle : null,
            },
          });
          payload = await prisma.lead.create({
            data: {
              organizationId: ctx.organizationId,
              workspaceId: wsId,
              contactId: contact.id,
              source: 'mcp',
              status: 'New',
            },
            include: { contact: true },
          });
          break;
        }

        case 'update_lead': {
          const id = typeof args.id === 'string' ? args.id : '';
          const lead = await prisma.lead.findFirst({ where: { id, ...tenantFilter, deletedAt: null } });
          if (!lead) {
            res.status(404).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Lead not found' } });
            return;
          }
          payload = await prisma.lead.update({
            where: { id: lead.id },
            data: {
              ...(typeof args.status === 'string' ? { status: args.status } : {}),
              ...(typeof args.score === 'number' ? { score: Math.max(0, Math.min(100, args.score)) } : {}),
              ...(typeof args.dealValueCents === 'number' ? { dealValueCents: Math.max(0, args.dealValueCents) } : {}),
            },
            include: { contact: true },
          });
          break;
        }

        case 'list_meetings':
          payload = await prisma.meeting.findMany({
            where: tenantFilter,
            orderBy: { startTime: 'desc' },
            take: 50,
          });
          break;

        case 'create_meeting': {
          const wsId = await resolveWs();
          const title = typeof args.title === 'string' ? args.title.trim() : '';
          const startTime = typeof args.startTime === 'string' ? args.startTime : '';
          const endTime = typeof args.endTime === 'string' ? args.endTime : '';
          if (!wsId || !title || !startTime || !endTime) {
            res.status(400).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'title, startTime and endTime are required' } });
            return;
          }
          payload = await prisma.meeting.create({
            data: {
              organizationId: ctx.organizationId,
              workspaceId: wsId,
              title,
              leadId: typeof args.leadId === 'string' ? args.leadId : null,
              startTime: new Date(startTime),
              endTime: new Date(endTime),
              timezone: typeof args.timezone === 'string' ? args.timezone : 'UTC',
              status: 'PROPOSED',
            },
          });
          break;
        }

        case 'list_workflows':
          payload = await prisma.workflow.findMany({
            where: tenantFilter,
            select: { id: true, name: true, status: true, version: true, updatedAt: true },
          });
          break;

        case 'trigger_workflow': {
          const id = typeof args.id === 'string' ? args.id : '';
          const wf = await prisma.workflow.findFirst({ where: { id, ...tenantFilter } });
          if (!wf) {
            res.status(404).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Workflow not found' } });
            return;
          }
          const exec = await prisma.workflowExecution.create({
            data: {
              organizationId: wf.organizationId,
              workspaceId: wf.workspaceId,
              workflowId: wf.id,
              versionId: wf.activeVersionId,
              idempotencyKey: crypto.randomUUID(),
              triggerEvent: wf.triggerType,
              status: 'PENDING',
              triggerData: ((args.triggerData as Record<string, unknown>) ?? {}) as Prisma.InputJsonValue,
            },
          });
          await executeWorkflowRun({ executionId: exec.id });
          payload = await prisma.workflowExecution.findUnique({ where: { id: exec.id } });
          break;
        }

        case 'list_knowledge_documents':
          payload = await prisma.knowledgeDocument.findMany({
            where: tenantFilter,
            select: { id: true, title: true, status: true, sourceType: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          });
          break;

        case 'search_knowledge': {
          const query = typeof args.query === 'string' ? args.query : '';
          const chunks = await prisma.knowledgeChunk.findMany({
            where: {
              organizationId: ctx.organizationId,
              document: {
                ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}),
                status: 'READY',
              },
            },
            include: { document: { select: { id: true, title: true } } },
            take: 100,
          });
          payload = rankKnowledgeChunks(
            query,
            chunks.map((c) => ({
              documentId: c.document.id,
              documentTitle: c.document.title,
              chunkIndex: c.chunkIndex,
              content: c.content,
              embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
            })),
            5
          );
          break;
        }

        case 'get_analytics_summary': {
          const [leads, conversations, pendingApprovals, activeAgents, meetingsBooked] =
            await Promise.all([
              prisma.lead.count({ where: { ...tenantFilter, deletedAt: null } }),
              prisma.conversation.count({ where: tenantFilter }),
              prisma.approvalRequest.count({ where: { ...tenantFilter, status: 'PENDING' } }),
              prisma.aIAgent.count({ where: { ...tenantFilter, status: 'ACTIVE', deletedAt: null } }),
              prisma.meeting.count({ where: { ...tenantFilter, status: 'CONFIRMED' } }),
            ]);
          payload = { leads, conversations, pendingApprovals, activeAgents, meetingsBooked };
          break;
        }
      }

      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        },
      });
      return;
    }

    res.status(404).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    });
  } catch (err) {
    res.status(500).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32603, message: err instanceof Error ? err.message : 'Internal server error' },
    });
  }
});
