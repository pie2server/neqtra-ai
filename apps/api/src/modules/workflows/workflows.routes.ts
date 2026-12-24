import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { WORKFLOW_TEMPLATES } from './templates.js';
import { assertWorkflowRunsLeft } from '../../lib/plan-limits.js';
import { cancelWorkflowRun, executeWorkflowRun } from './engine.js';
import { enforcePlanQuota } from '../../lib/plan-limits.js';
import { redactSensitivePayload } from './condition-evaluator.js';
import { resolveNotifications } from '../notifications/notify.js';
import {
  enqueueWorkflowExecutionJob,
  getWorkerTelemetry,
  runWorkerRecoveryTick,
} from '../../workers/scheduler.js';
import { getBullMQQueueMetrics, getTenantFailedJobs } from '../../workers/queues.js';
import { getRedisHealth } from '../../lib/redis.js';
import {
  getMailboxRotationPool,
  resumeMailboxFromBounceGuard,
  updateMailboxDailyCap,
} from './outbound-rotation.js';
import { processDueSequenceSteps } from './sequence-runner.js';

export const workflowsRouter = Router();

workflowsRouter.use(requireAuth, requireTenantContext);

const definitionSchema = z.object({
  nodes: z.array(
    z.object({
      nodeKey: z.string().min(1),
      nodeType: z.string().min(1),
      label: z.string().min(1),
      positionX: z.number().default(0),
      positionY: z.number().default(0),
      config: z.record(z.string(), z.unknown()).default({}),
    })
  ),
  edges: z
    .array(
      z.object({
        sourceNodeKey: z.string().min(1),
        targetNodeKey: z.string().min(1),
        conditionBranch: z.enum(['true', 'false', 'approved', 'rejected', 'default']).optional(),
        label: z.string().optional(),
      })
    )
    .default([]),
});

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

// ============================================================================
// 1. REAL-DB METRICS & TEMPLATES
// ============================================================================

workflowsRouter.get(
  '/metrics',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const startOfToday = new Date();
      startOfToday.setUTCHours(0, 0, 0, 0);

      const whereBase = { organizationId: req.tenant!.organizationId, workspaceId };

      const [
        totalWorkflows,
        activeWorkflows,
        pausedWorkflows,
        executionsToday,
        successfulExecutions,
        failedExecutions,
        awaitingApprovals,
        avgDur,
      ] = await Promise.all([
        prisma.workflow.count({ where: whereBase }),
        prisma.workflow.count({ where: { ...whereBase, status: 'ACTIVE' } }),
        prisma.workflow.count({ where: { ...whereBase, status: 'PAUSED' } }),
        prisma.workflowExecution.count({
          where: { ...whereBase, startedAt: { gte: startOfToday } },
        }),
        prisma.workflowExecution.count({ where: { ...whereBase, status: 'COMPLETED' } }),
        prisma.workflowExecution.count({ where: { ...whereBase, status: 'FAILED' } }),
        prisma.workflowApproval.count({ where: { ...whereBase, status: 'PENDING' } }),
        prisma.workflowExecution.aggregate({
          where: { ...whereBase, status: 'COMPLETED' },
          _avg: { durationMs: true },
        }),
      ]);

      res.json({
        success: true,
        data: {
          totalWorkflows,
          activeWorkflows,
          pausedWorkflows,
          executionsToday,
          successfulExecutions,
          failedExecutions,
          awaitingApprovals,
          averageDurationMs: Math.round(avgDur._avg.durationMs ?? 0),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get('/templates', requirePermission('workflows:read'), (_req, res) => {
  res.json({ success: true, data: WORKFLOW_TEMPLATES });
});

workflowsRouter.post(
  '/templates/:key/clone',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tpl = WORKFLOW_TEMPLATES.find((t) => t.key === String(req.params.key));
      if (!tpl) throw new NotFoundError('Workflow template');
      const workspaceId = await resolveWorkspaceId(req);

      const workflow = await prisma.workflow.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          createdById: req.auth!.userId,
          name: tpl.name,
          description: tpl.description,
          triggerType: tpl.triggerType,
          status: 'DRAFT',
          version: 1,
          definition: tpl.definition as unknown as Prisma.InputJsonValue,
        },
      });

      res.status(201).json({ success: true, data: workflow });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2. EXECUTIONS & WORKFLOW APPROVALS
// ============================================================================

workflowsRouter.get(
  '/executions',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const executions = await prisma.workflowExecution.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          workflow: { select: { id: true, name: true, triggerType: true } },
          nodeExecutions: { orderBy: { startedAt: 'asc' } },
        },
        orderBy: { startedAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: executions });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get(
  '/executions/:executionId',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const exec = await prisma.workflowExecution.findFirst({
        where: {
          id: String(req.params.executionId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          workflow: { select: { id: true, name: true, triggerType: true } },
          version: true,
          nodeExecutions: { orderBy: { startedAt: 'asc' } },
          approvals: true,
          schedules: true,
        },
      });
      if (!exec) throw new NotFoundError('WorkflowExecution');
      res.json({ success: true, data: exec });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/executions/:executionId/cancel',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const exec = await prisma.workflowExecution.findFirst({
        where: {
          id: String(req.params.executionId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!exec) throw new NotFoundError('WorkflowExecution');

      if (!(await cancelWorkflowRun(exec.id))) throw new ConflictError('This run has already ended.');
      const updated = await prisma.workflowExecution.findUniqueOrThrow({ where: { id: exec.id } });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/executions/:executionId/retry',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const exec = await prisma.workflowExecution.findFirst({
        where: {
          id: String(req.params.executionId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!exec) throw new NotFoundError('WorkflowExecution');

      const claimed = await prisma.workflowExecution.updateMany({
        where: { id: exec.id, status: 'FAILED' },
        data: { status: 'PENDING', error: null, startedAt: new Date() },
      });
      if (!claimed.count) throw new ConflictError('Only a failed run can be retried.');

      const queued = await enqueueWorkflowExecutionJob({
        executionId: exec.id,
        organizationId: exec.organizationId ?? req.tenant!.organizationId,
        startNodeKey: exec.currentNodeKey ?? undefined,
        actorId: req.auth!.userId,
        idempotencySuffix: `retry_${Date.now()}`,
      });
      if (!queued.queued) {
        setImmediate(() => {
          executeWorkflowRun({
            executionId: exec.id,
            startNodeKey: exec.currentNodeKey ?? undefined,
            actorId: req.auth!.userId,
          }).catch(() => {});
        });
      }

      res.json({
        success: true,
        data: { retrying: true, executionId: exec.id, dispatch: queued.via },
      });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get(
  '/approvals',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const approvals = await prisma.workflowApproval.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          status: 'PENDING',
        },
        include: {
          execution: {
            include: { workflow: { select: { id: true, name: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: approvals });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/approvals/:approvalId/approve',
  requirePermission('inbox:approve'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { comment } = z.object({ comment: z.string().max(500).optional() }).parse(req.body ?? {});
      const approval = await prisma.workflowApproval.findFirst({
        where: {
          id: String(req.params.approvalId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          status: 'PENDING',
        },
      });
      if (!approval) throw new NotFoundError('Pending WorkflowApproval');

      const decided = await prisma.workflowApproval.updateMany({
        where: { id: approval.id, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          approverId: req.auth!.userId,
          comment: comment ?? null,
          decidedAt: new Date(),
        },
      });
      if (!decided.count) throw new ConflictError('This approval was already decided.');
      const updated = await prisma.workflowApproval.findUniqueOrThrow({ where: { id: approval.id } });
      await resolveNotifications(`workflow-approval_${approval.id}`);

      await prisma.workflowNodeExecution.updateMany({
        where: { executionId: approval.executionId, nodeKey: approval.nodeKey },
        data: { status: 'COMPLETED', completedAt: new Date(), outputData: { branch: 'approved' } },
      });

      // Resume workflow along approved branch asynchronously
      await executeWorkflowRun({
        executionId: approval.executionId,
        startNodeKey: approval.nodeKey,
        branchOverride: 'approved',
        actorId: req.auth!.userId,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/approvals/:approvalId/reject',
  requirePermission('inbox:approve'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { comment } = z
        .object({ comment: z.string().max(500).default('Rejected by approver') })
        .parse(req.body ?? {});
      const approval = await prisma.workflowApproval.findFirst({
        where: {
          id: String(req.params.approvalId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          status: 'PENDING',
        },
      });
      if (!approval) throw new NotFoundError('Pending WorkflowApproval');

      const decided = await prisma.workflowApproval.updateMany({
        where: { id: approval.id, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          approverId: req.auth!.userId,
          comment,
          decidedAt: new Date(),
        },
      });
      if (!decided.count) throw new ConflictError('This approval was already decided.');
      const updated = await prisma.workflowApproval.findUniqueOrThrow({ where: { id: approval.id } });
      await resolveNotifications(`workflow-approval_${approval.id}`);

      await prisma.workflowNodeExecution.updateMany({
        where: { executionId: approval.executionId, nodeKey: approval.nodeKey },
        data: { status: 'COMPLETED', completedAt: new Date(), outputData: { branch: 'rejected' } },
      });

      await executeWorkflowRun({
        executionId: approval.executionId,
        startNodeKey: approval.nodeKey,
        branchOverride: 'rejected',
        actorId: req.auth!.userId,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2B. OUTBOUND MAILBOX ROTATION & DAILY SEND CAPS
// ============================================================================

workflowsRouter.get(
  '/outbound/mailbox-pool',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const pool = await getMailboxRotationPool(req.tenant!.organizationId, workspaceId);
      res.json({ success: true, data: pool });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.patch(
  '/outbound/mailbox-pool/:integrationId',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const { dailySendLimit } = z
        .object({ dailySendLimit: z.coerce.number().int().min(5).max(500) })
        .parse(req.body);
      const updated = await updateMailboxDailyCap(
        req.tenant!.organizationId,
        workspaceId,
        String(req.params.integrationId),
        dailySendLimit
      );
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/outbound/mailbox-pool/:integrationId/resume',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const result = await resumeMailboxFromBounceGuard(
        req.tenant!.organizationId,
        workspaceId,
        String(req.params.integrationId)
      );
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 3. AUTOMATED SALES SEQUENCES (OPT-OUT & SUPPRESSION COMPLIANT)
// ============================================================================

workflowsRouter.get(
  '/sequences',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const sequences = await prisma.workflowSequence.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          steps: { orderBy: { stepOrder: 'asc' } },
          _count: { select: { enrollments: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: sequences });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/sequences',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          name: z.string().trim().min(2).max(120),
          description: z.string().max(500).optional(),
          stopOnReply: z.boolean().default(true),
          stopOnMeeting: z.boolean().default(true),
          steps: z
            .array(
              z.object({
                delayDays: z.coerce.number().int().min(0).max(90),
                channel: z.enum(['email', 'linkedin', 'voice_call', 'whatsapp']).default('email'),
                subject: z.string().optional(),
                bodyTemplate: z.string().min(5),
              })
            )
            .min(1),
        })
        .parse(req.body);

      const sequence = await prisma.workflowSequence.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          name: input.name,
          description: input.description ?? null,
          status: 'ACTIVE',
          stopOnReply: input.stopOnReply,
          stopOnMeeting: input.stopOnMeeting,
          respectOptOut: true,
          steps: {
            create: input.steps.map((s, idx) => ({
              stepOrder: idx,
              delayDays: s.delayDays,
              channel: s.channel,
              subject: s.subject ?? null,
              bodyTemplate: s.bodyTemplate,
            })),
          },
        },
        include: { steps: { orderBy: { stepOrder: 'asc' } } },
      });

      res.status(201).json({ success: true, data: sequence });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/sequences/:sequenceId/enroll',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { contactId, leadId } = z
        .object({ contactId: z.string().uuid(), leadId: z.string().uuid().optional() })
        .parse(req.body);

      const sequence = await prisma.workflowSequence.findFirst({
        where: {
          id: String(req.params.sequenceId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: { steps: { orderBy: { stepOrder: 'asc' }, take: 1 } },
      });
      if (!sequence) throw new NotFoundError('WorkflowSequence');

      const contact = await prisma.contact.findFirst({
        where: {
          id: contactId,
          organizationId: req.tenant!.organizationId,
          workspaceId: sequence.workspaceId,
          deletedAt: null,
        },
      });
      if (!contact) throw new NotFoundError('Contact');

      if (leadId && !(await prisma.lead.count({ where: { id: leadId, contactId: contact.id, deletedAt: null } }))) {
        throw new NotFoundError('Lead');
      }

      // STRICT COMPLIANCE: Never enroll an unsubscribed / opted-out contact
      if (contact.optedOut) {
        throw new AppError(
          422,
          'CONTACT_OPTED_OUT',
          'Cannot enroll an unsubscribed or opted-out contact into a sales sequence.'
        );
      }

      const existing = await prisma.workflowEnrollment.findUnique({
        where: { sequenceId_contactId: { sequenceId: sequence.id, contactId: contact.id } },
      });
      if (existing) {
        throw new ConflictError('Contact is already enrolled in this sequence');
      }

      const firstDelayDays = sequence.steps[0]?.delayDays ?? 0;
      const enrollment = await prisma.workflowEnrollment.create({
        data: {
          organizationId: sequence.organizationId,
          workspaceId: sequence.workspaceId,
          sequenceId: sequence.id,
          contactId: contact.id,
          leadId: leadId ?? null,
          currentStep: 0,
          status: 'ACTIVE',
          nextRunAt: new Date(Date.now() + firstDelayDays * 24 * 60 * 60 * 1000),
        },
      });

      res.status(201).json({ success: true, data: enrollment });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/sequences/:sequenceId/bulk-enroll',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { contactIds } = z
        .object({ contactIds: z.array(z.string().uuid()).min(1).max(200) })
        .parse(req.body);

      const sequence = await prisma.workflowSequence.findFirst({
        where: {
          id: String(req.params.sequenceId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: { steps: { orderBy: { stepOrder: 'asc' }, take: 1 } },
      });
      if (!sequence) throw new NotFoundError('WorkflowSequence');

      const contacts = await prisma.contact.findMany({
        where: {
          id: { in: contactIds },
          organizationId: req.tenant!.organizationId,
          workspaceId: sequence.workspaceId,
          deletedAt: null,
        },
        select: { id: true, optedOut: true },
      });

      const existing = await prisma.workflowEnrollment.findMany({
        where: { sequenceId: sequence.id, contactId: { in: contacts.map((c) => c.id) } },
        select: { contactId: true },
      });
      const existingSet = new Set(existing.map((e) => e.contactId));
      const firstDelayDays = sequence.steps[0]?.delayDays ?? 0;
      const nextRunAt = new Date(Date.now() + firstDelayDays * 86_400_000);

      let enrolled = 0;
      let skippedOptOut = 0;
      let skippedExisting = 0;

      for (const c of contacts) {
        if (c.optedOut) {
          skippedOptOut += 1;
          continue;
        }
        if (existingSet.has(c.id)) {
          skippedExisting += 1;
          continue;
        }
        await prisma.workflowEnrollment.create({
          data: {
            organizationId: sequence.organizationId,
            workspaceId: sequence.workspaceId,
            sequenceId: sequence.id,
            contactId: c.id,
            currentStep: 0,
            status: 'ACTIVE',
            nextRunAt,
          },
        });
        enrolled += 1;
      }

      res.status(201).json({
        success: true,
        data: { enrolled, skippedOptOut, skippedExisting },
      });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.patch(
  '/sequences/:sequenceId/status',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { status } = z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'DRAFT']) }).parse(req.body);
      const sequence = await prisma.workflowSequence.findFirst({
        where: {
          id: String(req.params.sequenceId),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!sequence) throw new NotFoundError('WorkflowSequence');
      const updated = await prisma.workflowSequence.update({
        where: { id: sequence.id },
        data: { status },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/sequences/run-due',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const { sequenceId } = z
        .object({ sequenceId: z.string().uuid().optional() })
        .parse(req.body ?? {});
      const summary = await processDueSequenceSteps({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorUserId: req.auth!.userId,
        sequenceId,
      });
      res.json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 4. WORKFLOWS CRUD, IMMUTABLE VERSIONING & TRIGGER EXECUTION
// ============================================================================

workflowsRouter.get(
  '/',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const workflows = await prisma.workflow.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
          _count: { select: { executions: true, versions: true } },
        },
        orderBy: { updatedAt: 'desc' },
      });
      res.json({ success: true, data: workflows });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          name: z.string().trim().min(2).max(120),
          description: z.string().max(500).optional(),
          triggerType: z.string().default('lead.created'),
          definition: definitionSchema,
        })
        .parse(req.body);

      const workflow = await prisma.workflow.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          createdById: req.auth!.userId,
          name: input.name,
          description: input.description ?? null,
          triggerType: input.triggerType,
          status: 'DRAFT',
          version: 1,
          definition: input.definition as unknown as Prisma.InputJsonValue,
        },
      });

      res.status(201).json({ success: true, data: workflow });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get(
  '/worker-status',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const [scheduledCount, activeEnrollments, waitingExecutions, redis, bullmq] = await Promise.all([
        prisma.workflowSchedule.count({
          where: { organizationId: req.tenant!.organizationId, workspaceId, status: 'SCHEDULED' },
        }),
        prisma.workflowEnrollment.count({
          where: { organizationId: req.tenant!.organizationId, workspaceId, status: 'ACTIVE' },
        }),
        prisma.workflowExecution.count({
          where: {
            organizationId: req.tenant!.organizationId,
            workspaceId,
            status: { in: ['WAITING', 'AWAITING_APPROVAL'] },
          },
        }),
        getRedisHealth(),
        getBullMQQueueMetrics(),
      ]);
      res.json({
        success: true,
        data: {
          worker: getWorkerTelemetry(),
          redis,
          bullmq,
          queues: {
            scheduledDelayJobs: scheduledCount,
            activeFollowUpEnrollments: activeEnrollments,
            pausedOrWaitingExecutions: waitingExecutions,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get(
  '/failed-jobs',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const jobs = await getTenantFailedJobs(req.tenant!.organizationId);
      res.json({ success: true, data: jobs });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/worker-tick',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { ignoreBusinessHours } = z
        .object({ ignoreBusinessHours: z.boolean().default(false) })
        .parse(req.body ?? {});
      const summary = await runWorkerRecoveryTick({
        organizationId: req.tenant!.organizationId,
        ignoreBusinessHours,
      });
      res.json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.post(
  '/sequences/:id/cancel',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const sequence = await prisma.workflowSequence.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!sequence) throw new NotFoundError('WorkflowSequence');

      const [updatedSeq, updatedEnrollments] = await prisma.$transaction([
        prisma.workflowSequence.update({
          where: { id: sequence.id },
          data: { status: 'PAUSED' },
        }),
        prisma.workflowEnrollment.updateMany({
          where: { sequenceId: sequence.id, status: 'ACTIVE' },
          data: { status: 'CANCELLED', stopReason: 'Sequence paused/cancelled', completedAt: new Date() },
        }),
      ]);

      res.json({
        success: true,
        data: { sequence: updatedSeq, cancelledEnrollments: updatedEnrollments.count },
      });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.get(
  '/:id',
  requirePermission('workflows:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workflow = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          versions: { orderBy: { versionNumber: 'desc' } },
          executions: { orderBy: { startedAt: 'desc' }, take: 15 },
        },
      });
      if (!workflow) throw new NotFoundError('Workflow');
      res.json({ success: true, data: workflow });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.patch(
  '/:id',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('Workflow');

      const input = z
        .object({
          name: z.string().trim().min(2).max(120).optional(),
          description: z.string().max(500).nullable().optional(),
          triggerType: z.string().optional(),
          status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
          definition: definitionSchema.optional(),
        })
        .parse(req.body);

      const updated = await prisma.$transaction(async (tx) => {
        if (existing.status !== 'ACTIVE' && input.status === 'ACTIVE') {
          await enforcePlanQuota(tx, existing.organizationId, 'workflows');
        }
        return tx.workflow.update({
          where: { id: existing.id },
          data: {
            name: input.name,
            description: input.description,
            triggerType: input.triggerType,
            status: input.status,
            ...(input.definition
              ? { definition: input.definition as unknown as Prisma.InputJsonValue }
              : {}),
          },
        });
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/workflows/:id/publish
 * Creates an immutable WorkflowVersion snapshot and sets it as activeVersionId.
 */
workflowsRouter.post(
  '/:id/publish',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workflow = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
      });
      if (!workflow) throw new NotFoundError('Workflow');

      const nextNum = (workflow.versions[0]?.versionNumber ?? 0) + 1;
      const { updated, version } = await prisma.$transaction(async (tx) => {
        if (workflow.status !== 'ACTIVE') {
          await enforcePlanQuota(tx, workflow.organizationId, 'workflows');
        }
        const version = await tx.workflowVersion.create({
          data: {
            organizationId: workflow.organizationId,
            workflowId: workflow.id,
            versionNumber: nextNum,
            definition: workflow.definition as Prisma.InputJsonValue,
            publishedById: req.auth!.userId,
          },
        });

        const updated = await tx.workflow.update({
          where: { id: workflow.id },
          data: {
            status: 'ACTIVE',
            version: nextNum,
            activeVersionId: version.id,
          },
        });
        return { updated, version };
      });

      res.status(201).json({ success: true, data: { workflow: updated, version } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/workflows/:id/execute
 * Queues a WorkflowExecution against the active published version (or draft in testMode).
 */
workflowsRouter.post(
  '/:id/execute',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workflow = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!workflow) throw new NotFoundError('Workflow');

      const input = z
        .object({
          triggerData: z.record(z.string(), z.unknown()).default({}),
          idempotencyKey: z.string().max(128).optional(),
          syncWait: z.boolean().default(false),
          useDraft: z.boolean().default(false),
        })
        .parse(req.body ?? {});

      // Keys are unique in the whole table, so each one is stored under its own workflow
      const idempotencyKey = input.idempotencyKey && `${workflow.id}:${input.idempotencyKey}`;
      if (idempotencyKey) {
        const dup = await prisma.workflowExecution.findUnique({ where: { idempotencyKey } });
        if (dup) {
          res.status(200).json({ success: true, data: dup });
          return;
        }
      }

      await assertWorkflowRunsLeft(workflow.organizationId);
      const execution = await prisma.workflowExecution.create({
        data: {
          organizationId: workflow.organizationId,
          workspaceId: workflow.workspaceId,
          workflowId: workflow.id,
          versionId: input.useDraft ? null : workflow.activeVersionId,
          idempotencyKey: idempotencyKey ?? crypto.randomUUID(),
          triggerEvent: workflow.triggerType,
          status: 'PENDING',
          triggerData: redactSensitivePayload(input.triggerData) as Prisma.InputJsonValue,
        },
      });

      if (input.syncWait) {
        await executeWorkflowRun({ executionId: execution.id, actorId: req.auth!.userId });
        const finished = await prisma.workflowExecution.findUnique({
          where: { id: execution.id },
          include: {
            nodeExecutions: { orderBy: { startedAt: 'asc' } },
            approvals: true,
            schedules: true,
          },
        });
        res.status(201).json({ success: true, data: finished });
        return;
      }

      const queued = await enqueueWorkflowExecutionJob({
        executionId: execution.id,
        organizationId: execution.organizationId ?? workflow.organizationId,
        actorId: req.auth!.userId,
        idempotencySuffix: 'run',
      });
      if (!queued.queued) {
        setImmediate(() => {
          executeWorkflowRun({ executionId: execution.id, actorId: req.auth!.userId }).catch(() => {});
        });
      }

      res.status(202).json({ success: true, data: execution });
    } catch (err) {
      next(err);
    }
  }
);

workflowsRouter.delete(
  '/:id',
  requirePermission('workflows:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workflow = await prisma.workflow.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!workflow) throw new NotFoundError('Workflow');
      await prisma.workflow.delete({ where: { id: workflow.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);
