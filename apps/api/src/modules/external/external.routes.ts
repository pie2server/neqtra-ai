import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError, decryptSecret } from '@neqtra/shared';
import { getProviderAdapter } from '@neqtra/integrations';
import { requireApiKey, requireApiKeyScope, type ApiKeyRequest } from '../../middleware/api-key.js';
import { getChannelAdapter } from '../../lib/adapters.js';
import { env } from '../../config/env.js';
import {
  executeMeteredAICall,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from '../ai/ai.runtime.js';
import { processIncomingMessageLifecycle } from '../ai/agent-lifecycle.service.js';
import { executeWorkflowRun } from '../workflows/engine.js';

export const externalRouter = Router();

externalRouter.use(requireApiKey);

async function resolveDefaultWorkspaceId(req: ApiKeyRequest): Promise<string> {
  if (req.apiKeyContext?.workspaceId) return req.apiKeyContext.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.apiKeyContext!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

function parsePagination(query: Record<string, unknown>) {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25) || 25));
  return { page, limit, skip: (page - 1) * limit };
}

externalRouter.get('/me', async (req: ApiKeyRequest, res, next) => {
  try {
    const org = await prisma.organization.findFirst({
      where: { id: req.apiKeyContext!.organizationId, deletedAt: null },
      select: { id: true, name: true, slug: true, status: true },
    });
    if (!org) throw new NotFoundError('Organization');
    res.json({
      success: true,
      data: {
        organization: org,
        workspaceId: req.apiKeyContext!.workspaceId ?? null,
        apiKey: {
          id: req.apiKeyContext!.apiKeyId,
          name: req.apiKeyContext!.name,
          scopes: req.apiKeyContext!.scopes,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

externalRouter.get(
  '/workspaces',
  requireApiKeyScope('workspaces:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const workspaces = await prisma.workspace.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          deletedAt: null,
          ...(req.apiKeyContext!.workspaceId ? { id: req.apiKeyContext!.workspaceId } : {}),
        },
        select: { id: true, name: true, slug: true, timezone: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ success: true, data: workspaces });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/inbox-managers',
  requireApiKeyScope('agents:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const agents = await prisma.aIAgent.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          deletedAt: null,
        },
        include: {
          configuration: {
            select: {
              communicationStyle: true,
              tone: true,
              connectedChannels: true,
              workingHours: true,
            },
          },
          model: { select: { displayName: true, modelKey: true } },
        },
        orderBy: { updatedAt: 'desc' },
      });
      res.json({ success: true, data: agents });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/inbox-managers/:id',
  requireApiKeyScope('agents:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { configuration: true, model: true, policies: true },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      res.json({ success: true, data: agent });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/inbox-managers/:id/:action(activate|pause)',
  requireApiKeyScope('agents:write'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      const status = req.params.action === 'activate' ? 'ACTIVE' : 'PAUSED';
      const updated = await prisma.aIAgent.update({ where: { id: agent.id }, data: { status } });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/pending-approvals',
  requireApiKeyScope('inbox:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const where = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        status: 'PENDING' as const,
      };
      const [approvals, total] = await Promise.all([
        prisma.approvalRequest.findMany({
          where,
          include: {
            agent: { select: { id: true, name: true } },
            conversation: {
              include: {
                contact: { select: { id: true, firstName: true, lastName: true, email: true, company: true } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.approvalRequest.count({ where }),
      ]);
      res.json({ success: true, data: approvals, meta: { page, limit, total } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/replies',
  requireApiKeyScope('inbox:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
      const where = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        ...(status && status !== 'ALL' ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
      };
      const [items, total] = await Promise.all([
        prisma.approvalRequest.findMany({
          where,
          include: {
            agent: { select: { id: true, name: true } },
            conversation: {
              select: { id: true, channel: true, subject: true, intent: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.approvalRequest.count({ where }),
      ]);
      res.json({ success: true, data: items, meta: { page, limit, total } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/replies/generate',
  requireApiKeyScope('inbox:reply'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const workspaceId = await resolveDefaultWorkspaceId(req);
      const input = z
        .object({
          contactEmail: z.string().trim().email(),
          firstName: z.string().trim().optional(),
          lastName: z.string().trim().optional(),
          company: z.string().trim().optional(),
          channel: z.enum(['email', 'linkedin', 'whatsapp', 'webhook']).default('email'),
          subject: z.string().trim().optional(),
          bodyText: z.string().trim().min(1),
          agentId: z.string().uuid().optional(),
        })
        .parse(req.body);

      const result = await processIncomingMessageLifecycle({
        organizationId: req.apiKeyContext!.organizationId,
        workspaceId,
        ...input,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/replies/:id/approve',
  requireApiKeyScope('inbox:approve'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const input = z.object({ editedReply: z.string().trim().min(1).optional() }).parse(req.body ?? {});
      const approval = await prisma.approvalRequest.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          status: 'PENDING',
        },
        include: { conversation: { include: { contact: true } } },
      });
      if (!approval) throw new NotFoundError('Pending ApprovalRequest');

      const finalText = input.editedReply ?? approval.proposedReply;
      const decisionStatus = input.editedReply ? 'EDITED_AND_APPROVED' : 'APPROVED';
      const adapter = getChannelAdapter(approval.conversation.channel);
      const dispatch = await adapter.sendMessage({
        organizationId: approval.organizationId,
        workspaceId: approval.workspaceId,
        channel: approval.conversation.channel,
        recipientAddress: approval.conversation.contact.email,
        subject: approval.conversation.subject ?? undefined,
        bodyText: finalText,
        threadId: approval.conversation.externalThreadId ?? undefined,
        idempotencyKey: `ext_approval_${approval.id}`,
      });

      const ownerMember = await prisma.organizationMember.findFirst({
        where: { organizationId: approval.organizationId },
        orderBy: { createdAt: 'asc' },
        select: { userId: true },
      });

      const updated = await prisma.$transaction(async (tx) => {
        const reqUpdated = await tx.approvalRequest.update({
          where: { id: approval.id },
          data: {
            status: decisionStatus,
            editedReply: input.editedReply ?? null,
            reviewedById: ownerMember?.userId ?? null,
            reviewedAt: new Date(),
          },
        });
        if (ownerMember) {
          await tx.approvalDecision.create({
            data: {
              organizationId: approval.organizationId,
              approvalRequestId: approval.id,
              decision: decisionStatus,
              reviewerId: ownerMember.userId,
              editedText: input.editedReply ?? null,
              reason: `Approved via External API key (${req.apiKeyContext!.name})`,
            },
          });
        }
        if (dispatch.delivered) {
          await tx.message.create({
            data: {
              organizationId: approval.organizationId,
              conversationId: approval.conversationId,
              senderType: 'AI_AGENT',
              direction: 'OUTBOUND',
              recipientAddress: approval.conversation.contact.email,
              providerName: dispatch.providerName,
              bodyText: finalText,
              deliveryStatus: 'SENT',
              externalMessageId: dispatch.externalMessageId ?? null,
              idempotencyKey: `ext_approval_${approval.id}`,
            },
          });
        }
        return reqUpdated;
      });

      res.json({ success: true, data: { approval: updated, delivered: dispatch.delivered } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/replies/:id/reject',
  requireApiKeyScope('inbox:approve'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { reason } = z
        .object({ reason: z.string().trim().min(1).max(500).default('Rejected via External API') })
        .parse(req.body ?? {});
      const approval = await prisma.approvalRequest.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          status: 'PENDING',
        },
      });
      if (!approval) throw new NotFoundError('Pending ApprovalRequest');

      const ownerMember = await prisma.organizationMember.findFirst({
        where: { organizationId: approval.organizationId },
        orderBy: { createdAt: 'asc' },
        select: { userId: true },
      });

      const updated = await prisma.$transaction(async (tx) => {
        const reqUpdated = await tx.approvalRequest.update({
          where: { id: approval.id },
          data: {
            status: 'REJECTED',
            rejectionReason: reason,
            reviewedById: ownerMember?.userId ?? null,
            reviewedAt: new Date(),
          },
        });
        if (ownerMember) {
          await tx.approvalDecision.create({
            data: {
              organizationId: approval.organizationId,
              approvalRequestId: approval.id,
              decision: 'REJECTED',
              reviewerId: ownerMember.userId,
              reason: `${reason} (External API key: ${req.apiKeyContext!.name})`,
            },
          });
        }
        return reqUpdated;
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/replies/:id/redraft',
  requireApiKeyScope('inbox:reply'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const input = z
        .object({
          modifier: z
            .enum(['shorter', 'longer', 'more_professional', 'friendlier', 'more_persuasive', 'translate'])
            .optional(),
          targetLanguage: z.string().optional(),
        })
        .parse(req.body ?? {});

      const approval = await prisma.approvalRequest.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        include: {
          conversation: { include: { contact: true } },
          agent: { include: { configuration: true, model: true } },
        },
      });
      if (!approval) throw new NotFoundError('ApprovalRequest');

      const { result: regenOut, creditsAlreadyReserved } = await executeMeteredAICall(
        {
          organizationId: approval.organizationId,
          workspaceId: approval.workspaceId,
          creditsCost: 1,
        },
        async () => {
          const runtime = await resolveProviderRuntimeConfig({
            organizationId: approval.organizationId,
            providerId: approval.agent?.model?.providerId,
            modelKey: approval.agent?.model?.modelKey,
          });
          return getAIEngine().generateReply({
            config: runtime,
            systemInstructions:
              approval.agent?.configuration?.systemInstructions ?? 'Rewrite clearly and accurately.',
            communicationStyle: approval.agent?.configuration?.communicationStyle ?? 'professional',
            contactName: `${approval.conversation.contact.firstName} ${approval.conversation.contact.lastName ?? ''}`.trim(),
            conversationHistory: [{ role: 'user', content: approval.proposedReply }],
            modifier: input.modifier,
            targetLanguage: input.targetLanguage,
          });
        }
      );
      const { reply, completion } = regenOut;

      await recordAIUsage({
        organizationId: approval.organizationId,
        workspaceId: approval.workspaceId,
        agentId: approval.agentId,
        providerType: completion.providerType,
        modelKey: completion.modelKey,
        requestType: 'external_reply_regenerate',
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        estimatedCostUsd: completion.estimatedCostUsd,
        latencyMs: completion.latencyMs,
        creditsAlreadyReserved,
      });

      const updated = await prisma.approvalRequest.update({
        where: { id: approval.id },
        data: { proposedReply: reply },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/threads',
  requireApiKeyScope('inbox:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const channel = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
      const where: Prisma.ConversationWhereInput = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        ...(channel ? { channel } : {}),
        ...(search
          ? {
              OR: [
                { subject: { contains: search, mode: 'insensitive' } },
                { contact: { email: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      };
      const [conversations, total] = await Promise.all([
        prisma.conversation.findMany({
          where,
          include: {
            contact: { select: { id: true, firstName: true, lastName: true, email: true, company: true } },
            messages: { orderBy: { createdAt: 'desc' }, take: 1 },
          },
          orderBy: { updatedAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.conversation.count({ where }),
      ]);
      res.json({ success: true, data: conversations, meta: { page, limit, total } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/threads/:id',
  requireApiKeyScope('inbox:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const conversation = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        include: {
          contact: true,
          messages: { orderBy: { createdAt: 'asc' } },
        },
      });
      if (!conversation) throw new NotFoundError('Conversation');
      res.json({ success: true, data: conversation });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/threads/:id/messages',
  requireApiKeyScope('inbox:reply'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { bodyText } = z.object({ bodyText: z.string().trim().min(1).max(8000) }).parse(req.body);
      const conv = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        include: { contact: true },
      });
      if (!conv) throw new NotFoundError('Conversation');

      const dispatch = await getChannelAdapter(conv.channel).sendMessage({
        organizationId: conv.organizationId,
        workspaceId: conv.workspaceId,
        channel: conv.channel,
        recipientAddress: conv.contact.email,
        subject: conv.subject ?? undefined,
        bodyText,
        threadId: conv.externalThreadId ?? undefined,
        idempotencyKey: `ext_msg_${conv.id}_${Date.now()}`,
      });
      const msg = await prisma.message.create({
        data: {
          organizationId: conv.organizationId,
          conversationId: conv.id,
          senderType: 'HUMAN_AGENT',
          direction: 'OUTBOUND',
          recipientAddress: conv.contact.email,
          providerName: dispatch.providerName,
          bodyText,
          deliveryStatus: dispatch.delivered ? 'SENT' : 'FAILED',
          externalMessageId: dispatch.externalMessageId ?? null,
        },
      });
      res.status(201).json({ success: true, data: { message: msg, delivered: dispatch.delivered } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/contacts',
  requireApiKeyScope('leads:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const where = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        deletedAt: null,
      };
      const [contacts, total] = await Promise.all([
        prisma.contact.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit }),
        prisma.contact.count({ where }),
      ]);
      res.json({ success: true, data: contacts, meta: { page, limit, total } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/leads',
  requireApiKeyScope('leads:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const where: Prisma.LeadWhereInput = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(search
          ? {
              contact: {
                OR: [
                  { email: { contains: search, mode: 'insensitive' } },
                  { firstName: { contains: search, mode: 'insensitive' } },
                  { company: { contains: search, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      };
      const [leads, total] = await Promise.all([
        prisma.lead.findMany({
          where,
          include: {
            contact: { select: { id: true, firstName: true, lastName: true, email: true, company: true, jobTitle: true } },
            stage: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.lead.count({ where }),
      ]);
      res.json({ success: true, data: leads, meta: { page, limit, total } });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/leads/:id',
  requireApiKeyScope('leads:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const lead = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { contact: true, stage: true },
      });
      if (!lead) throw new NotFoundError('Lead');
      res.json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/leads',
  requireApiKeyScope('leads:write'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const workspaceId = await resolveDefaultWorkspaceId(req);
      const input = z
        .object({
          firstName: z.string().trim().min(1),
          lastName: z.string().trim().optional().nullable(),
          email: z.string().trim().email().toLowerCase(),
          company: z.string().trim().optional().nullable(),
          jobTitle: z.string().trim().optional().nullable(),
          source: z.string().trim().default('external_api'),
          score: z.coerce.number().int().min(0).max(100).default(0),
        })
        .parse(req.body);

      const created = await prisma.$transaction(async (tx) => {
        const contact = await tx.contact.upsert({
          where: { workspaceId_email: { workspaceId, email: input.email } },
          update: {
            firstName: input.firstName,
            lastName: input.lastName ?? undefined,
            company: input.company ?? undefined,
            jobTitle: input.jobTitle ?? undefined,
          },
          create: {
            organizationId: req.apiKeyContext!.organizationId,
            workspaceId,
            firstName: input.firstName,
            lastName: input.lastName ?? null,
            email: input.email,
            company: input.company ?? null,
            jobTitle: input.jobTitle ?? null,
          },
        });
        return tx.lead.create({
          data: {
            organizationId: req.apiKeyContext!.organizationId,
            workspaceId,
            contactId: contact.id,
            source: input.source,
            score: input.score,
            status: 'New',
          },
          include: { contact: true },
        });
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.patch(
  '/leads/:id',
  requireApiKeyScope('leads:write'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const existing = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!existing) throw new NotFoundError('Lead');
      const input = z
        .object({
          status: z.string().trim().optional(),
          score: z.coerce.number().int().min(0).max(100).optional(),
          dealValueCents: z.coerce.number().int().min(0).optional(),
        })
        .parse(req.body);
      const updated = await prisma.lead.update({
        where: { id: existing.id },
        data: input,
        include: { contact: true },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/meetings',
  requireApiKeyScope('meetings:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const meetings = await prisma.meeting.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        orderBy: { startTime: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: meetings });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/meetings',
  requireApiKeyScope('meetings:write'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const workspaceId = await resolveDefaultWorkspaceId(req);
      const input = z
        .object({
          title: z.string().trim().min(2).max(200),
          leadId: z.string().uuid().optional(),
          startTime: z.string().datetime(),
          endTime: z.string().datetime(),
          timezone: z.string().default('UTC'),
        })
        .parse(req.body);
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: req.apiKeyContext!.organizationId,
          workspaceId,
          title: input.title,
          leadId: input.leadId ?? null,
          startTime: new Date(input.startTime),
          endTime: new Date(input.endTime),
          timezone: input.timezone,
          status: 'PROPOSED',
        },
      });
      res.status(201).json({ success: true, data: meeting });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/workflows',
  requireApiKeyScope('workflows:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const workflows = await prisma.workflow.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        select: { id: true, name: true, description: true, status: true, version: true, createdAt: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
      });
      res.json({ success: true, data: workflows });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.post(
  '/workflows/:id/execute',
  requireApiKeyScope('workflows:write'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const wf = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
      });
      if (!wf) throw new NotFoundError('Workflow');
      const { triggerData } = z.object({ triggerData: z.record(z.unknown()).default({}) }).parse(req.body ?? {});
      const execution = await prisma.workflowExecution.create({
        data: {
          organizationId: wf.organizationId,
          workspaceId: wf.workspaceId,
          workflowId: wf.id,
          versionId: wf.activeVersionId,
          idempotencyKey: crypto.randomUUID(),
          triggerEvent: wf.triggerType,
          status: 'PENDING',
          triggerData: triggerData as Prisma.InputJsonValue,
        },
      });
      await executeWorkflowRun({ executionId: execution.id });
      const finished = await prisma.workflowExecution.findUnique({ where: { id: execution.id } });
      res.status(201).json({ success: true, data: finished });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/knowledge',
  requireApiKeyScope('knowledge:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const docs = await prisma.knowledgeDocument.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
        },
        select: { id: true, title: true, status: true, sourceType: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: docs });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/integrations/campaigns',
  requireApiKeyScope('integrations:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const connected = await prisma.integration.findMany({
        where: {
          organizationId: req.apiKeyContext!.organizationId,
          ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
          status: 'CONNECTED',
        },
        include: { credentials: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      const results = [];
      for (const conn of connected) {
        const adapter = getProviderAdapter(conn.provider);
        if (!adapter?.listCampaigns || !conn.credentials[0]) continue;
        const creds = JSON.parse(
          decryptSecret(conn.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
        ) as Record<string, string>;
        const campaigns = await adapter.listCampaigns(creds).catch(() => []);
        results.push({ integrationId: conn.id, provider: conn.provider, campaigns });
      }
      res.json({ success: true, data: results });
    } catch (err) {
      next(err);
    }
  }
);

externalRouter.get(
  '/analytics/summary',
  requireApiKeyScope('analytics:read'),
  async (req: ApiKeyRequest, res, next) => {
    try {
      const whereBase = {
        organizationId: req.apiKeyContext!.organizationId,
        ...(req.apiKeyContext!.workspaceId ? { workspaceId: req.apiKeyContext!.workspaceId } : {}),
      };
      const [leads, conversations, pendingApprovals, activeAgents, meetingsBooked, aiRepliesSent] =
        await Promise.all([
          prisma.lead.count({ where: { ...whereBase, deletedAt: null } }),
          prisma.conversation.count({ where: whereBase }),
          prisma.approvalRequest.count({ where: { ...whereBase, status: 'PENDING' } }),
          prisma.aIAgent.count({ where: { ...whereBase, status: 'ACTIVE', deletedAt: null } }),
          prisma.meeting.count({ where: { ...whereBase, status: 'CONFIRMED' } }),
          prisma.message.count({
            where: {
              organizationId: whereBase.organizationId,
              ...(whereBase.workspaceId ? { conversation: { workspaceId: whereBase.workspaceId } } : {}),
              senderType: 'AI_AGENT',
              direction: 'OUTBOUND',
            },
          }),
        ]);

      res.json({
        success: true,
        data: {
          leads,
          conversations,
          pendingApprovals,
          activeAgents,
          meetingsBooked,
          aiRepliesSent,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
