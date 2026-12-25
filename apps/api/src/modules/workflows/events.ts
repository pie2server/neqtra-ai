import { prisma, type Prisma } from '@neqtra/database';
import { logger } from '../../lib/logger.js';
import { workflowRunsLeft } from '../../lib/plan-limits.js';
import { enqueueWorkflowExecutionJob } from '../../workers/queues.js';
import {
  executeMeteredAICall,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from '../ai/ai.runtime.js';
import { dispatchDialerWebhookEvent } from '../dialer/integrations-sync.service.js';
import { notifyMembers, oncePerDay } from '../notifications/notify.js';
import { redactSensitivePayload } from './condition-evaluator.js';
import { executeWorkflowRun } from './engine.js';

/**
 * Things that happen in a workspace start the workflows and webhooks that wait for them. Nothing here
 * throws: whatever happened is already saved and must not fail because of an automation.
 */

/** Older workflows and webhooks use other names for the same event. The key is the one that is sent. */
const NAMES = {
  'lead.created': ['lead.created'],
  'lead.updated': ['lead.updated'],
  'lead.stage_changed': ['lead.stage_changed'],
  'conversation.message': ['conversation.message', 'conversation.message.received', 'message.received'],
  'reply.positive': ['reply.positive'],
  'meeting.requested': ['meeting.requested'],
  'meeting.booked': ['meeting.booked'],
  'meeting.no_show': ['meeting.no_show'],
  'schedule.daily': ['schedule.daily'],
} as const;
type EventName = keyof typeof NAMES;

const POSITIVE_INTENTS = ['INTERESTED', 'REQUESTING_PRICING', 'MEETING_REQUEST'];
const DAY_MS = 86_400_000;

interface Happened {
  organizationId: string;
  workspaceId: string;
  event: EventName;
  names?: string[];
  /** Identifies this one occurrence, so that it never starts the same workflow twice. */
  key: string;
  data: Record<string, unknown>;
}

async function startWorkflows({ workspaceId, event, names, key, data }: Happened): Promise<void> {
  const workflows = await prisma.workflow.findMany({
    where: {
      workspaceId,
      status: 'ACTIVE',
      triggerType: { in: names ?? [...NAMES[event]] },
      workspace: {
        deletedAt: null,
        organization: { deletedAt: null, status: { in: ['ACTIVE', 'TRIAL'] } },
      },
    },
    select: { id: true, organizationId: true, activeVersionId: true },
  });
  for (const workflow of workflows) {
    const { organizationId } = workflow;
    if ((await workflowRunsLeft(organizationId)) <= 0) {
      await notifyMembers({
        organizationId,
        workspaceId,
        permission: 'workflows:write',
        type: 'PROBLEM',
        title: 'Your workflows have stopped for this month',
        body: 'Your plan has no workflow runs left this month. Upgrade your plan in Billing to continue.',
        linkUrl: '/app/billing',
        dedupeKey: oncePerDay(`workflow_runs_${organizationId}`),
      });
      return;
    }
    const idempotencyKey = `auto:${workflow.id}:${event}:${key}`;
    const { count } = await prisma.workflowExecution.createMany({
      data: {
        organizationId,
        workspaceId,
        workflowId: workflow.id,
        versionId: workflow.activeVersionId,
        idempotencyKey,
        triggerEvent: event,
        status: 'PENDING',
        triggerData: redactSensitivePayload(data) as Prisma.InputJsonValue,
      },
      skipDuplicates: true,
    });
    if (!count) continue;
    const { id: executionId } = await prisma.workflowExecution.findUniqueOrThrow({
      where: { idempotencyKey },
      select: { id: true },
    });
    const { queued } = await enqueueWorkflowExecutionJob({ executionId, organizationId });
    if (!queued) await executeWorkflowRun({ executionId });
  }
}

async function happened(input: Happened): Promise<void> {
  await Promise.all([
    startWorkflows(input),
    dispatchDialerWebhookEvent({
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      event: input.event,
      alsoNamed: NAMES[input.event],
      entityId: input.key,
      data: input.data,
    }),
  ]);
}

const quietly = (what: string, work: () => Promise<void>): Promise<void> =>
  work().catch((err) => logger.error({ err, what }, 'Could not start automations'));

const leadData = (lead: Prisma.LeadGetPayload<{ include: { contact: true; stage: true } }>) => ({
  leadId: lead.id,
  score: lead.score,
  status: lead.status,
  stage: lead.stage?.name ?? null,
  dealValueCents: lead.dealValueCents,
  source: lead.source,
  notes: lead.notes ?? undefined,
  contactId: lead.contactId,
  firstName: lead.contact.firstName,
  lastName: lead.contact.lastName,
  email: lead.contact.email,
  company: lead.contact.company,
});

// shortcut: CSV imports don't call this, or one file would start thousands of runs; add a batch run if customers ask.
export const leadHappened = (
  leadId: string,
  event: 'lead.created' | 'lead.updated' | 'lead.stage_changed'
): Promise<void> =>
  quietly(event, async () => {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: { contact: true, stage: true },
    });
    if (!lead) return;
    await happened({
      organizationId: lead.organizationId,
      workspaceId: lead.workspaceId,
      event,
      key: event === 'lead.created' ? leadId : `${leadId}:${lead.updatedAt.getTime()}`,
      data: leadData(lead),
    });
  });

/** A customer wrote. `since`: when the mailbox was connected, as older messages are not news. */
export const messageArrived = (messageId: string, since?: Date): Promise<void> =>
  quietly('conversation.message', async () => {
    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: { conversation: { include: { contact: true } } },
    });
    if (!message || message.direction !== 'INBOUND') return;
    const receivedAt = message.receivedAt ?? message.createdAt;
    if (receivedAt.getTime() < Math.max(Date.now() - DAY_MS, since?.getTime() ?? 0)) return;

    const { conversation } = message;
    const { organizationId, workspaceId, channel, contact } = conversation;
    const lead = await prisma.lead.findFirst({
      where: { workspaceId, contactId: contact.id, deletedAt: null, mergedIntoId: null },
      include: { contact: true, stage: true },
      orderBy: { createdAt: 'desc' },
    });
    const base = {
      organizationId,
      workspaceId,
      key: messageId,
      data: {
        ...(lead ? leadData(lead) : { contactId: contact.id, firstName: contact.firstName, email: contact.email }),
        conversationId: conversation.id,
        messageId,
        channel,
        subject: conversation.subject,
        messageText: message.bodyText.slice(0, 6000),
      } as Record<string, unknown>,
    };
    await happened({
      ...base,
      event: 'conversation.message',
      names: [...NAMES['conversation.message'], `${channel}.received`],
    });

    // Reading what a message means costs a credit, so only when a workflow waits for the answer
    const waiting = await prisma.workflow.count({
      where: { workspaceId, status: 'ACTIVE', triggerType: { in: ['reply.positive', 'meeting.requested'] } },
    });
    if (!waiting) return;
    const { result, creditsAlreadyReserved } = await executeMeteredAICall(
      { organizationId, workspaceId, creditsCost: 1 },
      async () =>
        getAIEngine().classifyMessage({
          config: await resolveProviderRuntimeConfig({ organizationId }),
          messageText: message.bodyText.slice(0, 6000),
        })
    );
    const { classification, completion } = result;
    await recordAIUsage({
      organizationId,
      workspaceId,
      userId: null,
      providerType: completion.providerType,
      modelKey: completion.modelKey,
      requestType: 'workflow_trigger',
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens,
      estimatedCostUsd: completion.estimatedCostUsd,
      latencyMs: completion.latencyMs,
      creditsAlreadyReserved,
    });
    const data = { ...base.data, intent: classification.intent, sentiment: classification.sentiment };
    if (POSITIVE_INTENTS.includes(classification.intent)) {
      await happened({ ...base, data, event: 'reply.positive' });
    }
    if (classification.intent === 'MEETING_REQUEST') {
      await happened({ ...base, data, event: 'meeting.requested' });
    }
  });

export const meetingHappened = (
  meetingId: string,
  event: 'meeting.booked' | 'meeting.no_show'
): Promise<void> =>
  quietly(event, async () => {
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) return;
    const lead = meeting.leadId
      ? await prisma.lead.findUnique({
          where: { id: meeting.leadId },
          include: { contact: true, stage: true },
        })
      : null;
    await happened({
      organizationId: meeting.organizationId,
      workspaceId: meeting.workspaceId,
      event,
      key: meetingId,
      data: {
        ...(lead ? leadData(lead) : {}),
        meetingId,
        title: meeting.title,
        startIso: meeting.startTime.toISOString(),
        endIso: meeting.endTime.toISOString(),
        timezone: meeting.timezone,
        guestName: meeting.guestName,
        guestEmail: meeting.guestEmail,
      },
    });
  });

/** Runs every few minutes; each workflow starts once per day (UTC). */
export const startDailyWorkflows = (): Promise<void> =>
  quietly('schedule.daily', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const workspaces = await prisma.workflow.findMany({
      where: {
        status: 'ACTIVE',
        triggerType: 'schedule.daily',
        executions: { none: { idempotencyKey: { endsWith: `:schedule.daily:${date}` } } },
      },
      select: { organizationId: true, workspaceId: true },
      distinct: ['workspaceId'],
    });
    for (const scope of workspaces) {
      await startWorkflows({ ...scope, event: 'schedule.daily', key: date, data: { date } });
    }
  });
