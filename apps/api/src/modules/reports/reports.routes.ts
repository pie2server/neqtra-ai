import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { sanitizeCsvCell } from '../../lib/csv.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

// shortcut: a file holds the newest 10,000 rows, stream the export if customers need more
const MAX_ROWS = 10_000;

export const reportsRouter = Router();

reportsRouter.use(requireAuth, requireTenantContext);

reportsRouter.get(
  '/',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const reports = await prisma.savedReport.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId
            ? { OR: [{ workspaceId: req.tenant!.workspaceId }, { workspaceId: null }] }
            : {}),
        },
        include: { executions: { orderBy: { createdAt: 'desc' }, take: 3 } },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: reports });
    } catch (err) {
      next(err);
    }
  }
);

reportsRouter.post(
  '/',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          name: z.string().trim().min(2).max(120),
          reportType: z.enum(['leads', 'pipeline', 'ai_usage', 'workflows']).default('leads'),
          config: z.record(z.string(), z.unknown()).default({}),
        })
        .parse(req.body);

      const report = await prisma.savedReport.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId: req.tenant!.workspaceId ?? null,
          createdById: req.auth!.userId,
          name: input.name,
          reportType: input.reportType,
          config: input.config as Prisma.InputJsonValue,
        },
      });
      res.status(201).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }
);

reportsRouter.get(
  '/:id/export',
  requirePermission('leads:export'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const report = await prisma.savedReport.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!report) throw new NotFoundError('SavedReport');

      const scope = {
        organizationId: req.tenant!.organizationId,
        ...(report.workspaceId ? { workspaceId: report.workspaceId } : {}),
      };
      let csv = '';
      if (report.reportType === 'ai_usage') {
        const rows = await prisma.aIUsageRecord.findMany({
          where: scope,
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
        });
        csv = [
          'provider,model,requestType,inputTokens,outputTokens,estimatedCostUsd,createdAt',
          ...rows.map((r) =>
            [
              sanitizeCsvCell(r.providerType),
              sanitizeCsvCell(r.modelKey),
              sanitizeCsvCell(r.requestType),
              r.inputTokens,
              r.outputTokens,
              r.estimatedCostUsd,
              r.createdAt.toISOString(),
            ].join(',')
          ),
        ].join('\n');
      } else if (report.reportType === 'pipeline') {
        const stages = await prisma.pipelineStage.findMany({
          where: { pipeline: scope },
          include: { pipeline: { select: { name: true } } },
          orderBy: [{ pipelineId: 'asc' }, { position: 'asc' }],
        });
        const totals = await prisma.lead.groupBy({
          by: ['stageId'],
          where: { ...scope, deletedAt: null, mergedIntoId: null },
          _count: { id: true },
          _sum: { dealValueCents: true },
        });
        csv = [
          'pipeline,stage,probability,leads,dealValueUsd',
          ...stages.map((s) => {
            const total = totals.find((t) => t.stageId === s.id);
            return [
              sanitizeCsvCell(s.pipeline.name),
              sanitizeCsvCell(s.name),
              s.probability,
              total?._count.id ?? 0,
              ((total?._sum.dealValueCents ?? 0) / 100).toFixed(2),
            ].join(',');
          }),
        ].join('\n');
      } else if (report.reportType === 'workflows') {
        const runs = await prisma.workflowExecution.findMany({
          where: scope,
          include: { workflow: { select: { name: true } } },
          orderBy: { startedAt: 'desc' },
          take: MAX_ROWS,
        });
        csv = [
          'workflow,status,trigger,durationMs,startedAt,error',
          ...runs.map((r) =>
            [
              sanitizeCsvCell(r.workflow.name),
              r.status,
              sanitizeCsvCell(r.triggerEvent),
              r.durationMs,
              r.startedAt.toISOString(),
              sanitizeCsvCell(r.error),
            ].join(',')
          ),
        ].join('\n');
      } else {
        const leads = await prisma.lead.findMany({
          where: { ...scope, deletedAt: null, mergedIntoId: null },
          include: { contact: true },
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
        });
        csv = [
          'email,company,status,score,dealValueUsd,source,createdAt',
          ...leads.map((l) =>
            [
              sanitizeCsvCell(l.contact.email),
              sanitizeCsvCell(l.contact.company ?? ''),
              sanitizeCsvCell(l.status),
              l.score,
              (l.dealValueCents / 100).toFixed(2),
              sanitizeCsvCell(l.source ?? ''),
              l.createdAt.toISOString(),
            ].join(',')
          ),
        ].join('\n');
      }

      await prisma.reportExecution.create({
        data: {
          reportId: report.id,
          status: 'COMPLETED',
          rowCount: csv.split('\n').length - 1,
        },
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="neqtra-report-${report.id}.csv"`);
      res.send(csv);
    } catch (err) {
      next(err);
    }
  }
);
