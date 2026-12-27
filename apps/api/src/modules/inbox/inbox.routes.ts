import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, ConversationStatus, type Prisma } from '@neqtra/database';
import { enumFilter } from '../../lib/enum-filter.js';
import { gmailMaySend } from '@neqtra/integrations';
import { AppError, ConflictError, NotFoundError, ValidationError } from '@neqtra/shared';
import { INBOX_FOLDERS, parseInboxQuery, type InboxFolder } from '@neqtra/types';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import {
  channelAdapters,
  getChannelAdapter,
  stage2DisabledAIStatus,
} from '../../lib/adapters.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { sendHumanMessage } from '../messaging/human-send.js';
import { messageArrived } from '../workflows/events.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';
import { composeReply, expirePendingDrafts, queueForApproval } from '../ai/reply.service.js';
import { actionForMove, allowsChanges, pushToGmail } from './gmail-push.js';
import { getAutoReplyStatus } from './auto-reply.js';
import { getWorkspaceDeliverability } from './deliverability.js';
import { escalateSlaConversation, getWorkspaceSlaAlerts } from './sla.service.js';
import {
  decideFolder,
  folderWhere,
  listLabels,
  refileThread,
  replyWhere,
  ruleDomain,
  ruleReason,
  termWhere,
} from './folders.js';

export const inboxRouter = Router();

inboxRouter.use(requireAuth, requireTenantContext);

const CONVERSATION_STATUSES = [
  'OPEN',
  'PENDING',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_TEAM',
  'RESOLVED',
  'SNOOZED',
  'AWAITING_APPROVAL',
  'FOLLOW_UP_REQUIRED',
  'ARCHIVED',
  'CLOSED',
] as const;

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

/**
 * GET /api/v1/conversations/channels-status
 * Reports REAL connection status for each messaging adapter in this workspace.
 */
inboxRouter.get(
  '/channels-status',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const entries = await Promise.all(
        Object.entries(channelAdapters).map(async ([key, adapter]) => {
          const status = await adapter.checkConnection(workspaceId);
          return [key, status] as const;
        })
      );
      res.json({ success: true, data: Object.fromEntries(entries) });
    } catch (err) {
      next(err);
    }
  }
);

const MAIL_FOLDERS = ['INBOX', 'PROMOTIONS', 'MARKETING', 'SPAM', 'TRASH'] as const;

/**
 * GET /api/v1/conversations/folders
 * Badge counts per folder (unread for mail folders, total for action queues) and labels in use.
 */
inboxRouter.get(
  '/folders',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const scope = { organizationId: req.tenant!.organizationId, workspaceId };
      const unreadFolders: InboxFolder[] = ['inbox', 'promotions', 'marketing', 'spam'];
      const queueFolders: InboxFolder[] = [
        'pending_approvals',
        'escalated',
        'failed_sends',
        'drafts',
      ];
      const [counts, labels] = await Promise.all([
        Promise.all(
          [...unreadFolders, ...queueFolders].map(async (folder) => {
            const count = await prisma.conversation.count({
              where: {
                AND: [
                  scope,
                  folderWhere(folder),
                  ...(unreadFolders.includes(folder) ? [{ unreadCount: { gt: 0 } }] : []),
                ],
              },
            });
            return [folder, count] as const;
          })
        ),
        listLabels(workspaceId),
      ]);
      res.json({ success: true, data: { counts: Object.fromEntries(counts), labels } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/auto-reply
 * Current mode plus what is still missing before replies can be written or sent.
 */
inboxRouter.get(
  '/auto-reply',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      res.json({ success: true, data: await getAutoReplyStatus(workspaceId) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/v1/conversations/auto-reply
 * OFF, DRAFT (replies wait for approval) or SEND (replies go out on their own).
 */
inboxRouter.put(
  '/auto-reply',
  requirePermission('agents:activate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { mode } = z.object({ mode: z.enum(['OFF', 'DRAFT', 'SEND']) }).parse(req.body);
      const workspaceId = await resolveWorkspaceId(req);
      if (mode !== 'OFF') {
        const status = await getAutoReplyStatus(workspaceId);
        const missing = [
          ...(status.mailbox ? [] : ['a connected mailbox (Gmail, Outlook) or HeyReach account']),
          ...(mode === 'SEND' && status.mailbox && !status.mailboxMaySend
            ? [`permission to send from ${status.mailbox}`]
            : []),
          ...(status.aiReady ? [] : ['an AI provider key']),
          ...(mode === 'SEND' && !status.agent ? ['an active AI agent'] : []),
          ...(mode === 'SEND' && status.agent && !status.agentMaySend
            ? [`${status.agent} set to "Send automatically"`]
            : []),
        ];
        if (missing.length) {
          throw new AppError(
            422,
            'AUTO_REPLY_NOT_READY',
            `Auto-reply needs ${missing.join(' and ')} first.`
          );
        }
      }
      await prisma.workspace.update({
        where: { id: workspaceId },
        data: { autoReplyMode: mode, autoReplySince: mode === 'OFF' ? null : new Date() },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          action: 'AUTO_REPLY_MODE_CHANGED',
          resource: 'Workspace',
          resourceId: workspaceId,
          details: { mode },
        },
      });
      res.json({ success: true, data: await getAutoReplyStatus(workspaceId) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Permanently deletes conversations. Remembers their provider ids first, otherwise the next
 * sync would import the same emails again.
 */
async function deleteForever(
  req: AuthenticatedRequest,
  workspaceId: string,
  conversationIds: string[]
): Promise<number> {
  if (!conversationIds.length) return 0;
  const organizationId = req.tenant!.organizationId;
  return prisma.$transaction(async (tx) => {
    const [messages, mailboxes] = await Promise.all([
      tx.message.findMany({
        where: { conversationId: { in: conversationIds }, externalMessageId: { not: null } },
        select: { id: true, externalMessageId: true, providerName: true },
      }),
      tx.integration.findMany({
        where: { workspaceId, provider: { in: ['GMAIL', 'OUTLOOK'] } },
        select: { id: true, provider: true },
      }),
    ]);
    await tx.externalRecordMapping.createMany({
      data: mailboxes.flatMap((mailbox) =>
        messages
          .filter((m) => m.providerName === mailbox.provider)
          .map((m) => ({
            organizationId,
            workspaceId,
            integrationId: mailbox.id,
            provider: mailbox.provider,
            entityType: 'message',
            internalId: m.id,
            externalId: m.externalMessageId!,
            lastOrigin: 'internal',
          }))
      ),
      skipDuplicates: true,
    });
    const { count } = await tx.conversation.deleteMany({
      where: {
        id: { in: conversationIds },
        organizationId,
        workspaceId,
        folder: { in: ['TRASH', 'SPAM'] },
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId: req.auth!.userId,
        action: 'CONVERSATIONS_DELETED',
        resource: 'Conversation',
        details: { count, conversationIds: conversationIds.slice(0, 100) },
      },
    });
    return count;
  });
}

/**
 * POST /api/v1/conversations/bulk
 * Move to Trash, or restore to Inbox.
 */
inboxRouter.post(
  '/bulk',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { ids, action } = z
        .object({
          ids: z.array(z.string().uuid()).min(1).max(200),
          action: z.enum(['trash', 'restore']),
        })
        .parse(req.body);
      const workspaceId = await resolveWorkspaceId(req);
      const targets = await prisma.conversation.findMany({
        where: {
          id: { in: ids },
          organizationId: req.tenant!.organizationId,
          workspaceId,
          folder: action === 'trash' ? { not: 'TRASH' } : { in: ['TRASH', 'SPAM'] },
        },
        select: { id: true },
      });
      const targetIds = targets.map((t) => t.id);
      const { count } = await prisma.conversation.updateMany({
        where: { id: { in: targetIds } },
        data:
          action === 'trash'
            ? { folder: 'TRASH', folderLocked: true, folderReason: 'Deleted by your team' }
            : { folder: 'INBOX', folderLocked: true, folderReason: 'Restored by your team' },
      });
      await pushToGmail(targetIds, action === 'trash' ? 'trash' : 'inbox');
      realtimeBus.emit(
        req.tenant!.organizationId,
        'conversation.updated',
        { count, action },
        workspaceId
      );
      res.json({ success: true, data: { count } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/delete-forever
 * Only touches conversations already in Trash or Spam. `all` empties one of those folders.
 */
inboxRouter.post(
  '/delete-forever',
  requirePermission('inbox:approve'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .union([
          z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict(),
          z.object({ all: z.enum(['TRASH', 'SPAM']) }).strict(),
        ])
        .parse(req.body);
      const workspaceId = await resolveWorkspaceId(req);
      const targets = await prisma.conversation.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          ...('all' in input
            ? { folder: input.all }
            : { id: { in: input.ids }, folder: { in: ['TRASH', 'SPAM'] } }),
        },
        select: { id: true },
      });
      const targetIds = targets.map((t) => t.id);
      // Needs the conversations, so it comes first. Gmail keeps them in its own Trash.
      await pushToGmail(targetIds, 'trash');
      const count = await deleteForever(req, workspaceId, targetIds);
      realtimeBus.emit(
        req.tenant!.organizationId,
        'conversation.updated',
        { count, action: 'deleted' },
        workspaceId
      );
      res.json({ success: true, data: { count } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/mailboxes
 * Connected mailboxes and when each was last checked.
 */
inboxRouter.get(
  '/mailboxes',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const mailboxes = await prisma.integration.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId: await resolveWorkspaceId(req),
          provider: { in: ['GMAIL', 'OUTLOOK'] },
          status: { in: ['CONNECTED', 'REQUIRES_REAUTH'] },
        },
        select: {
          displayName: true,
          provider: true,
          status: true,
          lastSyncedAt: true,
          oauthTokens: { select: { scope: true }, orderBy: { createdAt: 'desc' } },
        },
      });
      res.json({
        success: true,
        // Compared on the server, because the browser's clock may be off
        data: mailboxes.map((m) => ({
          name: m.displayName,
          provider: m.provider,
          /** Changes made here are repeated in the mailbox. */
          twoWay: m.provider === 'GMAIL' && allowsChanges(m.oauthTokens),
          maySend: m.provider !== 'GMAIL' || gmailMaySend(m.oauthTokens[0]?.scope),
          state:
            m.status === 'REQUIRES_REAUTH'
              ? 'signed_out'
              : m.lastSyncedAt && Date.now() - m.lastSyncedAt.getTime() < 90_000
                ? 'live'
                : 'delayed',
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/mailboxes/deliverability
 * Live DNS SPF/DKIM/DMARC/MX check + 30-day outbound delivery health for connected mailboxes.
 */
inboxRouter.get(
  '/mailboxes/deliverability',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const report = await getWorkspaceDeliverability(req.tenant!.organizationId, workspaceId);
      res.json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/stalled
 * Detects ghosted leads: open inbox threads whose last message was OUTBOUND >= N days ago
 * with no reply and no pending approval draft.
 */
inboxRouter.get(
  '/stalled',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const rawDays = Number(req.query.days ?? 3);
      const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(60, Math.round(rawDays))) : 3;
      const cutoff = new Date(Date.now() - days * 86_400_000);

      const pendingApprovals = await prisma.approvalRequest.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          status: 'PENDING',
        },
        select: { conversationId: true },
      });
      const pendingConvIds = pendingApprovals.map((a) => a.conversationId);

      const candidates = await prisma.conversation.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          folder: 'INBOX',
          status: { in: ['OPEN', 'WAITING_FOR_CUSTOMER', 'FOLLOW_UP_REQUIRED'] },
          lastMessageAt: { lte: cutoff },
          contact: { optedOut: false, deletedAt: null },
          ...(pendingConvIds.length ? { id: { notIn: pendingConvIds } } : {}),
        },
        include: {
          contact: {
            select: { id: true, firstName: true, lastName: true, email: true, company: true },
          },
          messages: {
            where: { deliveryStatus: { notIn: ['DRAFT', 'QUEUED', 'FAILED', 'BOUNCED'] } },
            orderBy: { sentAt: 'desc' },
            take: 1,
            select: { direction: true, sentAt: true, bodyText: true },
          },
        },
        orderBy: { lastMessageAt: 'asc' },
        take: 60,
      });

      const nowMs = Date.now();
      const stalled = candidates
        .filter((c) => c.messages[0]?.direction === 'OUTBOUND')
        .slice(0, 25)
        .map((c) => {
          const lastAt = c.messages[0]?.sentAt ?? c.lastMessageAt ?? c.createdAt;
          const daysSinceOutbound = Math.max(1, Math.floor((nowMs - lastAt.getTime()) / 86_400_000));
          return {
            id: c.id,
            subject: c.subject,
            channel: c.channel,
            status: c.status,
            lastMessageAt: lastAt.toISOString(),
            daysSinceOutbound,
            lastOutboundSnippet: (c.messages[0]?.bodyText ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
            contact: c.contact,
          };
        });

      res.json({ success: true, data: { daysThreshold: days, count: stalled.length, items: stalled } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/sla-alerts?minutes=15
 * Speed-to-Lead SLA tracker for unworked inbound leads waiting beyond the response target.
 */
inboxRouter.get(
  '/sla-alerts',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const rawMinutes = Number(req.query.minutes ?? 15);
      const minutes = Number.isFinite(rawMinutes) ? rawMinutes : 15;
      const report = await getWorkspaceSlaAlerts(req.tenant!.organizationId, workspaceId, minutes);
      res.json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/sla-escalate
 * Escalates an SLA-breached inbound conversation to URGENT and alerts workspace members.
 */
inboxRouter.post(
  '/:id/sla-escalate',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const updated = await escalateSlaConversation({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        conversationId: String(req.params.id),
        actorUserId: req.auth!.userId,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/smart-bump
 * Generates a contextual, non-pushy AI follow-up ("Smart Bump") for a stalled lead
 * and queues it in the Approval Center so the rep stays in control.
 */
inboxRouter.post(
  '/:id/smart-bump',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const conversationId = String(req.params.id);
      const { conversation, agent, generated } = await composeReply({
        organizationId: req.tenant!.organizationId,
        conversationId,
        userId: req.auth!.userId,
        extraInstructions:
          'This prospect has not replied to our previous message. Write a short, polite, non-pushy follow-up ("smart bump") under 80 words that adds a helpful angle or offers an easy yes/no next step. Avoid clichés like "just checking in" or "bumping this to the top".',
      });
      if (!generated) {
        throw new AppError(400, 'SMART_BUMP_SKIPPED', 'Could not generate Smart Bump draft for this conversation.');
      }

      const approval = await queueForApproval({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        conversationId: conversation.id,
        agentId: agent?.id ?? null,
        proposedReply: generated.reply,
        proposal: generated.proposal,
      });
      await generated.recordExecution('SMART_BUMP_QUEUED');

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        conversationId: conversation.id,
        contactId: conversation.contactId,
        eventType: 'FOLLOW_UP_CREATED',
        title: `Queued AI Smart Bump for ${conversation.contact.firstName} ${conversation.contact.lastName ?? ''}`.trim(),
      });

      realtimeBus.emit(
        req.tenant!.organizationId,
        'conversation.updated',
        { conversationId: conversation.id, action: 'smart_bump' },
        workspaceId
      );

      res.status(201).json({
        success: true,
        data: {
          conversationId: conversation.id,
          approvalId: approval.id,
          draft: generated.reply,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/folder-rules
 */
inboxRouter.get(
  '/folder-rules',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const rules = await prisma.inboxFolderRule.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: rules });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/conversations/folder-rules/:ruleId
 * Stops future filing; conversations already moved stay where they are.
 */
inboxRouter.delete(
  '/folder-rules/:ruleId',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const { count } = await prisma.inboxFolderRule.deleteMany({
        where: {
          id: z.string().uuid().parse(req.params.ruleId),
          organizationId: req.tenant!.organizationId,
          workspaceId,
        },
      });
      if (!count) throw new NotFoundError('Folder rule');
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations
 * Unified Inbox listing. `folder`, `label`, `reply` and `within` narrow the list; `search` accepts
 * the inbox search language (see @neqtra/types). `view` is the older equivalent of `folder`.
 */
inboxRouter.get(
  '/',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const view = typeof req.query.view === 'string' ? req.query.view : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const channel = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
      const status = enumFilter('status', ConversationStatus, req.query.status);
      const assignedToId =
        typeof req.query.assignedToId === 'string' ? req.query.assignedToId.trim() : '';
      const { folder, label, reply, within } = z
        .object({
          folder: z.enum(INBOX_FOLDERS).optional(),
          label: z.string().trim().min(1).max(100).optional(),
          reply: z.enum(['needed', 'waiting']).optional(),
          within: z.coerce.number().int().min(1).max(3650).optional(),
        })
        .parse({
          folder: req.query.folder,
          label: req.query.label,
          reply: req.query.reply,
          within: req.query.within,
        });
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30) || 30));

      const where: Prisma.ConversationWhereInput = {
        organizationId: req.tenant!.organizationId,
        workspaceId,
        ...(channel ? { channel } : {}),
        ...(status ? { status } : {}),
        ...(assignedToId
          ? { assignedToId: assignedToId === 'unassigned' ? null : assignedToId }
          : {}),
      };

      const terms = parseInboxQuery(search);
      const knownLabels = terms.some((t) => t.kind === 'label')
        ? (await listLabels(workspaceId)).map((l) => l.name)
        : [];
      const and: Prisma.ConversationWhereInput[] = terms.map((t) =>
        termWhere(t, { userId: req.auth!.userId, knownLabels })
      );
      if (label) and.push({ tags: { has: label } });
      if (reply) and.push(replyWhere(reply));
      if (within) {
        and.push({ lastMessageAt: { gte: new Date(Date.now() - within * 24 * 60 * 60 * 1000) } });
      }
      where.AND = and;

      // Left-panel semantic views
      if (folder) {
        // `in:spam` typed in the search box wins over the folder that happens to be open
        if (!terms.some((t) => t.kind === 'folder' && !t.negate)) and.push(folderWhere(folder));
      } else if (view === 'unread') {
        where.unreadCount = { gt: 0 };
        where.status = { not: 'ARCHIVED' };
      } else if (view === 'assigned_to_me') {
        where.assignedToId = req.auth!.userId;
        where.status = { not: 'ARCHIVED' };
      } else if (view === 'unassigned') {
        where.assignedToId = null;
        where.status = { not: 'ARCHIVED' };
      } else if (view === 'interested') {
        where.intent = { in: ['INTERESTED', 'MEETING_REQUEST', 'REQUESTING_PRICING'] };
      } else if (view === 'not_interested') {
        where.intent = { in: ['NOT_INTERESTED', 'UNSUBSCRIBE'] };
      } else if (view === 'follow_up') {
        where.status = 'FOLLOW_UP_REQUIRED';
      } else if (view === 'archived') {
        where.status = 'ARCHIVED';
      } else if (!status) {
        where.status = { not: 'ARCHIVED' };
      }

      const [conversations, total] = await Promise.all([
        prisma.conversation.findMany({
          where,
          include: {
            contact: {
              include: {
                leads: {
                  where: { deletedAt: null },
                  take: 1,
                  select: { id: true, status: true, score: true },
                },
              },
            },
            assignedTo: { select: { id: true, fullName: true, email: true } },
            messages: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { id: true, bodyText: true, direction: true, sentAt: true, deliveryStatus: true },
            },
            tagLinks: { include: { tag: true } },
          },
          orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.conversation.count({ where }),
      ]);

      res.json({
        success: true,
        data: conversations.map((c) => ({
          ...c,
          latestMessage: c.messages[0] ?? null,
          lead: c.contact.leads[0] ?? null,
        })),
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations
 * Create a new conversation (with optional initial inbound/recorded message).
 */
inboxRouter.post(
  '/',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          contactId: z.string().uuid(),
          channel: z.enum(['email', 'linkedin', 'whatsapp', 'webhook']).default('email'),
          subject: z.string().trim().max(255).optional(),
          externalThreadId: z.string().trim().max(255).optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
          initialMessage: z
            .object({
              bodyText: z.string().trim().min(1),
              direction: z.enum(['INBOUND', 'OUTBOUND']).default('INBOUND'),
              externalMessageId: z.string().trim().optional(),
            })
            .optional(),
        })
        .parse(req.body);

      const contact = await prisma.contact.findFirst({
        where: {
          id: input.contactId,
          organizationId: req.tenant!.organizationId,
          workspaceId,
          deletedAt: null,
        },
      });
      if (!contact) throw new NotFoundError('Contact');

      const now = new Date();
      const subject = input.subject ?? `Conversation with ${contact.firstName}`;
      const filed =
        input.channel === 'email' && contact.email && input.initialMessage?.direction === 'INBOUND'
          ? await decideFolder(workspaceId, contact.id, {
              fromEmail: contact.email,
              subject,
              bodyText: input.initialMessage.bodyText,
            })
          : null;
      const conversation = await prisma.conversation.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          contactId: contact.id,
          channel: input.channel,
          subject,
          externalThreadId: input.externalThreadId ?? null,
          priority: input.priority,
          status: 'OPEN',
          unreadCount: input.initialMessage?.direction === 'INBOUND' ? 1 : 0,
          lastMessageAt: input.initialMessage ? now : null,
          // An outbound initial message is only stored as a draft, so nobody has spoken yet
          lastMessageDirection: input.initialMessage?.direction === 'INBOUND' ? 'INBOUND' : null,
          ...(filed ? { folder: filed.folder, folderReason: filed.reason } : {}),
          ...(input.initialMessage
            ? {
                messages: {
                  create: {
                    organizationId: req.tenant!.organizationId,
                    senderType:
                      input.initialMessage.direction === 'INBOUND' ? 'CONTACT' : 'HUMAN_AGENT',
                    senderUserId:
                      input.initialMessage.direction === 'OUTBOUND' ? req.auth!.userId : null,
                    direction: input.initialMessage.direction,
                    recipientAddress: contact.email,
                    bodyText: input.initialMessage.bodyText,
                    deliveryStatus:
                      input.initialMessage.direction === 'INBOUND' ? 'DELIVERED' : 'DRAFT',
                    externalMessageId: input.initialMessage.externalMessageId ?? null,
                    receivedAt: input.initialMessage.direction === 'INBOUND' ? now : null,
                    sentAt: now,
                  },
                },
              }
            : {}),
        },
        include: {
          contact: true,
          messages: true,
        },
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        contactId: contact.id,
        conversationId: conversation.id,
        eventType: 'CONVERSATION_CREATED',
        title: `Conversation started via ${input.channel}`,
        description: conversation.subject ?? undefined,
      });

      realtimeBus.emit(
        req.tenant!.organizationId,
        'conversation.created',
        { conversationId: conversation.id, channel: conversation.channel },
        workspaceId
      );

      res.status(201).json({ success: true, data: conversation });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/conversations/:id
 * Full conversation history, contact + lead profile, notes, tags, assignments, and activity timeline.
 */
inboxRouter.get(
  '/:id',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const conversation = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          contact: {
            include: {
              leads: {
                where: { deletedAt: null },
                include: {
                  stage: true,
                  owner: { select: { id: true, fullName: true, email: true } },
                },
              },
            },
          },
          assignedTo: { select: { id: true, fullName: true, email: true } },
          messages: {
            orderBy: { createdAt: 'asc' },
            include: {
              senderUser: { select: { id: true, fullName: true, email: true } },
              attachments: true,
            },
          },
          internalNotes: {
            orderBy: { createdAt: 'desc' },
            include: { author: { select: { id: true, fullName: true, email: true } } },
          },
          tagLinks: { include: { tag: true } },
          assignments: {
            orderBy: { createdAt: 'desc' },
            take: 15,
            include: {
              assignedTo: { select: { id: true, fullName: true, email: true } },
              assignedBy: { select: { id: true, fullName: true, email: true } },
            },
          },
          activityEvents: {
            orderBy: { createdAt: 'desc' },
            take: 30,
            include: { actor: { select: { id: true, fullName: true, email: true } } },
          },
        },
      });

      if (!conversation) throw new NotFoundError('Conversation');

      const adapter = getChannelAdapter(conversation.channel);
      const channelConnection = await adapter.checkConnection(conversation.workspaceId);

      res.json({
        success: true,
        data: {
          ...conversation,
          channelConnection,
          aiPreview: stage2DisabledAIStatus,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/messages
 * Send an outbound message through the channel adapter (NEVER fakes delivery if disconnected),
 * OR record an inbound message with threading & idempotency duplicate prevention.
 */
inboxRouter.post(
  '/:id/messages',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          bodyText: z.string().trim().min(1).max(10000),
          bodyHtml: z.string().max(20000).optional(),
          direction: z.enum(['INBOUND', 'OUTBOUND']).default('OUTBOUND'),
          externalMessageId: z.string().trim().max(255).optional(),
          idempotencyKey: z.string().trim().max(128).optional(),
          attachments: z
            .array(
              z.object({
                fileName: z.string().min(1),
                mimeType: z.string().min(1),
                sizeBytes: z.number().int().min(0),
                storageKey: z.string().min(1),
              })
            )
            .optional(),
        })
        .parse(req.body);

      const conversation = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: { contact: true },
      });
      if (!conversation) throw new NotFoundError('Conversation');

      if (input.direction === 'OUTBOUND') {
        // Ownership, closure and consent are re-checked under row locks right before delivery.
        const sent = await sendHumanMessage({
          conversationId: conversation.id,
          organizationId: req.tenant!.organizationId,
          workspaceId: req.tenant!.workspaceId,
          source: 'MANUAL',
          senderUserId: req.auth!.userId,
          bodyText: input.bodyText,
          bodyHtml: input.bodyHtml,
          attachments: input.attachments,
          idempotencyKey: input.idempotencyKey,
        });
        // Answered by hand, so a waiting AI draft must not be sent as a second reply
        if (sent.outcome !== 'IN_PROGRESS') await expirePendingDrafts(conversation.id);
        res
          .status(sent.outcome === 'SENT' ? 201 : sent.outcome === 'ALREADY_SENT' ? 200 : 202)
          .json({ success: true, data: sent.message, delivery: { outcome: sent.outcome, id: sent.deliveryId ?? null } });
        return;
      }

      // Idempotency & external duplicate protection (tenant & conversation scoped)
      if (input.idempotencyKey) {
        const existingByIdem = await prisma.message.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingByIdem) {
          if (
            existingByIdem.organizationId !== req.tenant!.organizationId ||
            existingByIdem.conversationId !== conversation.id
          ) {
            throw new ConflictError('Idempotency key already exists in another conversation or tenant');
          }
          res.status(200).json({ success: true, data: existingByIdem });
          return;
        }
      }
      if (input.externalMessageId) {
        const existingByExt = await prisma.message.findFirst({
          where: {
            conversationId: conversation.id,
            externalMessageId: input.externalMessageId,
          },
        });
        if (existingByExt) {
          throw new ConflictError('Duplicate external message ID for this conversation');
        }
      }

      // Inbound: record a message the contact sent (outbound returned above).
      const now = new Date();
      const message = await prisma.message.create({
        data: {
          organizationId: conversation.organizationId,
          conversationId: conversation.id,
          senderType: 'CONTACT',
          senderUserId: null,
          direction: 'INBOUND',
          recipientAddress: conversation.contact.email,
          providerName: conversation.channel,
          bodyText: input.bodyText,
          bodyHtml: input.bodyHtml ?? null,
          deliveryStatus: 'DELIVERED',
          externalMessageId: input.externalMessageId ?? null,
          idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
          sentAt: now,
          receivedAt: now,
          ...(input.attachments?.length ? { attachments: { create: input.attachments } } : {}),
        },
        include: {
          senderUser: { select: { id: true, fullName: true, email: true } },
          attachments: true,
        },
      });

      const refile =
        conversation.channel === 'email' && conversation.contact.email
          ? await refileThread(conversation, {
              fromEmail: conversation.contact.email,
              subject: conversation.subject ?? '',
              bodyText: input.bodyText,
            })
          : {};
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          ...refile,
          lastMessageAt: now,
          lastMessageDirection: 'INBOUND',
          status: 'WAITING_FOR_TEAM',
          unreadCount: { increment: 1 },
        },
      });

      await recordActivityEvent({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        actorId: null,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        eventType: 'MESSAGE_RECEIVED',
        title: `Message received from ${conversation.contact.firstName}`,
        description: input.bodyText.slice(0, 140),
      });

      realtimeBus.emit(
        conversation.organizationId,
        'message.created',
        { conversationId: conversation.id, messageId: message.id, direction: message.direction },
        conversation.workspaceId
      );
      void messageArrived(message.id);

      res.status(201).json({ success: true, data: message });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/notes
 */
inboxRouter.post(
  '/:id/notes',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { content } = z.object({ content: z.string().trim().min(1).max(4000) }).parse(req.body);
      const conversation = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!conversation) throw new NotFoundError('Conversation');

      const note = await prisma.internalNote.create({
        data: {
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          authorId: req.auth!.userId,
          content,
        },
        include: { author: { select: { id: true, fullName: true, email: true } } },
      });

      await recordActivityEvent({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        actorId: req.auth!.userId,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        eventType: 'NOTE_ADDED',
        title: 'Internal note added to conversation',
        description: content.slice(0, 140),
      });

      realtimeBus.emit(
        conversation.organizationId,
        'note.created',
        { conversationId: conversation.id, noteId: note.id },
        conversation.workspaceId
      );

      res.status(201).json({ success: true, data: note });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/assign
 */
inboxRouter.post(
  '/:id/assign',
  requirePermission('inbox:assign'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          assignedToId: z.string().uuid().nullable(),
          reason: z.string().trim().max(300).optional(),
        })
        .parse(req.body);

      const conversation = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!conversation) throw new NotFoundError('Conversation');

      if (input.assignedToId) {
        const member = await prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: conversation.organizationId,
              userId: input.assignedToId,
            },
          },
        });
        if (!member) {
          throw new NotFoundError('Assignee member in this organization');
        }
      }

      const [updated] = await prisma.$transaction([
        prisma.conversation.update({
          where: { id: conversation.id },
          data: { assignedToId: input.assignedToId },
          include: { assignedTo: { select: { id: true, fullName: true, email: true } } },
        }),
        prisma.conversationAssignment.create({
          data: {
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            conversationId: conversation.id,
            assignedToId: input.assignedToId,
            assignedById: req.auth!.userId,
            reason: input.reason ?? null,
          },
        }),
      ]);

      await recordActivityEvent({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        actorId: req.auth!.userId,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        eventType: 'CONVERSATION_ASSIGNED',
        // Assignment is the human takeover switch for automatic AI replies (see reply-policy.ts).
        title: updated.assignedTo
          ? `Assigned conversation to ${updated.assignedTo.fullName} (automatic AI replies paused)`
          : 'Unassigned conversation (control returned to AI)',
        description: input.reason,
      });
      const { assignedToId } = input;
      if (
        assignedToId &&
        assignedToId !== conversation.assignedToId &&
        assignedToId !== req.auth!.userId
      ) {
        await notifyMembers({
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          userIds: [assignedToId],
          type: 'TEAM',
          title: 'A conversation was assigned to you',
          body: [conversation.subject, input.reason].filter(Boolean).join('. ') || 'Open it to reply.',
          linkUrl: `/app/inbox?conversation=${conversation.id}`,
          tag: conversation.id,
        });
      }

      realtimeBus.emit(
        conversation.organizationId,
        'conversation.assigned',
        { conversationId: conversation.id, assignedToId: input.assignedToId },
        conversation.workspaceId
      );

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/conversations/:id/move
 * File a conversation by hand, optionally remembering the choice for its sender or domain.
 */
inboxRouter.post(
  '/:id/move',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          folder: z.enum(MAIL_FOLDERS),
          always: z.enum(['sender', 'domain']).optional(),
        })
        .parse(req.body);

      const conversation = await prisma.conversation.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
        include: { contact: { select: { email: true } } },
      });
      if (!conversation) throw new NotFoundError('Conversation');

      const { organizationId, workspaceId } = conversation;
      const email = conversation.contact.email?.toLowerCase() ?? '';
      if (input.always && !email) throw new ValidationError('This contact has no email address, so a rule cannot be made for it.');
      const value = input.always === 'domain' ? ruleDomain(email) : email;
      if (input.always && !value) {
        throw new ValidationError(
          'This is a shared email provider, so a rule for the whole domain would catch unrelated people. Use a rule for this sender instead.'
        );
      }

      const { updated, alsoMoved } = await prisma.$transaction(async (tx) => {
        const moved = await tx.conversation.update({
          where: { id: conversation.id },
          data: {
            folder: input.folder,
            folderLocked: true,
            folderReason: 'Moved by your team',
            ...(conversation.status === 'ARCHIVED' ? { status: 'OPEN' as const } : {}),
          },
        });
        if (!input.always || !value) return { updated: moved, alsoMoved: 0 };

        const matchType = input.always === 'domain' ? 'DOMAIN' : 'SENDER';
        await tx.inboxFolderRule.upsert({
          where: { workspaceId_matchType_value: { workspaceId, matchType, value } },
          update: { folder: input.folder },
          create: {
            organizationId,
            workspaceId,
            matchType,
            value,
            folder: input.folder,
            createdById: req.auth!.userId,
          },
        });
        // A sender rule is more specific, so a domain rule must not override it
        const senderRules =
          matchType === 'DOMAIN'
            ? await tx.inboxFolderRule.findMany({
                where: { workspaceId, matchType: 'SENDER', value: { endsWith: `@${value}` } },
                select: { value: true },
              })
            : [];
        const { count } = await tx.conversation.updateMany({
          where: {
            workspaceId,
            channel: 'email',
            folderLocked: false,
            folder: { not: input.folder },
            contact: {
              email:
                matchType === 'DOMAIN'
                  ? {
                      endsWith: `@${value}`,
                      mode: 'insensitive',
                      notIn: senderRules.map((r) => r.value),
                    }
                  : { equals: value, mode: 'insensitive' },
            },
          },
          data: { folder: input.folder, folderReason: ruleReason(value) },
        });
        return { updated: moved, alsoMoved: count };
      });

      realtimeBus.emit(
        organizationId,
        'conversation.updated',
        { conversationId: conversation.id, folder: updated.folder },
        workspaceId
      );
      const action = actionForMove(conversation, input.folder);
      if (action) await pushToGmail([conversation.id], action);
      res.json({ success: true, data: { conversation: updated, alsoMoved } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PATCH /api/v1/conversations/:id
 * Update lifecycle status, mark read/unread, tags, priority, or intent.
 */
inboxRouter.patch(
  '/:id',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          status: z.enum(CONVERSATION_STATUSES).optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
          unreadCount: z.number().int().min(0).optional(),
          tags: z.array(z.string().trim().min(1)).optional(),
        })
        .parse(req.body);

      const existing = await prisma.conversation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('Conversation');

      const updated = await prisma.conversation.update({
        where: { id: existing.id },
        data: {
          ...(input.status ? { status: input.status } : {}),
          ...(input.priority ? { priority: input.priority } : {}),
          ...(input.unreadCount !== undefined ? { unreadCount: input.unreadCount } : {}),
          ...(input.tags ? { tags: input.tags } : {}),
        },
      });

      if (input.status && input.status !== existing.status) {
        await recordActivityEvent({
          organizationId: existing.organizationId,
          workspaceId: existing.workspaceId,
          actorId: req.auth!.userId,
          contactId: existing.contactId,
          conversationId: existing.id,
          eventType: 'STATUS_CHANGED',
          title: `Conversation status changed from ${existing.status} to ${input.status}`,
        });
      }

      realtimeBus.emit(
        existing.organizationId,
        'conversation.updated',
        { conversationId: existing.id, status: updated.status, unreadCount: updated.unreadCount },
        existing.workspaceId
      );
      if (existing.unreadCount > 0 && updated.unreadCount === 0) {
        await pushToGmail([existing.id], 'read');
      }
      const isArchived = updated.status === 'ARCHIVED';
      if (isArchived !== (existing.status === 'ARCHIVED') && !['TRASH', 'SPAM'].includes(existing.folder)) {
        await pushToGmail([existing.id], isArchived ? 'archive' : 'inbox');
      }

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
