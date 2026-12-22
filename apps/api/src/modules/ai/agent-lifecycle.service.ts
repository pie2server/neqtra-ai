import { prisma, type Prisma } from '@neqtra/database';
import { AppError } from '@neqtra/shared';
import { detectEscalationKeyword, rankKnowledgeChunks } from '@neqtra/ai-engine';
import {
  executeMeteredAICall,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from './ai.runtime.js';
import {
  deliverReplyGuarded,
  isHumanTakeover,
  queueReplyForApproval,
  selectExecutionAgent,
  statusAfterCustomerReply,
} from './reply-policy.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { realtimeBus } from '../../lib/realtime.js';
import { isBusinessHourInTimeZone, normalizeIanaTimeZone } from '../../lib/timezone.js';

function isWithinWorkingHours(
  workingHoursRaw: unknown,
  now = new Date(),
  workspaceTimezone?: string | null
): boolean {
  if (!workingHoursRaw || typeof workingHoursRaw !== 'object') return true;
  const wh = workingHoursRaw as {
    enabled?: boolean;
    timezone?: string;
    startHour?: number;
    endHour?: number;
    days?: number[];
  };
  if (!wh.enabled) return true;
  return isBusinessHourInTimeZone(now, {
    timezone: normalizeIanaTimeZone(wh.timezone ?? workspaceTimezone),
    startHour: typeof wh.startHour === 'number' ? wh.startHour : 8,
    endHour: typeof wh.endHour === 'number' ? wh.endHour : 18,
    workDays: wh.days,
  });
}

async function computeNextOpenMeetingSlots(
  organizationId: string,
  workspaceId: string,
  count = 3
): Promise<string[]> {
  const from = new Date(Date.now() + 2 * 60 * 60 * 1000);
  from.setUTCMinutes(0, 0, 0);
  const to = new Date(from.getTime() + 48 * 60 * 60 * 1000);

  const busy = await prisma.meeting.findMany({
    where: {
      organizationId,
      workspaceId,
      status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
      startTime: { lt: to },
      endTime: { gt: from },
    },
    select: { startTime: true, endTime: true },
  });

  const slots: string[] = [];
  for (let dayOffset = 0; dayOffset < 2 && slots.length < count; dayOffset++) {
    for (const hour of [14, 15, 16]) {
      const start = new Date(from);
      start.setUTCDate(from.getUTCDate() + dayOffset);
      start.setUTCHours(hour, 0, 0, 0);
      if (start.getTime() <= Date.now()) continue;
      const end = new Date(start.getTime() + 30 * 60 * 1000);
      const conflict = busy.some((m) => m.startTime < end && m.endTime > start);
      if (!conflict) {
        slots.push(`${start.toISOString()} (30m UTC)`);
        if (slots.length >= count) break;
      }
    }
  }
  return slots;
}

export interface ProcessIncomingInput {
  organizationId: string;
  workspaceId: string;
  actorId?: string | null;
  contactEmail: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  jobTitle?: string;
  channel?: 'email' | 'linkedin' | 'whatsapp' | 'webhook';
  subject?: string;
  bodyText: string;
  externalThreadId?: string;
  externalMessageId?: string;
  agentId?: string;
}

/**
 * Full Autonomous AI Sales Agent Lifecycle:
 * Contact Identification -> Lead/Thread Matching -> Intent Classification ->
 * Opt-Out/Sequence Suppression -> Lead Scoring -> RAG Knowledge -> Calendar Slot Lookup ->
 * Reply Generation -> Grounding & Escalation Policies -> Approval Queue OR Authorized Auto-Send ->
 * Delivery -> Activity & Real-time Events.
 */
export async function processIncomingMessageLifecycle(input: ProcessIncomingInput) {
  const normalizedEmail = input.contactEmail.trim().toLowerCase();
  const channel = input.channel ?? 'email';
  const now = new Date();

  // 1. Contact identification + Lead qualification record
  const contact = await prisma.contact.upsert({
    where: {
      workspaceId_email: { workspaceId: input.workspaceId, email: normalizedEmail },
    },
    update: {
      firstName: input.firstName || undefined,
      lastName: input.lastName || undefined,
      company: input.company || undefined,
      jobTitle: input.jobTitle || undefined,
    },
    create: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      email: normalizedEmail,
      firstName: input.firstName?.trim() || normalizedEmail.split('@')[0],
      lastName: input.lastName?.trim() ?? null,
      company: input.company?.trim() ?? null,
      jobTitle: input.jobTitle?.trim() ?? null,
      source: channel,
    },
  });

  let lead = await prisma.lead.findFirst({
    where: { workspaceId: input.workspaceId, contactId: contact.id, deletedAt: null },
  });
  if (!lead) {
    lead = await prisma.lead.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        contactId: contact.id,
        source: channel,
        status: 'New',
        score: 20,
      },
    });
  }

  // 2. Conversation thread matching & inbound message persistence
  let conversation = input.externalThreadId
    ? await prisma.conversation.findFirst({
        where: { workspaceId: input.workspaceId, externalThreadId: input.externalThreadId },
      })
    : await prisma.conversation.findFirst({
        where: {
          workspaceId: input.workspaceId,
          contactId: contact.id,
          channel,
          status: { in: ['OPEN', 'AWAITING_APPROVAL', 'WAITING_FOR_CUSTOMER'] },
        },
        orderBy: { updatedAt: 'desc' },
      });

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        contactId: contact.id,
        channel,
        externalThreadId: input.externalThreadId ?? null,
        subject: input.subject ?? `Inquiry from ${contact.firstName}`,
        status: 'OPEN',
        unreadCount: 1,
        lastMessageAt: now,
      },
    });
  } else {
    conversation = await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        unreadCount: { increment: 1 },
        lastMessageAt: now,
        status: statusAfterCustomerReply(conversation.status),
      },
    });
  }

  const inboundMessage = await prisma.message.create({
    data: {
      organizationId: input.organizationId,
      conversationId: conversation.id,
      senderType: 'CONTACT',
      direction: 'INBOUND',
      bodyText: input.bodyText,
      externalMessageId: input.externalMessageId ?? null,
      deliveryStatus: 'DELIVERED',
      receivedAt: now,
      sentAt: now,
    },
  });

  if (isHumanTakeover(conversation)) {
    // A person owns this conversation: record the inbound message, but run no AI and spend no credits.
    realtimeBus.emit(
      input.organizationId,
      'conversation.updated',
      { conversationId: conversation.id, outcome: 'HUMAN_TAKEOVER' },
      input.workspaceId
    );
    return {
      contact,
      leadId: lead.id,
      conversationId: conversation.id,
      inboundMessageId: inboundMessage.id,
      outboundMessage: null,
      draft: null,
      approvalRequest: null,
      classification: null,
      leadScore: null,
      safety: null,
      grounding: null,
      matchedEscalationKeyword: null,
      withinWorkingHours: null,
      availableSlots: [],
      outcome: 'HUMAN_TAKEOVER' as const,
    };
  }

  const history = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'asc' },
    take: 12,
  });

  // 3. Resolve target Agent & Workspace Policies
  const [{ agent, executionMode }, workspace] = await Promise.all([
    selectExecutionAgent({
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      purpose: 'AUTOMATIC_REPLY',
    }),
    prisma.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { timezone: true, companyProfile: true },
    }),
  ]);

  // 4. Budget, Atomic Credit Reservation & AI Classification/Scoring/Drafting
  const chunks = await prisma.knowledgeChunk.findMany({
    where: {
      organizationId: input.organizationId,
      document: { workspaceId: input.workspaceId, status: 'READY' },
    },
    include: { document: { select: { id: true, title: true } } },
    take: 120,
  });
  const citations = rankKnowledgeChunks(
    input.bodyText,
    chunks.map((c) => ({
      documentId: c.document.id,
      documentTitle: c.document.title,
      chunkIndex: c.chunkIndex,
      content: c.content,
      embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
    })),
    4
  );

  const engine = getAIEngine();
  let clsResult: {
    classification: Awaited<ReturnType<typeof engine.classifyMessage>>['classification'];
    safety: Awaited<ReturnType<typeof engine.classifyMessage>>['safety'];
    clsComp: Awaited<ReturnType<typeof engine.classifyMessage>>['completion'];
    availableSlots: string[];
    reply: Awaited<ReturnType<typeof engine.generateReply>>['reply'];
    repComp: Awaited<ReturnType<typeof engine.generateReply>>['completion'];
    grounding: Awaited<ReturnType<typeof engine.generateReply>>['grounding'];
  };
  let creditsAlreadyReserved = false;

  try {
    const metered = await executeMeteredAICall(
      {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        creditsCost: 1,
      },
      async () => {
        const runtime = await resolveProviderRuntimeConfig({
          organizationId: input.organizationId,
          providerId: agent?.model?.providerId,
          modelKey: agent?.model?.modelKey,
          temperature: agent?.configuration?.temperature,
          maxOutputTokens: agent?.configuration?.maxOutputTokens,
          fallbackModelKey: agent?.configuration?.fallbackModelKey ?? undefined,
        });

        const { classification, safety, completion: clsComp } = await engine.classifyMessage({
          config: runtime,
          messageText: input.bodyText,
          conversationHistory: history.slice(0, -1).map((m) => m.bodyText),
          confidenceThreshold: agent?.policies[0]?.confidenceThreshold ?? 0.75,
        });

        const availableSlots =
          classification.intent === 'MEETING_REQUEST'
            ? await computeNextOpenMeetingSlots(input.organizationId, input.workspaceId, 3)
            : [];

        const { reply, completion: repComp, grounding } = await engine.generateReply({
          config: runtime,
          systemInstructions:
            agent?.configuration?.systemInstructions ??
            'You are a helpful B2B sales specialist. Rely strictly on approved company knowledge.',
          communicationStyle: agent?.configuration?.communicationStyle ?? 'professional',
          contactName: `${contact.firstName} ${contact.lastName ?? ''}`.trim(),
          company: contact.company,
          conversationHistory: history.map((m) => ({
            role: m.direction === 'INBOUND' ? ('user' as const) : ('assistant' as const),
            content: m.bodyText,
          })),
          knowledgeCitations: citations,
          maxMessageLength: agent?.configuration?.maxMessageLength ?? 1500,
          detectedIntent: classification.intent,
          availableSlots,
        });

        return { classification, safety, clsComp, availableSlots, reply, repComp, grounding };
      }
    );
    clsResult = metered.result;
    creditsAlreadyReserved = metered.creditsAlreadyReserved;
  } catch (err) {
    const isMissingConfig =
      err instanceof AppError &&
      (err.code === 'AI_PROVIDER_NOT_CONFIGURED' ||
        (err.code === 'AI_PROVIDER_ERROR' && /API key is not configured/i.test(err.message)));
    if (!isMissingConfig) {
      throw err;
    }

    await recordActivityEvent({
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      actorId: input.actorId ?? null,
      leadId: lead.id,
      contactId: contact.id,
      conversationId: conversation.id,
      eventType: 'MESSAGE_RECEIVED',
      title: 'Inbound message stored — AI provider unavailable',
      description: err.message,
      metadata: { outcome: 'AI_UNAVAILABLE' },
    });
    realtimeBus.emit(
      input.organizationId,
      'conversation.updated',
      { conversationId: conversation.id, outcome: 'AI_UNAVAILABLE' },
      input.workspaceId
    );
    return {
      contact,
      leadId: lead.id,
      conversationId: conversation.id,
      inboundMessageId: inboundMessage.id,
      outboundMessage: null,
      draft: null,
      approvalRequest: null,
      classification: null,
      leadScore: null,
      safety: null,
      grounding: null,
      matchedEscalationKeyword: null,
      withinWorkingHours: null,
      availableSlots: [],
      aiUnavailableReason: err.message,
      outcome: 'AI_UNAVAILABLE' as const,
    };
  }

  const { classification, safety, clsComp, availableSlots, reply, repComp, grounding } = clsResult;

  if (safety.optOutDetected || contact.optedOut) {
    await prisma.$transaction([
      prisma.contact.update({ where: { id: contact.id }, data: { optedOut: true } }),
      prisma.workflowEnrollment.updateMany({
        where: { contactId: contact.id, status: 'ACTIVE' },
        data: { status: 'STOPPED_OPT_OUT', completedAt: new Date() },
      }),
    ]);
  } else {
    // Active sequence stops on any inbound human reply (excluding OOO auto-replies)
    if (classification.intent !== 'OUT_OF_OFFICE') {
      await prisma.workflowEnrollment.updateMany({
        where: { contactId: contact.id, status: 'ACTIVE' },
        data: { status: 'STOPPED_REPLY', completedAt: new Date() },
      });
    }
  }

  // 7. Lead Score & Qualification History
  const leadScore = engine.scoreLead({
    classification,
    email: contact.email,
    company: contact.company,
    jobTitle: contact.jobTitle,
    messageCount: history.length,
    optedOut: contact.optedOut || safety.optOutDetected,
  });

  await prisma.$transaction([
    prisma.lead.update({
      where: { id: lead.id },
      data: {
        score: leadScore.score,
        status:
          classification.intent === 'UNSUBSCRIBE' || classification.intent === 'NOT_INTERESTED'
            ? 'Lost'
            : leadScore.score >= 75
              ? 'Qualified'
              : lead.status,
      },
    }),
    prisma.leadScoreHistory.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        leadId: lead.id,
        score: leadScore.score,
        band: leadScore.band,
        breakdown: leadScore.breakdown as unknown as Prisma.InputJsonValue,
        reason: leadScore.reason,
        confidence: leadScore.confidence,
      },
    }),
    prisma.conversation.update({
      where: { id: conversation.id },
      data: { intent: classification.intent },
    }),
  ]);

  const draft = await prisma.aIReplyDraft.create({
    data: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      conversationId: conversation.id,
      agentId: agent?.id ?? null,
      draftText: reply,
      tone: agent?.configuration?.tone ?? 'professional',
      citations: citations as unknown as Prisma.InputJsonValue,
    },
  });

  // 10. Escalation / Working Hours / Execution Governance
  const wsEsc =
    (workspace?.companyProfile as { escalationRules?: { keywords?: string } } | null)
      ?.escalationRules?.keywords ?? '';
  const agentEsc =
    (agent?.configuration?.escalationRules as { keywords?: string[] } | null)?.keywords ?? [];
  const combinedKeywords = [
    ...agentEsc,
    ...wsEsc.split(',').map((s) => s.trim()).filter(Boolean),
  ];
  const matchedEscalationKeyword = detectEscalationKeyword(input.bodyText, combinedKeywords);
  const withinWorkingHours = isWithinWorkingHours(
    agent?.configuration?.workingHours,
    now,
    workspace?.timezone
  );

  const mode = executionMode;
  const safeForAuto =
    safety.safeToAutoSend &&
    grounding.ok &&
    !matchedEscalationKeyword &&
    withinWorkingHours &&
    !contact.optedOut &&
    classification.intent !== 'OUT_OF_OFFICE' &&
    classification.intent !== 'UNSUBSCRIBE';

  let approvalRequest: Prisma.ApprovalRequestGetPayload<object> | null = null;
  let outboundMessage: Prisma.MessageGetPayload<object> | null = null;
  let outcome:
    | 'SUGGESTED'
    | 'QUEUED_FOR_APPROVAL'
    | 'SENT_AUTONOMOUSLY'
    | 'BLOCKED_SAFETY'
    | 'ESCALATED'
    | 'HUMAN_TAKEOVER'
    | 'DELIVERY_UNKNOWN'
    | 'CONVERSATION_CLOSED' = 'SUGGESTED';
  const queueForApproval = async () => {
    const queued = await queueReplyForApproval({
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      conversationId: conversation.id,
      agentId: agent?.id ?? null,
      proposedReply: reply,
    });
    approvalRequest = queued.approvalRequest;
    return queued.blocked;
  };

  // Takeover and closure are re-checked at the moment of queueing or sending, not only at the start:
  // a person may take over or close the conversation while the reply is being generated.
  if (mode === 'APPROVAL_REQUIRED' || (mode === 'AUTONOMOUS' && !safeForAuto)) {
    const blocked = await queueForApproval();
    outcome =
      blocked ??
      (matchedEscalationKeyword
        ? 'ESCALATED'
        : safety.safeToAutoSend && grounding.ok
          ? 'QUEUED_FOR_APPROVAL'
          : 'BLOCKED_SAFETY');
  } else if (mode === 'AUTONOMOUS' && safeForAuto) {
    const allowlist = agent?.policies[0]?.allowlistedTools ?? [];
    if (allowlist.includes('send_email')) {
      const delivery = await deliverReplyGuarded({
        conversationId: conversation.id,
        sender: 'AI_AUTONOMOUS',
        bodyText: reply,
        idempotencyKey: `lifecycle_${draft.id}`,
      });
      if (delivery.outcome === 'SENT' || delivery.outcome === 'ALREADY_SENT') {
        outboundMessage = delivery.message ?? null;
        outcome = 'SENT_AUTONOMOUSLY';
      } else if (delivery.outcome === 'BLOCKED_HUMAN_TAKEOVER') {
        outcome = 'HUMAN_TAKEOVER';
      } else if (delivery.outcome === 'BLOCKED_CLOSED') {
        outcome = 'CONVERSATION_CLOSED';
      } else if (delivery.outcome === 'BLOCKED_OPTED_OUT') {
        outcome = 'BLOCKED_SAFETY';
      } else if (delivery.outcome === 'DELIVERY_UNKNOWN' || delivery.outcome === 'DELIVERY_IN_PROGRESS') {
        // The provider may have sent it: queueing an approval would let a person send it twice.
        outcome = 'DELIVERY_UNKNOWN';
      } else {
        // Delivery failed: nothing was sent, a person can approve (and retry) it.
        outcome = (await queueForApproval()) ?? 'QUEUED_FOR_APPROVAL';
      }
    } else {
      outcome = (await queueForApproval()) ?? 'QUEUED_FOR_APPROVAL';
    }
  }

  // 11. Telemetry, Costs, Activity Log & SSE Events
  if (agent) {
    await prisma.agentExecution.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        agentId: agent.id,
        conversationId: conversation.id,
        promptVersion: agent.currentVersion,
        providerType: repComp.providerType,
        modelKey: repComp.modelKey,
        inputTokens: clsComp.inputTokens + repComp.inputTokens,
        outputTokens: clsComp.outputTokens + repComp.outputTokens,
        costUsdMicros: Math.round((clsComp.estimatedCostUsd + repComp.estimatedCostUsd) * 1_000_000),
        latencyMs: clsComp.latencyMs + repComp.latencyMs,
        structuredOutput: {
          classification,
          safety,
          grounding,
          matchedEscalationKeyword,
          withinWorkingHours,
          availableSlots,
          outcome,
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  await recordAIUsage({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    agentId: agent?.id ?? null,
    userId: input.actorId ?? null,
    providerType: repComp.providerType,
    modelKey: repComp.modelKey,
    requestType: 'incoming_lifecycle',
    inputTokens: clsComp.inputTokens + repComp.inputTokens,
    outputTokens: clsComp.outputTokens + repComp.outputTokens,
    estimatedCostUsd: Number((clsComp.estimatedCostUsd + repComp.estimatedCostUsd).toFixed(6)),
    latencyMs: clsComp.latencyMs + repComp.latencyMs,
    creditsAlreadyReserved,
  });

  await recordActivityEvent({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    actorId: input.actorId ?? null,
    leadId: lead.id,
    contactId: contact.id,
    conversationId: conversation.id,
    eventType: 'MESSAGE_RECEIVED',
    title: `AI processed ${classification.intent} message (${outcome})`,
    description: input.bodyText.slice(0, 140),
  });

  realtimeBus.emit(
    input.organizationId,
    'conversation.updated',
    { conversationId: conversation.id, intent: classification.intent, outcome },
    input.workspaceId
  );

  return {
    contact,
    leadId: lead.id,
    conversationId: conversation.id,
    inboundMessageId: inboundMessage.id,
    outboundMessage,
    draft,
    approvalRequest,
    classification,
    leadScore,
    safety,
    grounding,
    matchedEscalationKeyword,
    withinWorkingHours,
    availableSlots,
    outcome,
  };
}
