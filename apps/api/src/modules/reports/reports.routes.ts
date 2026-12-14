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

export const reportsRouter = Router();

reportsRouter.use(requireAuth, requireTenantContext);

reportsRouter.get(
  '/',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const reports = await prisma.savedReport.findMany({
        where: { organizationId: req.tenant!.organizationId },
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
          config: z.record(z.unknown()).default({}),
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

      let csv = '';
      if (report.reportType === 'ai_usage') {
        const rows = await prisma.aIUsageRecord.findMany({
          where: { organizationId: req.tenant!.organizationId },
          orderBy: { createdAt: 'desc' },
          take: 500,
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
      } else {
        const leads = await prisma.lead.findMany({
          where: { organizationId: req.tenant!.organizationId, deletedAt: null },
          include: { contact: true },
          take: 500,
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
