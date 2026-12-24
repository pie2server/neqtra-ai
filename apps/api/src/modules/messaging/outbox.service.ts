import crypto from 'node:crypto';
import os from 'node:os';
import { prisma, type Prisma, type OutboundDelivery } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { getChannelAdapter, type OutboundMessageResult } from '../../lib/adapters.js';
import { logger } from '../../lib/logger.js';
import { CLOSED_CONVERSATION_STATUSES, isConversationClosed, isHumanTakeover } from './conversation-rules.js';

/**
 * Durable outbound delivery (G10, G10.2). Every outbound message, whatever the feature flag, is
 * an OutboundDelivery row: the one idempotency boundary, unique per organization + scope + key.
 *
 *   PENDING ──claim (conditional UPDATE, one winner, fencing token = attempts)──▶ PROCESSING
 *   reserve  (short tx: row locks, guards, fenced dispatchStartedAt) ──commit──▶ the send decision
 *   provider call: no transaction, no row lock, no pooled connection held
 *   record   (fenced evidence write, then short finalize tx) ──▶ SENT | FAILED | UNKNOWN
 *   lease expired: never dispatched ──▶ PENDING; evidence ──▶ SENT; dispatched without evidence ──▶ UNKNOWN
 *   UNKNOWN ──reconciled by a person (audited)──▶ SENT | FAILED (RECONCILED_NOT_SENT)
 *
 * The reserve does not authorize the provider call on its own: every guard is re-read immediately
 * before dispatch, so a close, opt-out or takeover that commits before that point cancels the send.
 * A message already handed to the provider cannot be recalled; its real outcome is recorded.
 * Nothing that may have reached the provider is ever re-sent automatically.
 */

export type DeliverySource = 'AI_AUTONOMOUS' | 'APPROVAL' | 'MANUAL' | 'EXTERNAL_API' | 'SEQUENCE';

export type BlockedCode =
  | 'BLOCKED_CONTACT_DELETED'
  | 'BLOCKED_CLOSED'
  | 'BLOCKED_HUMAN_TAKEOVER'
  | 'BLOCKED_OPTED_OUT'
  | 'BLOCKED_TAKEN_OVER_SINCE_QUEUED'
  | 'BLOCKED_OVERRIDE_NOT_ALLOWED'
  | 'BLOCKED_APPROVAL_WITHDRAWN'
  | 'BLOCKED_ENROLLMENT_INACTIVE'
  | 'BLOCKED_SEQUENCE_CONVERSATION_CLOSED'
  | 'BLOCKED_NO_EMAIL'
  | 'BLOCKED_ORG_STOPPED';

/** Longer than the slowest bounded provider path (lemlist lookup + send with 429 retries, ~2.5 min). */
export const OUTBOX_LEASE_MS = 300_000;
/** PENDING rows younger than this belong to the request that created them; the worker leaves them alone. */
const ORPHAN_PENDING_AFTER_MS = 30_000;
/** Idempotency scope for callers without a workspace (organization-level API keys and sessions). */
export const ORG_SCOPE = 'org';
const WORKER_NAME = process.env.WORKER_ID ?? `${os.hostname()}:${process.pid}`;
const SHORT_TX = { maxWait: 5_000, timeout: 15_000 } as const;

/**
 * Only decides how an uncertain outcome is shown on the Message row: UNKNOWN (needs every replica on
 * the G10 Prisma client) or FAILED + failureCode PROVIDER_OUTCOME_UNKNOWN. Delivery, dedupe,
 * recovery and reconciliation behave the same either way.
 */
export const outboxEnabled = (): boolean => env.OUTBOUND_OUTBOX_ENABLED;

/** Fault injection for crash tests only (NODE_ENV=test): a throwing hook simulates the process dying there. */
export const outboxTestHooks: {
  afterClaim?: () => void | Promise<void>;
  afterReserve?: () => void | Promise<void>;
  afterDispatch?: () => void | Promise<void>;
  beforeFinalize?: () => void | Promise<void>;
} = {};
async function hook(name: keyof typeof outboxTestHooks) {
  if (process.env.NODE_ENV === 'test') await outboxTestHooks[name]?.();
}

type Tx = Prisma.TransactionClient;

let tableReady: boolean | null = null;
let tableCheckedAt = 0;
/** Whether the OutboundDelivery migration is applied (a missing table is re-checked once a minute). */
export async function outboxReady(): Promise<boolean> {
  if (tableReady === true || (tableReady === false && Date.now() - tableCheckedAt < 60_000)) return tableReady;
  const [row] = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('"OutboundDelivery"') IS NOT NULL AS ok`;
  tableReady = Boolean(row?.ok);
  tableCheckedAt = Date.now();
  return tableReady;
}
export async function assertOutboxReady() {
  if (!(await outboxReady())) {
    throw new AppError(503, 'OUTBOUND_MIGRATION_REQUIRED', 'Sending is unavailable until the OutboundDelivery migration is applied.');
  }
}

const CONTENTION = /deadlock|could not serialize|lock timeout|Unable to start a transaction|Transaction already closed|P2034|P2028|40P01|40001|55P03/i;
/** Bounded retry (3 tries, jittered backoff) for lock waits, deadlocks and pool waits only. */
export async function withContentionRetry<T>(label: string, fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const text = `${(err as { code?: string })?.code ?? ''} ${(err as Error)?.message ?? ''}`;
      if (i >= tries || !CONTENTION.test(text)) throw err;
      logger.warn({ label, attempt: i, error: text.slice(0, 200) }, 'outbox.db_contention_retry');
      await new Promise((r) => setTimeout(r, 50 * 2 ** i + Math.random() * 50));
    }
  }
}
/** A short transaction whose lock waits fail fast (3 s) instead of holding a connection. */
function shortTx<T>(label: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContentionRetry(label, () =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      return fn(tx);
    }, SHORT_TX)
  );
}

async function dbNow(): Promise<Date> {
  const [row] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
  return row.now;
}

/**
 * The business guards every outbound path shares, evaluated with the conversation, contact and
 * enrollment rows locked. Order matters only for which reason is reported.
 */
export async function evaluateSendGuards(
  tx: Tx,
  g: {
    source: DeliverySource;
    channel?: string;
    contact: { id: string; workspaceId: string; optedOut: boolean; deletedAt: Date | null; email?: string | null } | null;
    conversation?: { id: string; status: string; assignedToId: string | null } | null;
    approvalGuard?: { queuedAt: Date | string; overrideBy: string | null } | null;
    approval?: { status: string } | null;
    enrollment?: { status: string } | null;
  }
): Promise<BlockedCode | null> {
  if (!g.contact || g.contact.deletedAt) return 'BLOCKED_CONTACT_DELETED';
  if (g.conversation) {
    if (isConversationClosed(g.conversation.status)) return 'BLOCKED_CLOSED';
    if (g.source === 'AI_AUTONOMOUS' && isHumanTakeover(g.conversation)) return 'BLOCKED_HUMAN_TAKEOVER';
  }
  if (g.contact.optedOut) return 'BLOCKED_OPTED_OUT';
  // Contact.email is optional (phone-only callers); never hand an email adapter an empty recipient.
  if (g.channel === 'email' && !g.contact.email) return 'BLOCKED_NO_EMAIL';
  // An approval released back to PENDING (or rejected) after its delivery was queued is not sent.
  if (g.approval && g.approval.status !== 'APPROVED' && g.approval.status !== 'EDITED_AND_APPROVED') {
    return 'BLOCKED_APPROVAL_WITHDRAWN';
  }
  if (g.approvalGuard && g.conversation) {
    const queuedAt = new Date(g.approvalGuard.queuedAt);
    const assigned = (createdAt: Prisma.DateTimeFilter) =>
      tx.conversationAssignment.count({
        where: { conversationId: g.conversation!.id, assignedToId: { not: null }, createdAt },
      });
    // Auto-reply also drafts for threads that already have an owner; that is no takeover
    const takenOverSinceQueued =
      (await assigned({ gte: queuedAt })) > 0 ||
      (isHumanTakeover(g.conversation) && (await assigned({ lt: queuedAt })) === 0);
    if (takenOverSinceQueued) {
      const overrideBy = g.approvalGuard.overrideBy;
      if (!overrideBy) return 'BLOCKED_TAKEN_OVER_SINCE_QUEUED';
      if (g.conversation.assignedToId && g.conversation.assignedToId !== overrideBy) {
        return 'BLOCKED_OVERRIDE_NOT_ALLOWED';
      }
    }
  }
  if (g.source === 'SEQUENCE') {
    if (!g.enrollment || g.enrollment.status !== 'ACTIVE') return 'BLOCKED_ENROLLMENT_INACTIVE';
    // Policy: a person closing or archiving the contact's latest conversation ends automated outreach.
    const latest = await tx.conversation.findFirst({
      where: { contactId: g.contact.id, workspaceId: g.contact.workspaceId },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      select: { status: true },
    });
    if (latest && isConversationClosed(latest.status)) return 'BLOCKED_SEQUENCE_CONVERSATION_CLOSED';
  }
  return null;
}

export interface DeliveryIntent {
  organizationId: string;
  workspaceId: string;
  /** The caller's workspace id, or ORG_SCOPE for organization-level callers. */
  idempotencyScope: string;
  idempotencyKey: string;
  /** For client-supplied keys: reusing the key with a different payload is a 409. */
  payloadHash?: string;
  source: DeliverySource;
  contactId: string;
  conversationId?: string | null;
  approvalRequestId?: string | null;
  enrollmentId?: string | null;
  senderUserId?: string | null;
  channel: string;
  recipientAddress: string;
  subject?: string | null;
  bodyText: string;
  bodyHtml?: string | null;
  threadId?: string | null;
  metadata?: Record<string, unknown>;
}

export const hashPayload = (parts: unknown[]) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Persists the intent. A key already used in this scope returns the existing row; a FAILED row
 * without provider evidence is reopened (the caller is retrying). SENT, UNKNOWN and in-flight rows
 * are never reopened.
 */
export async function enqueueDelivery(intent: DeliveryIntent): Promise<{ delivery: OutboundDelivery; created: boolean }> {
  await assertOutboxReady();
  const metadata = { ...(intent.metadata ?? {}), ...(intent.payloadHash ? { payloadHash: intent.payloadHash } : {}) } as Prisma.InputJsonValue;
  const data = {
    organizationId: intent.organizationId,
    workspaceId: intent.workspaceId,
    idempotencyScope: intent.idempotencyScope,
    idempotencyKey: intent.idempotencyKey,
    source: intent.source,
    contactId: intent.contactId,
    conversationId: intent.conversationId ?? null,
    approvalRequestId: intent.approvalRequestId ?? null,
    enrollmentId: intent.enrollmentId ?? null,
    senderUserId: intent.senderUserId ?? null,
    channel: intent.channel,
    recipientAddress: intent.recipientAddress,
    subject: intent.subject ?? null,
    bodyText: intent.bodyText,
    bodyHtml: intent.bodyHtml ?? null,
    threadId: intent.threadId ?? null,
    metadata,
  };
  const inserted = await prisma.outboundDelivery.createMany({ data: [data], skipDuplicates: true });
  const where = {
    organizationId_idempotencyScope_idempotencyKey: {
      organizationId: intent.organizationId,
      idempotencyScope: intent.idempotencyScope,
      idempotencyKey: intent.idempotencyKey,
    },
  };
  if (inserted.count === 0) {
    const existing = await prisma.outboundDelivery.findUniqueOrThrow({ where });
    // Compared after the insert race is settled, so two concurrent different payloads cannot both pass.
    if (intent.payloadHash && meta(existing).payloadHash !== intent.payloadHash) {
      throw new ConflictError('Idempotency key was already used for a different message');
    }
    await prisma.outboundDelivery.updateMany({
      where: { id: existing.id, state: 'FAILED', providerAcceptedAt: null },
      data: {
        state: 'PENDING',
        bodyText: data.bodyText,
        bodyHtml: data.bodyHtml,
        senderUserId: data.senderUserId,
        metadata,
        failureCode: null,
        lastError: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        dispatchStartedAt: null,
      },
    });
  }
  return { delivery: await prisma.outboundDelivery.findUniqueOrThrow({ where }), created: inserted.count === 1 };
}

export type DeliveryOutcome = 'SENT' | 'ALREADY_SENT' | 'IN_PROGRESS' | 'UNKNOWN' | 'FAILED' | 'BLOCKED';

export interface DeliveryResult {
  outcome: DeliveryOutcome;
  delivery: OutboundDelivery;
  blocked?: BlockedCode;
  dispatch?: OutboundMessageResult;
  messageId?: string | null;
}

// Lock order everywhere: OutboundDelivery → Conversation → Contact → WorkflowEnrollment.
// NO KEY UPDATE conflicts with status/opt-out updates and deletes, but not with the KEY SHARE locks
// foreign-key inserts take (activity events lock Contact then Conversation), so no deadlock.
async function lockDelivery(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "OutboundDelivery" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
}
async function lockRows(tx: Tx, d: OutboundDelivery) {
  if (d.conversationId) await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${d.conversationId}::uuid FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Contact" WHERE id = ${d.contactId}::uuid FOR NO KEY UPDATE`;
  if (d.enrollmentId) await tx.$queryRaw`SELECT id FROM "WorkflowEnrollment" WHERE id = ${d.enrollmentId}::uuid FOR NO KEY UPDATE`;
}

const meta = (d: OutboundDelivery) => (d.metadata ?? {}) as Record<string, unknown>;
const senderTypeOf = (d: OutboundDelivery) =>
  d.source === 'MANUAL' || d.source === 'EXTERNAL_API' ? ('HUMAN_AGENT' as const) : ('AI_AGENT' as const);

/** Writes (or updates) the one logical Message for a conversation-bound delivery. */
async function upsertLogicalMessage(
  tx: Tx,
  d: OutboundDelivery,
  status: 'SENT' | 'FAILED' | 'UNKNOWN',
  extra: { failure?: Record<string, unknown> } = {}
): Promise<string | null> {
  if (!d.conversationId) return null;
  const common = {
    // Replicas on a pre-G10 client cannot read UNKNOWN; until the flag says all are upgraded it is
    // stored as FAILED with failureCode PROVIDER_OUTCOME_UNKNOWN.
    deliveryStatus: status === 'UNKNOWN' && !outboxEnabled() ? ('FAILED' as const) : status,
    providerName: d.providerName ?? d.channel,
    externalMessageId: d.providerMessageId ?? null,
    ...(extra.failure ? { metadata: extra.failure as Prisma.InputJsonValue } : status === 'SENT' ? { metadata: {} } : {}),
  };
  if (d.messageId) {
    await tx.message.update({ where: { id: d.messageId }, data: common });
    return d.messageId;
  }
  const attachments = meta(d).attachments as Prisma.MessageAttachmentCreateWithoutMessageInput[] | undefined;
  const message = await tx.message.create({
    data: {
      ...common,
      organizationId: d.organizationId,
      conversationId: d.conversationId,
      senderType: senderTypeOf(d),
      senderUserId: d.senderUserId,
      direction: 'OUTBOUND',
      recipientAddress: d.recipientAddress,
      bodyText: d.bodyText,
      bodyHtml: d.bodyHtml,
      idempotencyKey: `outbox:${d.id}`,
      sentAt: d.providerAcceptedAt ?? new Date(),
      ...(attachments?.length ? { attachments: { create: attachments } } : {}),
    },
  });
  return message.id;
}

/** Returns a claimed approval to PENDING so a person can retry or reject it. Idempotent. */
async function releaseApproval(tx: Tx, d: OutboundDelivery) {
  if (!d.approvalRequestId) return;
  await tx.approvalRequest.updateMany({
    where: { id: d.approvalRequestId, status: { in: ['APPROVED', 'EDITED_AND_APPROVED'] } },
    data: { status: 'PENDING' },
  });
}

/** SENT is terminal and idempotent: a second call (late worker, recovery) changes nothing. */
async function finalizeSent(tx: Tx, id: string): Promise<OutboundDelivery> {
  const d = await tx.outboundDelivery.findUniqueOrThrow({ where: { id } });
  if (d.state === 'SENT') return d;
  const messageId = await upsertLogicalMessage(tx, d, 'SENT');
  if (d.conversationId) {
    const at = d.providerAcceptedAt ?? new Date();
    await tx.conversation.update({ where: { id: d.conversationId }, data: { lastMessageAt: at, lastMessageDirection: 'OUTBOUND' } });
    // A conversation closed while the message was in flight stays closed.
    await tx.conversation.updateMany({
      where: { id: d.conversationId, status: { notIn: [...CLOSED_CONVERSATION_STATUSES] } },
      data: { status: 'WAITING_FOR_CUSTOMER', unreadCount: 0 },
    });
  }
  if (d.approvalRequestId) {
    // The approval decision is recorded only once the reply is known to be sent (by the request,
    // by lease recovery or by reconciliation), from the reviewer details captured at approval time.
    const a = (meta(d).approval ?? {}) as {
      decisionStatus?: 'APPROVED' | 'EDITED_AND_APPROVED';
      reviewerId?: string | null;
      editedReply?: string | null;
      decisionReason?: string | null;
    };
    const decisionStatus = a.decisionStatus ?? 'APPROVED';
    await tx.approvalRequest.update({
      where: { id: d.approvalRequestId },
      data: { status: decisionStatus, editedReply: a.editedReply ?? null, reviewedById: a.reviewerId ?? null, reviewedAt: new Date() },
    });
    const decided = await tx.approvalDecision.count({ where: { approvalRequestId: d.approvalRequestId } });
    if (a.reviewerId && decided === 0) {
      await tx.approvalDecision.create({
        data: {
          organizationId: d.organizationId,
          approvalRequestId: d.approvalRequestId,
          decision: decisionStatus,
          reviewerId: a.reviewerId,
          editedText: a.editedReply ?? null,
          reason: a.decisionReason ?? null,
        },
      });
    }
  }
  return tx.outboundDelivery.update({
    where: { id },
    data: { state: 'SENT', messageId, failureCode: null, lastError: null, leaseOwner: null, leaseExpiresAt: null },
  });
}

async function finalizeUnknown(tx: Tx, d: OutboundDelivery, reason: string): Promise<OutboundDelivery> {
  const messageId = await upsertLogicalMessage(tx, d, 'UNKNOWN', {
    failure: { failureCode: 'PROVIDER_OUTCOME_UNKNOWN', errorMessage: reason },
  });
  return tx.outboundDelivery.update({
    where: { id: d.id },
    data: { state: 'UNKNOWN', messageId, failureCode: 'PROVIDER_OUTCOME_UNKNOWN', lastError: reason.slice(0, 500), leaseOwner: null, leaseExpiresAt: null },
  });
}

async function finalizeFailed(
  tx: Tx,
  d: OutboundDelivery,
  failureCode: string,
  lastError: string,
  dispatch?: OutboundMessageResult
): Promise<OutboundDelivery> {
  // A person-initiated send that failed stays visible in the thread; blocked AI sends leave no message.
  const visible = d.source === 'MANUAL' || d.source === 'EXTERNAL_API' || Boolean(d.messageId);
  const messageId =
    visible && !failureCode.startsWith('BLOCKED_')
      ? await upsertLogicalMessage(tx, d, 'FAILED', {
          failure: { failureCode, errorMessage: lastError, providerHttpStatus: dispatch?.httpStatus ?? null, retryable: Boolean(dispatch?.retryable) },
        })
      : d.messageId;
  await releaseApproval(tx, d);
  return tx.outboundDelivery.update({
    where: { id: d.id },
    data: { state: 'FAILED', messageId, failureCode, lastError: lastError.slice(0, 500), leaseOwner: null, leaseExpiresAt: null },
  });
}

/** Loads the business rows a delivery depends on and evaluates every guard. */
async function checkGuards(tx: Tx, d: OutboundDelivery): Promise<BlockedCode | null> {
  const org = await tx.organization.findUnique({
    where: { id: d.organizationId },
    select: { status: true, deletedAt: true },
  });
  if (!org || org.deletedAt || org.status === 'SUSPENDED') return 'BLOCKED_ORG_STOPPED';
  const [conversation, contact, enrollment, approval] = await Promise.all([
    d.conversationId ? tx.conversation.findUnique({ where: { id: d.conversationId } }) : null,
    tx.contact.findUnique({ where: { id: d.contactId } }),
    d.enrollmentId ? tx.workflowEnrollment.findUnique({ where: { id: d.enrollmentId } }) : null,
    d.approvalRequestId ? tx.approvalRequest.findUnique({ where: { id: d.approvalRequestId }, select: { status: true } }) : null,
  ]);
  return evaluateSendGuards(tx, {
    source: d.source as DeliverySource,
    channel: d.channel,
    contact,
    conversation,
    approvalGuard: meta(d).approvalGuard as { queuedAt: string; overrideBy: string | null } | undefined,
    approval: d.approvalRequestId ? (approval ?? { status: 'DELETED' }) : null,
    enrollment,
  });
}

/** Conditional claim on the database clock. Returns the fencing token (the new attempts value). */
async function claim(id: string, workerId: string): Promise<number | null> {
  const rows = await prisma.$queryRaw<{ attempts: number }[]>`
    UPDATE "OutboundDelivery"
    SET state = 'PROCESSING', "leaseOwner" = ${workerId},
        "leaseExpiresAt" = (now() AT TIME ZONE 'UTC') + ${OUTBOX_LEASE_MS}::int * interval '1 millisecond',
        attempts = attempts + 1, "updatedAt" = (now() AT TIME ZONE 'UTC')
    WHERE id = ${id}::uuid AND state = 'PENDING'
    RETURNING attempts`;
  return rows[0]?.attempts ?? null;
}

/**
 * Claims and dispatches one PENDING delivery. Only the worker whose claim wins sends; everyone
 * else gets IN_PROGRESS or the recorded outcome. No transaction is open during the provider call.
 */
export async function processDelivery(id: string, workerId = `${WORKER_NAME}:${crypto.randomUUID()}`): Promise<DeliveryResult> {
  const token = await claim(id, workerId);
  if (token === null) return currentResult(id);
  await hook('afterClaim');

  // 1. Reserve: guards with the business rows locked, then the fenced dispatch marker, one short tx.
  // Its commit is the send decision: from here on a crash can no longer be mistaken for "never sent".
  const reserved = await shortTx('outbox.reserve', async (tx) => {
    await lockDelivery(tx, id);
    const d = await tx.outboundDelivery.findUniqueOrThrow({ where: { id } });
    if (d.state !== 'PROCESSING' || d.leaseOwner !== workerId || d.attempts !== token || d.dispatchStartedAt) return null;
    await lockRows(tx, d);
    const blocked = await checkGuards(tx, d);
    if (blocked) return { blocked, delivery: await finalizeFailed(tx, d, blocked, `Send refused: ${blocked}`) };
    return { delivery: await tx.outboundDelivery.update({ where: { id }, data: { dispatchStartedAt: new Date() } }) };
  });
  if (!reserved) return currentResult(id);
  if (reserved.blocked) {
    return { outcome: 'BLOCKED', blocked: reserved.blocked, delivery: reserved.delivery, messageId: reserved.delivery.messageId };
  }
  const d = reserved.delivery;
  await hook('afterReserve');

  // 2. Provider call. The reserve alone does not authorize it: every guard is re-read (no lock held)
  // right before the provider is called, so a close, opt-out, takeover or withdrawal that committed
  // since the reserve cancels the send. Only what commits after this check can no longer stop it.
  const dispatch = await getChannelAdapter(d.channel).sendMessage({
    beforeDispatch: () => checkGuards(prisma, d),
    organizationId: d.organizationId,
    workspaceId: d.workspaceId,
    channel: d.channel,
    recipientAddress: d.recipientAddress,
    subject: d.subject ?? undefined,
    bodyText: d.bodyText,
    bodyHtml: d.bodyHtml ?? undefined,
    threadId: d.threadId ?? undefined,
    conversationId: d.conversationId ?? undefined,
    automated: d.source === 'AI_AUTONOMOUS' || d.source === 'SEQUENCE',
    idempotencyKey: `outbox:${d.id}`,
  });
  await hook('afterDispatch');

  // 3. Record.
  return dispatch.delivered ? recordAccepted(d, workerId, token, dispatch) : recordNotAccepted(d, workerId, token, dispatch);
}

async function recordAccepted(d: OutboundDelivery, workerId: string, token: number, dispatch: OutboundMessageResult): Promise<DeliveryResult> {
  // Evidence is committed on its own so it survives a failed finalize (recovery then completes it).
  // Fenced on the token, not the lease: this attempt's acceptance is true even after recovery marked
  // the row UNKNOWN or a person reconciled it NOT_SENT; a newer attempt's row is never touched.
  const ev = await withContentionRetry('outbox.evidence', () =>
    prisma.outboundDelivery.updateMany({
      where: { id: d.id, attempts: token, state: { not: 'SENT' } },
      data: {
        providerName: dispatch.providerName,
        providerMessageId: dispatch.externalMessageId ?? null,
        providerAcceptedAt: new Date(),
        providerHttpStatus: dispatch.httpStatus ?? 200,
      },
    })
  );
  if (ev.count === 0) return recordLateAcceptance(d.id, token, workerId, dispatch);
  await hook('beforeFinalize');
  const sent = await shortTx('outbox.finalize', async (tx) => {
    await lockDelivery(tx, d.id);
    const cur = await tx.outboundDelivery.findUniqueOrThrow({ where: { id: d.id } });
    if (cur.state !== 'PROCESSING' || cur.leaseOwner !== workerId) {
      logger.warn({ deliveryId: d.id, attempt: token, state: cur.state, workerId }, 'outbox.acceptance_after_lease_lost');
    }
    return finalizeSent(tx, d.id);
  });
  return { outcome: 'SENT', delivery: sent, dispatch, messageId: sent.messageId };
}

async function recordNotAccepted(d: OutboundDelivery, workerId: string, token: number, dispatch: OutboundMessageResult): Promise<DeliveryResult> {
  const cancelled = dispatch.cancelledBeforeDispatch as BlockedCode | undefined;
  await hook('beforeFinalize');
  const done = await shortTx('outbox.finalize', async (tx) => {
    await lockDelivery(tx, d.id);
    const cur = await tx.outboundDelivery.findUniqueOrThrow({ where: { id: d.id } });
    // A refusal or unknown result from a worker that lost its lease never overwrites what recovery
    // or a person decided since.
    if (cur.state !== 'PROCESSING' || cur.leaseOwner !== workerId || cur.attempts !== token) return null;
    const withStatus = await tx.outboundDelivery.update({
      where: { id: d.id },
      data: { providerName: dispatch.providerName, providerHttpStatus: dispatch.httpStatus ?? null },
    });
    // Cancelled at the dispatch check: the provider was never called, so this is a definite block.
    if (cancelled) return finalizeFailed(tx, withStatus, cancelled, `Send refused before dispatch: ${cancelled}`);
    return dispatch.outcomeUnknown
      ? finalizeUnknown(tx, withStatus, dispatch.errorMessage ?? 'Provider outcome unknown')
      : finalizeFailed(tx, withStatus, dispatch.failureCode ?? 'PROVIDER_ERROR', dispatch.errorMessage ?? 'Provider refused the message', dispatch);
  });
  if (!done) {
    logger.warn({ deliveryId: d.id, attempt: token, workerId, httpStatus: dispatch.httpStatus }, 'outbox.stale_worker_result_ignored');
    return currentResult(d.id);
  }
  if (cancelled) return { outcome: 'BLOCKED', blocked: cancelled, delivery: done, dispatch, messageId: done.messageId };
  return { outcome: done.state === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED', delivery: done, dispatch, messageId: done.messageId };
}

/** An older attempt's acceptance after a newer attempt took over: kept as evidence, never applied. */
async function recordLateAcceptance(id: string, token: number, workerId: string, dispatch: OutboundMessageResult) {
  await prisma.$executeRaw`
    UPDATE "OutboundDelivery"
    SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('lateEvidence',
      COALESCE(metadata->'lateEvidence', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'attempt', ${token}::int, 'providerMessageId', ${dispatch.externalMessageId ?? null}::text,
        'workerId', ${workerId}::text, 'at', now())))
    WHERE id = ${id}::uuid`;
  logger.error({ deliveryId: id, attempt: token, providerMessageId: dispatch.externalMessageId }, 'outbox.late_provider_acceptance');
  return currentResult(id);
}

async function currentResult(id: string): Promise<DeliveryResult> {
  const d = await prisma.outboundDelivery.findUniqueOrThrow({ where: { id } });
  const outcome: DeliveryOutcome =
    d.state === 'SENT'
      ? 'ALREADY_SENT'
      : d.state === 'UNKNOWN'
        ? 'UNKNOWN'
        : d.state === 'FAILED'
          ? d.failureCode?.startsWith('BLOCKED_')
            ? 'BLOCKED'
            : 'FAILED'
          : 'IN_PROGRESS';
  return { outcome, delivery: d, messageId: d.messageId, ...(outcome === 'BLOCKED' ? { blocked: d.failureCode as BlockedCode } : {}) };
}

/** Enqueue + dispatch in one call (the request path). A duplicate key never sends twice. */
export async function sendThroughOutbox(intent: DeliveryIntent): Promise<DeliveryResult> {
  const { delivery } = await enqueueDelivery(intent);
  if (delivery.state !== 'PENDING') return currentResult(delivery.id);
  return processDelivery(delivery.id);
}

/**
 * Lease recovery, on the database clock, one short transaction per row, each isolated: a locked or
 * failing row is skipped and retried next tick. Never re-sends what may have reached the provider:
 * evidence → SENT; never dispatched → PENDING; dispatched without evidence → UNKNOWN.
 */
export async function recoverExpiredLeases(now?: Date) {
  const asOf = now ?? (await dbNow());
  const counts = { sent: 0, requeued: 0, unknown: 0, skipped: 0, failed: 0 };
  const expired = await prisma.outboundDelivery.findMany({
    where: { state: 'PROCESSING', leaseExpiresAt: { lt: asOf } },
    select: { id: true },
    take: 100,
    orderBy: { leaseExpiresAt: 'asc' },
  });
  for (const { id } of expired) {
    try {
      const r = await shortTx('outbox.recover', async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "OutboundDelivery" WHERE id = ${id}::uuid FOR NO KEY UPDATE SKIP LOCKED`;
        if (locked.length === 0) return 'skipped' as const;
        const d = await tx.outboundDelivery.findUniqueOrThrow({ where: { id } });
        if (d.state !== 'PROCESSING' || !d.leaseExpiresAt || d.leaseExpiresAt >= asOf) return 'skipped' as const;
        if (d.providerAcceptedAt) {
          await finalizeSent(tx, id);
          return 'sent' as const;
        }
        if (!d.dispatchStartedAt) {
          await tx.outboundDelivery.update({ where: { id }, data: { state: 'PENDING', leaseOwner: null, leaseExpiresAt: null } });
          return 'requeued' as const;
        }
        await finalizeUnknown(tx, d, 'Worker stopped after dispatch started; provider outcome unknown');
        return 'unknown' as const;
      });
      counts[r]++;
    } catch (err) {
      counts.failed++;
      logger.error({ deliveryId: id, error: (err as Error).message?.slice(0, 300) }, 'outbox.recovery_item_failed');
    }
  }
  return counts;
}

/** Background tick: recover leases, then dispatch PENDING rows whose request never processed them. */
export async function runOutboxTick(now?: Date) {
  const asOf = now ?? (await dbNow());
  const recovered = await recoverExpiredLeases(asOf);
  const orphans = await prisma.outboundDelivery.findMany({
    where: { state: 'PENDING', updatedAt: { lt: new Date(asOf.getTime() - ORPHAN_PENDING_AFTER_MS) } },
    select: { id: true },
    take: 50,
    orderBy: { updatedAt: 'asc' },
  });
  let dispatched = 0;
  let dispatchFailed = 0;
  for (const o of orphans) {
    try {
      const r = await processDelivery(o.id);
      if (r.outcome !== 'IN_PROGRESS') dispatched++;
    } catch (err) {
      dispatchFailed++;
      logger.error({ deliveryId: o.id, error: (err as Error).message?.slice(0, 300) }, 'outbox.dispatch_failed');
    }
  }
  return { ...recovered, dispatched, dispatchFailed };
}

/**
 * Resolves an UNKNOWN delivery from provider evidence (e.g. the message seen in the mailbox's Sent
 * folder). Idempotent: repeating the same decision returns the recorded result. Every decision
 * writes an AuditLog row in the same transaction. NOT_SENT is refused when the provider recorded
 * acceptance. For a sequence step, NOT_SENT stops the enrollment unless `resend` is chosen.
 */
export async function reconcileDelivery(input: {
  id: string;
  organizationId: string;
  workspaceId?: string | null;
  outcome: 'SENT' | 'NOT_SENT';
  providerMessageId?: string;
  evidence: string;
  actorId: string;
  resend?: boolean;
}): Promise<{ delivery: OutboundDelivery; replayed: boolean }> {
  await assertOutboxReady();
  const found = await prisma.outboundDelivery.findFirst({
    where: { id: input.id, organizationId: input.organizationId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}) },
  });
  if (!found) throw new NotFoundError('OutboundDelivery');
  return shortTx('outbox.reconcile', async (tx) => {
    await lockDelivery(tx, found.id);
    const d = await tx.outboundDelivery.findUniqueOrThrow({ where: { id: found.id } });
    const prior = meta(d).reconciliation as { outcome?: string } | undefined;
    if (d.reconciledAt && prior?.outcome === input.outcome) return { delivery: d, replayed: true };
    if (d.state !== 'UNKNOWN') {
      throw new AppError(409, 'DELIVERY_NOT_UNKNOWN', `Only UNKNOWN deliveries can be reconciled (this one is ${d.state}).`);
    }
    if (input.outcome === 'NOT_SENT' && (d.providerAcceptedAt || d.providerMessageId)) {
      throw new AppError(409, 'DELIVERY_HAS_PROVIDER_EVIDENCE', 'The provider recorded accepting this message, so it cannot be marked not sent.');
    }
    await lockRows(tx, d);
    const at = new Date();
    const evidence = input.evidence.slice(0, 2000);
    const resend = input.outcome === 'NOT_SENT' && Boolean(input.resend);
    const marked = await tx.outboundDelivery.update({
      where: { id: d.id },
      data: {
        reconciledAt: at,
        reconciledById: input.actorId,
        reconciliationEvidence: evidence,
        metadata: { ...meta(d), reconciliation: { outcome: input.outcome, actorId: input.actorId, at: at.toISOString(), resend } } as Prisma.InputJsonValue,
        ...(input.outcome === 'SENT'
          ? { providerMessageId: input.providerMessageId ?? d.providerMessageId, providerAcceptedAt: d.providerAcceptedAt ?? at }
          : {}),
      },
    });
    const result =
      input.outcome === 'SENT'
        ? await finalizeSent(tx, d.id)
        : await finalizeFailed(tx, marked, 'RECONCILED_NOT_SENT', `Reconciled as not sent: ${evidence}`);
    if (result.enrollmentId) {
      if (input.outcome === 'SENT' || resend) {
        // SENT: the re-run finds the step SENT and advances. NOT_SENT + resend: the person chose to send it again.
        await tx.workflowEnrollment.updateMany({
          where: { id: result.enrollmentId, status: 'DELIVERY_UNKNOWN' },
          data: { status: 'ACTIVE', nextRunAt: at, stopReason: null, completedAt: null },
        });
      } else {
        await tx.workflowEnrollment.updateMany({
          where: { id: result.enrollmentId, status: 'DELIVERY_UNKNOWN' },
          data: { status: 'STOPPED_DELIVERY_NOT_SENT', stopReason: 'Step was not sent (reconciled); not resent', completedAt: at, nextRunAt: null },
        });
      }
    }
    await tx.auditLog.create({
      data: {
        organizationId: d.organizationId,
        userId: input.actorId,
        action: 'OUTBOUND_DELIVERY_RECONCILED',
        resource: 'OutboundDelivery',
        resourceId: d.id,
        details: {
          workspaceId: d.workspaceId,
          previousState: d.state,
          newState: result.state,
          outcome: input.outcome,
          evidence,
          providerMessageId: input.providerMessageId ?? null,
          resend,
          enrollmentId: d.enrollmentId,
          approvalRequestId: d.approvalRequestId,
          at: at.toISOString(),
        },
      },
    });
    return { delivery: result, replayed: false };
  });
}
