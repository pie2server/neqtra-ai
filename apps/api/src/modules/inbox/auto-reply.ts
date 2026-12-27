import { prisma, type Meeting } from '@neqtra/database';
import { detectEscalationKeyword } from '@neqtra/ai-engine';
import { gmailMaySend } from '@neqtra/integrations';
import { AppError } from '@neqtra/shared';
import { getChannelAdapter, recipientOf } from '../../lib/adapters.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { resolveProviderRuntimeConfig } from '../ai/ai.runtime.js';
import {
  composeReply,
  expirePendingDrafts,
  mustAskFirst,
  pickAgent,
  queueForApproval,
} from '../ai/reply.service.js';
import { markDetailsSent, meetingDetails } from '../meetings/details.js';
import { bookProposal, describeProposal, mayBookUnattended } from '../meetings/booking.service.js';
import { notifyMembers, oncePerDay } from '../notifications/notify.js';
import type { IngestedEmail } from './ingest.js';
import { INBOX_PROVIDERS } from './sync.js';

const MAX_PER_CONVERSATION_PER_DAY = 3;
const DEFAULT_MAX_PER_WORKSPACE_PER_DAY = 50;
const KEY_PREFIX = 'auto_reply_';

const MACHINE_SENDER =
  /^(?:no-?_?reply|do-?_?not-?_?reply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|auto(?:mated|-?reply)?)(?:[+._-].*)?@/i;

/** Replying to these would be pointless or unwelcome. */
const NO_REPLY_INTENTS = new Set(['OUT_OF_OFFICE', 'UNSUBSCRIBE', 'NOT_INTERESTED']);

export type AutoReplyOutcome = 'sent' | 'failed' | 'needs_approval' | 'skipped';

export async function getAutoReplyStatus(workspaceId: string) {
  const [workspace, accounts] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { organizationId: true, autoReplyMode: true, autoReplySince: true },
    }),
    prisma.integration.findMany({
      where: { workspaceId, provider: { in: INBOX_PROVIDERS }, status: 'CONNECTED' },
      select: { displayName: true, provider: true, oauthTokens: { select: { scope: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const linkedIn = accounts.some((a) => a.provider === 'HEYREACH');
  const email = accounts.some((a) => a.provider !== 'HEYREACH');
  const agent =
    (email || !linkedIn ? await pickAgent(workspaceId, 'email', true) : null) ??
    (linkedIn ? await pickAgent(workspaceId, 'linkedin', true) : null);
  const runtime = await resolveProviderRuntimeConfig({
    organizationId: workspace.organizationId,
    providerId: agent?.model?.providerId,
    modelKey: agent?.model?.modelKey,
  }).catch(() => null);

  return {
    mode: workspace.autoReplyMode,
    since: workspace.autoReplySince,
    mailbox: accounts.map((a) => a.displayName).join(', ') || null,
    /** False when every connected account is a Gmail that only allowed reading. */
    mailboxMaySend: accounts.some((a) => a.provider !== 'GMAIL' || gmailMaySend(a.oauthTokens[0]?.scope)),
    agent: agent?.name ?? null,
    /** The agent's own setting: only "Send automatically" lets replies go out unreviewed. */
    agentMaySend: agent?.executionMode === 'AUTONOMOUS',
    aiReady: Boolean(
      runtime &&
        (runtime.apiKey || ['OLLAMA', 'OPENAI_COMPATIBLE'].includes(runtime.providerType))
    ),
  };
}

/** Cheap checks, done before any AI cost. Re-run right before sending. */
async function isEligible(email: IngestedEmail): Promise<boolean> {
  if (email.isBulk || email.isAutomated || MACHINE_SENDER.test(email.fromEmail)) return false;

  const conversation = await prisma.conversation.findUnique({
    where: { id: email.conversationId },
    include: {
      workspace: { select: { autoReplyMode: true, autoReplySince: true } },
      contact: { select: { optedOut: true } },
      messages: {
        where: { deliveryStatus: { not: 'DRAFT' } },
        orderBy: { sentAt: 'desc' },
        take: 1,
        select: { id: true },
      },
      approvals: { where: { status: 'PENDING' }, take: 1, select: { id: true } },
    },
  });
  if (!conversation) return false;
  const { autoReplyMode, autoReplySince } = conversation.workspace;
  if (autoReplyMode === 'OFF' || !autoReplySince || email.receivedAt < autoReplySince) return false;
  if (
    conversation.folder !== 'INBOX' ||
    conversation.status === 'ARCHIVED' ||
    conversation.contact.optedOut ||
    conversation.approvals.length > 0 ||
    // Someone already answered, or a newer email arrived and will be handled instead
    conversation.messages[0]?.id !== email.messageId
  ) {
    return false;
  }

  const own = await prisma.integrationAccount.findFirst({
    where: {
      workspaceId: conversation.workspaceId,
      accountEmail: { equals: email.fromEmail, mode: 'insensitive' },
    },
    select: { id: true },
  });
  return !own;
}

function autoRepliesToday(conversation: { id: string } | { workspaceId: string }) {
  return prisma.message.count({
    where: {
      idempotencyKey: { startsWith: KEY_PREFIX },
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      conversation,
    },
  });
}

export async function autoReplyTo(email: IngestedEmail): Promise<AutoReplyOutcome> {
  if (!(await isEligible(email))) return 'skipped';

  const { organizationId, workspaceId, conversationId } = email;
  // Stops two auto-responders answering each other forever, before spending on AI
  if ((await autoRepliesToday({ id: conversationId })) >= MAX_PER_CONVERSATION_PER_DAY) {
    return 'skipped';
  }

  const { conversation, agent, classification, safety, generated } = await composeReply({
    organizationId,
    conversationId,
    userId: null,
    activeAgentOnly: true,
    skipReply: (r) => r.safety.optOutDetected || NO_REPLY_INTENTS.has(r.classification.intent),
  });
  const recipient = recipientOf(conversation);
  if (!generated?.reply || !recipient) return 'skipped';
  const { recordExecution, proposal } = generated;
  let { reply } = generated;
  let meeting: Meeting | null = null;

  // Writing the reply takes seconds: the switch, the thread or the folder may have changed
  if (!(await isEligible(email))) return 'skipped';
  const { autoReplyMode, companyProfile } = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { autoReplyMode: true, companyProfile: true },
  });
  const withinLimits =
    (await autoRepliesToday({ workspaceId })) <
    (agent?.policies[0]?.maxAutonomousPerDay ?? DEFAULT_MAX_PER_WORKSPACE_PER_DAY);

  // Words chosen in Settings that always need a person, whatever the agent is allowed to do
  const holdWords = (companyProfile as { escalationRules?: { keywords?: string } } | null)
    ?.escalationRules?.keywords;
  const received = holdWords
    ? await prisma.message.findMany({
        where: { conversationId, direction: 'INBOUND' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { bodyText: true },
      })
    : [];
  const held = detectEscalationKeyword(
    [conversation.subject, received[0]?.bodyText].join('\n'),
    holdWords?.split(',')
  );

  let maySend =
    autoReplyMode === 'SEND' &&
    agent?.executionMode === 'AUTONOMOUS' &&
    safety.safeToAutoSend &&
    !held &&
    !mustAskFirst(agent, classification.intent) &&
    withinLimits &&
    (!proposal || (await mayBookUnattended(workspaceId)));
  if (maySend && proposal) {
    try {
      meeting = await bookProposal({
        proposal,
        conversation,
        idempotencyKey: `${KEY_PREFIX}meeting_${email.messageId}`,
        actorId: null,
      });
    } catch (err) {
      // The reply says it's booked, so it mustn't go out
      logger.warn({ err, conversationId }, 'Agent could not book; a person has to look at it');
      maySend = false;
    }
  }
  if (!maySend || !agent) {
    const approval = await queueForApproval({
      organizationId,
      workspaceId,
      conversationId,
      agentId: agent?.id ?? null,
      proposedReply: reply,
      proposal,
    });
    await recordExecution('QUEUED_FOR_APPROVAL');
    const name = `${conversation.contact.firstName} ${conversation.contact.lastName ?? ''}`.trim();
    await notifyMembers({
      organizationId,
      workspaceId,
      userIds: conversation.assignedToId ? [conversation.assignedToId] : undefined,
      permission: 'inbox:approve',
      approvalId: approval.id,
      type: 'APPROVAL',
      title: `Approve reply to ${name}?`,
      body: proposal ? `Books ${describeProposal(proposal)}.\n${reply}` : reply,
      linkUrl: '/app/agents?tab=approvals',
      tag: conversationId,
      dedupeKey: `approval_${conversationId}`,
    });
    realtimeBus.emit(organizationId, 'conversation.updated', { conversationId }, workspaceId);
    return 'needs_approval';
  }

  // What the customer needs to join, exactly as it was booked
  const details = meeting && (await meetingDetails(meeting));
  if (details) reply = `${reply}\n\n${details}`;

  // The unique key claims this email, so it can never be answered twice
  const message = await prisma.message.create({
    data: {
      organizationId,
      conversationId,
      senderType: 'AI_AGENT',
      direction: 'OUTBOUND',
      recipientAddress: recipient,
      bodyText: reply,
      deliveryStatus: 'QUEUED',
      idempotencyKey: KEY_PREFIX + email.messageId,
    },
  });
  const dispatch = await getChannelAdapter(conversation.channel).sendMessage({
    organizationId,
    workspaceId,
    channel: conversation.channel,
    recipientAddress: recipient,
    subject: conversation.subject ?? undefined,
    bodyText: reply,
    threadId: conversation.externalThreadId ?? undefined,
    conversationId,
    automated: true,
    idempotencyKey: message.idempotencyKey!,
  });
  await prisma.message.update({
    where: { id: message.id },
    data: {
      deliveryStatus: dispatch.delivered ? 'SENT' : 'FAILED',
      providerName: dispatch.providerName,
      externalMessageId: dispatch.externalMessageId ?? null,
      ...(dispatch.errorMessage ? { metadata: { error: dispatch.errorMessage } } : {}),
    },
  });
  if (dispatch.delivered) {
    if (meeting && details) await markDetailsSent(meeting.id);
    await expirePendingDrafts(conversationId);
    await prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: 'WAITING_FOR_CUSTOMER',
        lastMessageAt: new Date(),
        lastMessageDirection: 'OUTBOUND',
      },
    });
  }
  await recordExecution(dispatch.delivered ? 'SENT_AUTONOMOUSLY' : 'SEND_FAILED');
  if (!dispatch.delivered) {
    await notifyMembers({
      organizationId,
      workspaceId,
      userIds: conversation.assignedToId ? [conversation.assignedToId] : undefined,
      permission: 'inbox:reply',
      type: 'PROBLEM',
      title: `Reply to ${conversation.contact.firstName} was not sent`,
      body: dispatch.errorMessage ?? 'The message was not accepted.',
      linkUrl: `/app/inbox?conversation=${conversationId}`,
      tag: conversationId,
    });
  }
  if (dispatch.delivered) {
    await recordActivityEvent({
      organizationId,
      workspaceId,
      contactId: conversation.contactId,
      conversationId,
      eventType: 'MESSAGE_SENT',
      title: `${agent.name} replied automatically`,
      description: reply.slice(0, 140),
    });
  }
  realtimeBus.emit(
    organizationId,
    'message.created',
    { conversationId, messageId: message.id, direction: 'OUTBOUND' },
    workspaceId
  );
  return dispatch.delivered ? 'sent' : 'failed';
}

/** One failure (an AI outage, say) must not stop the remaining emails. */
export async function autoReplyToAll(emails: IngestedEmail[]): Promise<void> {
  for (const email of emails) {
    try {
      await autoReplyTo(email);
    } catch (err) {
      logger.error({ err, conversationId: email.conversationId }, 'Auto-reply failed');
      const { organizationId, workspaceId, conversationId } = email;
      await notifyMembers({
        organizationId,
        workspaceId,
        permission: 'agents:write',
        type: 'PROBLEM',
        title: 'Auto-reply could not answer a message',
        body:
          err instanceof AppError
            ? err.message
            : 'Something went wrong while writing the reply. Please answer this one yourself.',
        linkUrl: `/app/inbox?conversation=${conversationId}`,
        dedupeKey: oncePerDay(`auto-reply_${workspaceId}`),
      });
    }
  }
}
