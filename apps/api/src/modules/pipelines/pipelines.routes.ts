import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { NotFoundError, ValidationError } from '@neqtra/shared';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { leadHappened } from '../workflows/events.js';
import { realtimeBus } from '../../lib/realtime.js';
import { computeDealHealth } from './deal-progression.js';

export const pipelinesRouter = Router();

pipelinesRouter.use(requireAuth, requireTenantContext);

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const firstWs = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!firstWs) throw new NotFoundError('Workspace');
  return firstWs.id;
}

const CARDS_PER_STAGE = 100;

// shortcut: totals and deal health still read every open lead, move them into SQL when a workspace passes ~50,000 leads.
pipelinesRouter.get(
  '/',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const attentionOnly = req.query.attention === 'true';

      const pipelines = await prisma.pipeline.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          stages: {
            orderBy: { position: 'asc' },
            include: {
              leads: {
                where: {
                  deletedAt: null,
                  mergedIntoId: null,
                  ...(ownerId ? { ownerId } : {}),
                },
                include: {
                  contact: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      email: true,
                      company: true,
                      conversations: {
                        orderBy: { lastMessageAt: 'desc' },
                        take: 1,
                        select: {
                          lastMessageAt: true,
                          intent: true,
                          messages: {
                            orderBy: { sentAt: 'desc' },
                            take: 1,
                            select: { direction: true },
                          },
                        },
                      },
                    },
                  },
                  owner: { select: { id: true, fullName: true, email: true } },
                },
                orderBy: { updatedAt: 'desc' },
              },
            },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

      const enriched = pipelines.map((p) => {
        let atRiskCount = 0;
        let staleCount = 0;
        const stages = p.stages.map((s) => {
          const leads = s.leads.map((l) => {
            const latestConv = l.contact.conversations[0];
            const dealHealth = computeDealHealth({
              isWon: s.isWon,
              isLost: s.isLost,
              updatedAt: l.updatedAt,
              latestConversation: latestConv
                ? {
                    lastMessageAt: latestConv.lastMessageAt,
                    intent: latestConv.intent,
                    lastDirection: latestConv.messages[0]?.direction ?? null,
                  }
                : null,
            });
            if (dealHealth.status === 'AT_RISK') atRiskCount += 1;
            else if (dealHealth.status === 'STALE') staleCount += 1;
            const { conversations: _convs, ...contactRest } = l.contact;
            return {
              ...l,
              contact: contactRest,
              dealHealth,
            };
          });
          const matching = leads.filter(
            (l) =>
              (!attentionOnly || ['AT_RISK', 'STALE'].includes(l.dealHealth.status)) &&
              (!search ||
                [l.contact.firstName, l.contact.lastName, l.contact.company, l.contact.email, l.owner?.fullName]
                  .join(' ')
                  .toLowerCase()
                  .includes(search))
          );
          return {
            ...s,
            // Totals cover every lead; the board only draws the most recent cards
            leads: matching.slice(0, CARDS_PER_STAGE),
            matchingCount: matching.length,
            leadCount: leads.length,
            totalValueCents: leads.reduce((ls, l) => ls + l.dealValueCents, 0),
            expectedRevenueCents: leads.reduce(
              (ls, l) => ls + Math.round((l.dealValueCents * s.probability) / 100),
              0
            ),
          };
        });
        return {
          ...p,
          atRiskCount,
          staleCount,
          totalDealValueCents: stages.reduce((sum, s) => sum + s.totalValueCents, 0),
          expectedRevenueCents: stages.reduce((sum, s) => sum + s.expectedRevenueCents, 0),
          stages,
        };
      });

      res.json({ success: true, data: enriched });
    } catch (err) {
      next(err);
    }
  }
);

pipelinesRouter.post(
  '/',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          name: z.string().trim().min(2).max(100),
          stages: z
            .array(
              z.object({
                name: z.string().trim().min(1).max(60),
                probability: z.coerce.number().int().min(0).max(100).default(20),
                color: z.string().default('#6B7280'),
                isWon: z.boolean().default(false),
                isLost: z.boolean().default(false),
              })
            )
            .min(2),
        })
        .parse(req.body);

      const pipeline = await prisma.pipeline.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          name: input.name,
          isDefault: false,
          stages: {
            create: input.stages.map((s, idx) => ({
              name: s.name,
              position: idx,
              probability: s.probability,
              color: s.color,
              isWon: s.isWon,
              isLost: s.isLost,
            })),
          },
        },
        include: { stages: { orderBy: { position: 'asc' } } },
      });

      res.status(201).json({ success: true, data: pipeline });
    } catch (err) {
      next(err);
    }
  }
);

pipelinesRouter.post(
  '/:id/stages',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const pipeline = await prisma.pipeline.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: { stages: { orderBy: { position: 'desc' }, take: 1 } },
      });
      if (!pipeline) throw new NotFoundError('Pipeline');

      const input = z
        .object({
          name: z.string().trim().min(1).max(60),
          probability: z.coerce.number().int().min(0).max(100).default(25),
          color: z.string().default('#2563EB'),
          isWon: z.boolean().default(false),
          isLost: z.boolean().default(false),
        })
        .parse(req.body);

      const nextPos = (pipeline.stages[0]?.position ?? -1) + 1;
      const stage = await prisma.pipelineStage.create({
        data: {
          pipelineId: pipeline.id,
          name: input.name,
          position: nextPos,
          probability: input.probability,
          color: input.color,
          isWon: input.isWon,
          isLost: input.isLost,
        },
      });

      res.status(201).json({ success: true, data: stage });
    } catch (err) {
      next(err);
    }
  }
);

pipelinesRouter.post(
  '/move-lead',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          leadId: z.string().uuid(),
          targetStageId: z.string().uuid(),
          lostReason: z.string().trim().max(500).optional(),
        })
        .parse(req.body);

      const [lead, targetStage] = await Promise.all([
        prisma.lead.findFirst({
          where: {
            id: input.leadId,
            organizationId: req.tenant!.organizationId,
            deletedAt: null,
          },
          include: { stage: true, contact: true },
        }),
        prisma.pipelineStage.findFirst({
          where: {
            id: input.targetStageId,
            pipeline: { organizationId: req.tenant!.organizationId },
          },
          include: { pipeline: { select: { workspaceId: true } } },
        }),
      ]);

      if (!lead) throw new NotFoundError('Lead');
      if (!targetStage || targetStage.pipeline.workspaceId !== lead.workspaceId) {
        throw new NotFoundError('PipelineStage');
      }

      if (lead.stageId === targetStage.id) {
        throw new ValidationError('Lead is already in this pipeline stage');
      }

      const updated = await prisma.$transaction(async (tx) => {
        const nextLead = await tx.lead.update({
          where: { id: lead.id },
          data: {
            stageId: targetStage.id,
            status: targetStage.name,
            ...(input.lostReason ? { lostReason: input.lostReason } : {}),
          },
          include: {
            contact: true,
            stage: true,
            owner: { select: { id: true, fullName: true, email: true } },
          },
        });

        await tx.deal.updateMany({
          where: { leadId: lead.id, status: 'OPEN' },
          data: {
            stageId: targetStage.id,
            probability: targetStage.probability,
            status: targetStage.isWon ? 'WON' : targetStage.isLost ? 'LOST' : 'OPEN',
            ...(input.lostReason ? { lostReason: input.lostReason } : {}),
          },
        });

        return nextLead;
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId: lead.workspaceId,
        actorId: req.auth!.userId,
        leadId: lead.id,
        contactId: lead.contactId,
        eventType: 'PIPELINE_STAGE_CHANGED',
        title: `Moved ${lead.contact.firstName} from ${lead.stage?.name ?? lead.status} to ${targetStage.name}`,
        description: input.lostReason ? `Lost reason: ${input.lostReason}` : undefined,
        metadata: {
          fromStageId: lead.stageId,
          toStageId: targetStage.id,
          probability: targetStage.probability,
        },
      });

      realtimeBus.emit(
        req.tenant!.organizationId,
        'lead.stage_changed',
        {
          leadId: lead.id,
          fromStageId: lead.stageId,
          toStageId: targetStage.id,
          stageName: targetStage.name,
        },
        lead.workspaceId
      );
      void leadHappened(lead.id, 'lead.stage_changed');

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
