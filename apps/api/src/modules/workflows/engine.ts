import { prisma, type Prisma } from '@neqtra/database';
import {
  evaluateConditionGroup,
  redactSensitivePayload,
  type ConditionGroup,
} from './condition-evaluator.js';
import type { WorkflowDefinitionEdge, WorkflowDefinitionNode } from './templates.js';
import {
  executeMeteredAICall,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from '../ai/ai.runtime.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { AppError } from '@neqtra/shared';
import { dispatchDialerWebhookEvent } from '../dialer/integrations-sync.service.js';
import { notifyMembers, oncePerDay } from '../notifications/notify.js';
import { computeScheduledResumeUtc, normalizeIanaTimeZone } from '../../lib/timezone.js';

interface WorkflowGraph {
  nodes: WorkflowDefinitionNode[];
  edges: WorkflowDefinitionEdge[];
}

/**
 * Executes a WorkflowExecution starting from `startNodeKey` (or the trigger node).
 * - Uses immutable WorkflowVersion definition when present.
 * - Persists per-node checkpoints in WorkflowNodeExecution (idempotent resume).
 * - Pauses cleanly on `delay` (creates persistent WorkflowSchedule) and `request_approval` (creates WorkflowApproval).
 * - Redacts sensitive fields before storing logs.
 */
export async function executeWorkflowRun(input: {
  executionId: string;
  startNodeKey?: string;
  branchOverride?: 'approved' | 'rejected';
  actorId?: string | null;
}): Promise<void> {
  const exec = await prisma.workflowExecution.findUnique({
    where: { id: input.executionId },
    include: {
      workflow: true,
      version: true,
      nodeExecutions: true,
    },
  });
  if (!exec || exec.status === 'CANCELLED') return;

  const organizationId = exec.organizationId ?? exec.workflow.organizationId;
  const workspaceId = exec.workspaceId ?? exec.workflow.workspaceId;
  const graph = ((exec.version?.definition ?? exec.workflow.definition) as unknown as WorkflowGraph) ?? {
    nodes: [],
    edges: [],
  };

  const nodeMap = new Map(graph.nodes.map((n) => [n.nodeKey, n]));
  const completedKeys = new Set(
    exec.nodeExecutions
      .filter((ne) => ne.status === 'COMPLETED' || ne.status === 'WAITING')
      .map((ne) => ne.nodeKey)
  );

  const context: Record<string, unknown> = {
    trigger: (exec.triggerData as Record<string, unknown>) ?? {},
    ...((exec.contextData as Record<string, unknown>) ?? {}),
  };

  // Every status change below leaves a run alone that was cancelled in the meantime
  const notCancelled = { id: exec.id, status: { not: 'CANCELLED' as const } };
  const started = await prisma.workflowExecution.updateMany({
    where: { id: exec.id, status: { notIn: ['CANCELLED', 'COMPLETED'] } },
    data: { status: 'RUNNING' },
  });
  if (!started.count) return;
  // Notes need an author: whoever started the run, or else whoever made the workflow
  const authorId = input.actorId ?? exec.workflow.createdById;
  // The wait is over. The time also shows the recovery worker that this run is alive.
  await prisma.workflowNodeExecution.updateMany({
    where: { executionId: exec.id, status: 'WAITING' },
    data: { status: 'COMPLETED', completedAt: new Date() },
  });

  const branchOf = new Map(
    exec.nodeExecutions.map((ne) => [ne.nodeKey, (ne.outputData as { branch?: string } | null)?.branch])
  );
  const nextKey = (nodeKey: string, branch?: string): string | undefined => {
    const outgoing = graph.edges.filter((e) => e.sourceNodeKey === nodeKey);
    if (!branch) return outgoing[0]?.targetNodeKey;
    return (
      outgoing.find((e) => e.conditionBranch === branch) ??
      // An intent gate that says no must stop, unless it has a branch for exactly that
      (nodeMap.get(nodeKey)?.nodeType === 'ai_classify'
        ? undefined
        : outgoing.find((e) => e.conditionBranch === 'default')) ??
      (nodeMap.get(nodeKey)?.nodeType === 'request_approval'
        ? outgoing.find((e) => !e.conditionBranch)
        : undefined)
    )?.targetNodeKey;
  };

  const runStart = Date.now();
  let currentKey: string | undefined =
    input.startNodeKey ?? graph.nodes.find((n) => n.nodeType === 'trigger')?.nodeKey ?? graph.nodes[0]?.nodeKey;

  // If resuming from an approval node, jump straight to the approved/rejected branch target
  if (input.startNodeKey && input.branchOverride) {
    currentKey = nextKey(input.startNodeKey, input.branchOverride);
  }

  let steps = 0;
  const MAX_STEPS = 40;

  try {
    while (currentKey && steps < MAX_STEPS) {
      steps++;
      const node = nodeMap.get(currentKey);
      if (!node) break;

      const current = await prisma.workflowExecution.updateMany({
        where: notCancelled,
        data: { currentNodeKey: node.nodeKey },
      });
      if (!current.count) return;

      // Skip already-completed checkpointed node to prevent duplicate external actions
      if (completedKeys.has(node.nodeKey)) {
        currentKey = nextKey(node.nodeKey, branchOf.get(node.nodeKey));
        continue;
      }

      const nodeStart = Date.now();
      let nodeOutput: Record<string, unknown> = {};
      let chosenBranch: string | undefined;

      if (node.nodeType === 'trigger') {
        nodeOutput = { triggered: true, event: node.config.event ?? exec.triggerEvent };
      } else if (node.nodeType === 'condition') {
        const group: ConditionGroup = {
          logic: node.config.logic === 'OR' ? 'OR' : 'AND',
          rules: Array.isArray(node.config.rules) ? (node.config.rules as ConditionGroup['rules']) : [],
        };
        const matched = evaluateConditionGroup(group, context);
        chosenBranch = matched ? 'true' : 'false';
        nodeOutput = { matched, branch: chosenBranch };
      } else if (node.nodeType === 'ai_classify') {
        const text = String(
          (context.trigger as Record<string, unknown>)?.messageText ??
            (context.trigger as Record<string, unknown>)?.notes ??
            'Inbound sales inquiry'
        );
        const { result: clsOut, creditsAlreadyReserved } = await executeMeteredAICall(
          { organizationId, workspaceId, creditsCost: 1 },
          async () => {
            const runtime = await resolveProviderRuntimeConfig({ organizationId });
            return getAIEngine().classifyMessage({
              config: runtime,
              messageText: text,
            });
          }
        );
        const { classification, safety, completion } = clsOut;
        await recordAIUsage({
          organizationId,
          workspaceId,
          userId: input.actorId ?? null,
          providerType: completion.providerType,
          modelKey: completion.modelKey,
          requestType: 'workflow_ai_classify',
          inputTokens: completion.inputTokens,
          outputTokens: completion.outputTokens,
          estimatedCostUsd: completion.estimatedCostUsd,
          latencyMs: completion.latencyMs,
          creditsAlreadyReserved,
        });
        nodeOutput = { classification, safety };
        if (typeof node.config.intent === 'string') {
          const matched = classification.intent === node.config.intent;
          const hasYesBranch = graph.edges.some(
            (e) => e.sourceNodeKey === node.nodeKey && e.conditionBranch === 'true'
          );
          chosenBranch = matched ? (hasYesBranch ? 'true' : undefined) : 'false';
          nodeOutput = { ...nodeOutput, matched, branch: chosenBranch };
        }
      } else if (node.nodeType === 'crm_add_note') {
        const leadId = String((context.trigger as Record<string, unknown>)?.leadId ?? '');
        const content = String(node.config.content ?? 'Automated workflow note');
        if (leadId && authorId) {
          const lead = await prisma.lead.findFirst({
            where: { id: leadId, organizationId, deletedAt: null },
          });
          if (lead) {
            const note = await prisma.internalNote.create({
              data: {
                organizationId,
                workspaceId: lead.workspaceId,
                leadId: lead.id,
                authorId,
                content,
              },
            });
            await recordActivityEvent({
              organizationId,
              workspaceId: lead.workspaceId,
              actorId: authorId,
              leadId: lead.id,
              eventType: 'NOTE_ADDED',
              title: `Workflow "${exec.workflow.name}" added note`,
              description: content.slice(0, 140),
            });
            nodeOutput = { noteId: note.id, leadId: lead.id };
          } else {
            nodeOutput = { skipped: true, reason: 'Lead not found in tenant' };
          }
        } else {
          nodeOutput = { skipped: true, reason: 'No leadId in trigger payload' };
        }
      } else if (node.nodeType === 'crm_update_lead') {
        const leadId = String((context.trigger as Record<string, unknown>)?.leadId ?? '');
        const nextStatus = typeof node.config.status === 'string' ? node.config.status : undefined;
        if (leadId && nextStatus) {
          const updated = await prisma.lead.updateMany({
            where: { id: leadId, organizationId, deletedAt: null },
            data: { status: nextStatus },
          });
          nodeOutput = { updatedCount: updated.count, status: nextStatus };
        } else {
          nodeOutput = { skipped: true };
        }
      } else if (node.nodeType === 'comm_notify_team') {
        const title = String(node.config.title ?? `Workflow alert: ${exec.workflow.name}`);
        const body = String(node.config.body ?? `Triggered by ${exec.triggerEvent ?? 'workflow'}`);
        const notifiedUsers = await notifyMembers({
          organizationId,
          workspaceId: exec.workspaceId,
          type: 'WORKFLOW_ALERT',
          title,
          body,
          linkUrl: '/app/automations',
        });
        nodeOutput = { notifiedUsers, title };
      } else if (node.nodeType === 'delay') {
        const durationMin = Math.max(1, Number(node.config.durationMinutes ?? 60));
        const ws = await prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { timezone: true, companyProfile: true },
        });
        const tz = normalizeIanaTimeZone(
          typeof node.config.timezone === 'string' && node.config.timezone.trim()
            ? node.config.timezone
            : ws?.timezone
        );
        const profileBh = (
          ws?.companyProfile as {
            businessHours?: { startHour?: number; endHour?: number; workDays?: number[] };
          } | null
        )?.businessHours;

        const resumeAt = computeScheduledResumeUtc(new Date(), {
          delayMinutes: durationMin,
          timezone: tz,
          businessHoursOnly: Boolean(node.config.businessHoursOnly),
          startHour: profileBh?.startHour ?? 9,
          endHour: profileBh?.endHour ?? 17,
          workDays: profileBh?.workDays,
        });
        const nextEdge = graph.edges.find((e) => e.sourceNodeKey === node.nodeKey);

        await prisma.workflowNodeExecution.upsert({
          where: { executionId_nodeKey: { executionId: exec.id, nodeKey: node.nodeKey } },
          update: {
            status: 'WAITING',
            outputData: { resumeAt: resumeAt.toISOString(), durationMinutes: durationMin, timezone: tz },
            durationMs: Date.now() - nodeStart,
          },
          create: {
            executionId: exec.id,
            nodeKey: node.nodeKey,
            nodeType: node.nodeType,
            label: node.label,
            status: 'WAITING',
            inputData: redactSensitivePayload(node.config) as Prisma.InputJsonValue,
            outputData: { resumeAt: resumeAt.toISOString(), durationMinutes: durationMin, timezone: tz },
            durationMs: Date.now() - nodeStart,
          },
        });

        if (nextEdge) {
          await prisma.workflowSchedule.create({
            data: {
              organizationId,
              workspaceId,
              workflowId: exec.workflowId,
              executionId: exec.id,
              nextNodeKey: nextEdge.targetNodeKey,
              resumeAt,
              timezone: tz,
              businessHoursOnly: Boolean(node.config.businessHoursOnly),
            },
          });

        }

        await prisma.workflowExecution.updateMany({
          where: notCancelled,
          data: {
            status: 'WAITING',
            contextData: redactSensitivePayload(context) as Prisma.InputJsonValue,
            durationMs: Date.now() - runStart,
          },
        });
        return;
      } else if (node.nodeType === 'request_approval') {
        const approval = await prisma.workflowApproval.create({
          data: {
            organizationId,
            workspaceId,
            executionId: exec.id,
            nodeKey: node.nodeKey,
            actionSummary: String(node.config.actionSummary ?? `Approve step: ${node.label}`),
            proposedPayload: redactSensitivePayload({
              nodeConfig: node.config,
              context,
            }) as Prisma.InputJsonValue,
            timeoutPolicy: String(node.config.timeoutPolicy ?? 'REMAIN_PAUSED'),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        await notifyMembers({
          organizationId,
          workspaceId,
          permission: 'inbox:approve',
          type: 'APPROVAL',
          title: `Workflow needs your OK: ${exec.workflow.name}`,
          body: approval.actionSummary,
          linkUrl: '/app/automations?tab=executions',
          dedupeKey: `workflow-approval_${approval.id}`,
        });

        await prisma.workflowNodeExecution.upsert({
          where: { executionId_nodeKey: { executionId: exec.id, nodeKey: node.nodeKey } },
          update: {
            status: 'AWAITING_APPROVAL',
            outputData: { approvalId: approval.id },
            durationMs: Date.now() - nodeStart,
          },
          create: {
            executionId: exec.id,
            nodeKey: node.nodeKey,
            nodeType: node.nodeType,
            label: node.label,
            status: 'AWAITING_APPROVAL',
            inputData: redactSensitivePayload(node.config) as Prisma.InputJsonValue,
            outputData: { approvalId: approval.id },
            durationMs: Date.now() - nodeStart,
          },
        });

        await prisma.workflowExecution.updateMany({
          where: notCancelled,
          data: {
            status: 'AWAITING_APPROVAL',
            contextData: redactSensitivePayload(context) as Prisma.InputJsonValue,
            durationMs: Date.now() - runStart,
          },
        });
        return;
      } else if (node.nodeType === 'n8n_trigger') {
        const { deliveries } = await dispatchDialerWebhookEvent({
          organizationId,
          workspaceId,
          event: 'workflow.step',
          entityId: `${exec.id}:${node.nodeKey}`,
          data: { workflow: exec.workflow.name, step: node.label, ...(context.trigger as object) },
          toAll: true,
        });
        if (deliveries.some((d) => !d.success)) {
          throw new AppError(502, 'WEBHOOK_FAILED', 'A webhook of this workspace did not accept the data.');
        }
        nodeOutput = deliveries.length
          ? { deliveredTo: deliveries.length }
          : { skipped: true, reason: 'This workspace has no webhook yet. Add one under Integrations.' };
      } else {
        nodeOutput = { skipped: true, reason: `Unknown step type "${node.nodeType}"` };
      }

      context[node.nodeKey] = nodeOutput;
      completedKeys.add(node.nodeKey);

      await prisma.workflowNodeExecution.upsert({
        where: { executionId_nodeKey: { executionId: exec.id, nodeKey: node.nodeKey } },
        update: {
          status: 'COMPLETED',
          outputData: redactSensitivePayload(nodeOutput) as Prisma.InputJsonValue,
          durationMs: Date.now() - nodeStart,
          completedAt: new Date(),
        },
        create: {
          executionId: exec.id,
          nodeKey: node.nodeKey,
          nodeType: node.nodeType,
          label: node.label,
          status: 'COMPLETED',
          inputData: redactSensitivePayload(node.config) as Prisma.InputJsonValue,
          outputData: redactSensitivePayload(nodeOutput) as Prisma.InputJsonValue,
          durationMs: Date.now() - nodeStart,
          completedAt: new Date(),
        },
      });

      currentKey = nextKey(node.nodeKey, chosenBranch);
    }

    const finished = await prisma.workflowExecution.updateMany({
      where: notCancelled,
      data: {
        status: 'COMPLETED',
        contextData: redactSensitivePayload(context) as Prisma.InputJsonValue,
        durationMs: Date.now() - runStart,
        completedAt: new Date(),
      },
    });
    if (!finished.count) return;

    await prisma.workflow.update({
      where: { id: exec.workflowId },
      data: {
        lastExecutedAt: new Date(),
        totalExecutions: { increment: 1 },
        successfulExecutions: { increment: 1 },
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Workflow execution failed';
    await prisma.workflowExecution.updateMany({
      where: notCancelled,
      data: {
        status: 'FAILED',
        error: errMsg,
        durationMs: Date.now() - runStart,
        completedAt: new Date(),
      },
    });
    await prisma.workflow.update({
      where: { id: exec.workflowId },
      data: {
        lastExecutedAt: new Date(),
        totalExecutions: { increment: 1 },
      },
    });
    await notifyMembers({
      organizationId,
      workspaceId,
      permission: 'workflows:write',
      type: 'PROBLEM',
      title: `Workflow stopped: ${exec.workflow.name}`,
      body:
        err instanceof AppError ? err.message : 'One of its steps failed. Open it to see which one.',
      linkUrl: '/app/automations?tab=executions',
      dedupeKey: oncePerDay(`workflow_${exec.workflowId}`),
    });
  }
}

/** Stops a run and everything it still waits for. Returns false when it had already ended. */
export async function cancelWorkflowRun(executionId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Checked in the update itself: the run may finish while somebody is looking at it.
    const cancelled = await tx.workflowExecution.updateMany({
      where: { id: executionId, status: { in: ['PENDING', 'RUNNING', 'WAITING', 'AWAITING_APPROVAL'] } },
      data: { status: 'CANCELLED', completedAt: new Date(), cancelledAt: new Date() },
    });
    if (cancelled.count === 0) return false;
    await tx.workflowSchedule.updateMany({
      where: { executionId, status: 'SCHEDULED' },
      data: { status: 'CANCELLED' },
    });
    await tx.workflowApproval.updateMany({
      where: { executionId, status: 'PENDING' },
      data: { status: 'EXPIRED', decidedAt: new Date() },
    });
    return true;
  });
}
