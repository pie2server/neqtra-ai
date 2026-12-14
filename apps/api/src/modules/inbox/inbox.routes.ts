import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma, type ConversationStatus } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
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
import { realtimeBus } from '../../lib/realtime.js';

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

/**
 * GET /api/v1/conversations
 * Unified Inbox listing with left-panel views, search, status/channel/assignee filters, and pagination.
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
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const assignedToId =
        typeof req.query.assignedToId === 'string' ? req.query.assignedToId.trim() : '';
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30) || 30));

      const where: Prisma.ConversationWhereInput = {
        organizationId: req.tenant!.organizationId,
        workspaceId,
        ...(channel ? { channel } : {}),
        ...(status ? { status: status as ConversationStatus } : {}),
        ...(assignedToId
          ? { assignedToId: assignedToId === 'unassigned' ? null : assignedToId }
          : {}),
      };

      // Left-panel semantic views
      if (view === 'unread') {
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

      if (search) {
        where.OR = [
          { subject: { contains: search, mode: 'insensitive' } },
          { contact: { firstName: { contains: search, mode: 'insensitive' } } },
          { contact: { lastName: { contains: search, mode: 'insensitive' } } },
          { contact: { email: { contains: search, mode: 'insensitive' } } },
          { contact: { company: { contains: search, mode: 'insensitive' } } },
        ];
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
          orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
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
      const conversation = await prisma.conversation.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          contactId: contact.id,
          channel: input.channel,
          subject: input.subject ?? `Conversation with ${contact.firstName}`,
          externalThreadId: input.externalThreadId ?? null,
          priority: input.priority,
          status: 'OPEN',
          unreadCount: input.initialMessage?.direction === 'INBOUND' ? 1 : 0,
          lastMessageAt: input.initialMessage ? now : null,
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

      const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
      let deliveryStatus: 'SENT' | 'DELIVERED' | 'FAILED' | 'DRAFT' | 'QUEUED' = 'DELIVERED';
      let providerName: string | null = conversation.channel;
      let externalMessageId = input.externalMessageId ?? null;
      let failureMeta: Record<string, unknown> | undefined;
      let deliveryFailedError: {
        httpStatus: number;
        code: string;
        message: string;
        retryable?: boolean;
      } | null = null;

      if (input.direction === 'OUTBOUND') {
        const adapter = getChannelAdapter(conversation.channel);
        const dispatch = await adapter.sendMessage({
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          channel: conversation.channel,
          recipientAddress: conversation.contact.email,
          subject: conversation.subject ?? undefined,
          bodyText: input.bodyText,
          bodyHtml: input.bodyHtml,
          threadId: conversation.externalThreadId ?? undefined,
          idempotencyKey,
        });

        if (dispatch.requiresConnection) {
          throw new AppError(
            422,
            'CHANNEL_CONNECTION_REQUIRED',
            dispatch.errorMessage ?? 'Channel provider is not connected',
            { channel: conversation.channel, requiresConnection: true }
          );
        }

        deliveryStatus = dispatch.deliveryStatus;
        providerName = dispatch.providerName;
        externalMessageId = dispatch.externalMessageId ?? externalMessageId;

        if (!dispatch.delivered) {
          failureMeta = {
            failureCode: dispatch.failureCode ?? 'PROVIDER_ERROR',
            errorMessage: dispatch.errorMessage ?? 'Provider rejected outbound send',
            providerHttpStatus: dispatch.httpStatus ?? null,
            retryable: Boolean(dispatch.retryable),
          };
          deliveryFailedError = {
            httpStatus: dispatch.rateLimited
              ? 429
              : dispatch.failureCode === 'NOT_IMPLEMENTED'
                ? 501
                : 502,
            code: dispatch.failureCode ?? 'CHANNEL_DELIVERY_FAILED',
            message: dispatch.errorMessage ?? 'Channel delivery failed',
            retryable: dispatch.retryable,
          };
        }
      }

      const now = new Date();
      const message = await prisma.message.create({
        data: {
          organizationId: conversation.organizationId,
          conversationId: conversation.id,
          senderType: input.direction === 'INBOUND' ? 'CONTACT' : 'HUMAN_AGENT',
          senderUserId: input.direction === 'OUTBOUND' ? req.auth!.userId : null,
          direction: input.direction,
          recipientAddress: conversation.contact.email,
          providerName,
          bodyText: input.bodyText,
          bodyHtml: input.bodyHtml ?? null,
          deliveryStatus,
          externalMessageId,
          idempotencyKey,
          ...(failureMeta ? { metadata: failureMeta as Prisma.InputJsonValue } : {}),
          sentAt: now,
          receivedAt: input.direction === 'INBOUND' ? now : null,
          ...(input.attachments?.length
            ? { attachments: { create: input.attachments } }
            : {}),
        },
        include: {
          senderUser: { select: { id: true, fullName: true, email: true } },
          attachments: true,
        },
      });

      if (deliveryFailedError) {
        await recordActivityEvent({
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          actorId: req.auth!.userId,
          contactId: conversation.contactId,
          conversationId: conversation.id,
          eventType: 'MESSAGE_FAILED',
          title: `Delivery failed via ${providerName ?? conversation.channel}`,
          description: deliveryFailedError.message.slice(0, 140),
        });
        realtimeBus.emit(
          conversation.organizationId,
          'message.failed',
          {
            conversationId: conversation.id,
            messageId: message.id,
            error: deliveryFailedError.message,
          },
          conversation.workspaceId
        );
        throw new AppError(
          deliveryFailedError.httpStatus,
          deliveryFailedError.code,
          deliveryFailedError.message,
          {
            messageId: message.id,
            deliveryStatus: 'FAILED',
            retryable: Boolean(deliveryFailedError.retryable),
          }
        );
      }

      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: now,
          status: input.direction === 'INBOUND' ? 'WAITING_FOR_TEAM' : 'WAITING_FOR_CUSTOMER',
          unreadCount:
            input.direction === 'INBOUND' ? { increment: 1 } : 0,
        },
      });

      await recordActivityEvent({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        actorId: input.direction === 'OUTBOUND' ? req.auth!.userId : null,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        eventType: input.direction === 'INBOUND' ? 'MESSAGE_RECEIVED' : 'MESSAGE_SENT',
        title:
          input.direction === 'INBOUND'
            ? `Message received from ${conversation.contact.firstName}`
            : `Reply sent via ${providerName ?? conversation.channel}`,
        description: input.bodyText.slice(0, 140),
      });

      realtimeBus.emit(
        conversation.organizationId,
        'message.created',
        {
          conversationId: conversation.id,
          messageId: message.id,
          direction: message.direction,
        },
        conversation.workspaceId
      );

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
        title: updated.assignedTo
          ? `Assigned conversation to ${updated.assignedTo.fullName}`
          : 'Unassigned conversation',
        description: input.reason,
      });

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

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
