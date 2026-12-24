import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import Stripe from 'stripe';
import { z } from 'zod';
import {
  prisma,
  type BillingProvider,
  type Prisma,
  type SubscriptionStatus,
} from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { notifyMembers, resolveNotifications } from '../notifications/notify.js';
import { callStripe, endStripeSubscription, findInvoiceOfPayment } from './stripe.js';
import { evaluateOrganizationTrial } from './trial-lifecycle.service.js';

export const billingRouter = Router();

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const stripeWebhookVerifier = new Stripe(
  process.env.STRIPE_SECRET_KEY || 'sk_webhook_signature_verifier_unused'
);

/**
 * Cryptographic HMAC-SHA256 verification for Razorpay webhooks over raw wire payload bytes.
 */
function verifyRazorpaySignature(rawPayload: Buffer | string, signature: string, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature.trim(), 'hex');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ============================================================================
// PUBLIC CRYPTOGRAPHICALLY-VERIFIED PAYMENT WEBHOOKS (IDEMPOTENT)
// ============================================================================

type BillingEventKind =
  | 'CHECKOUT'
  | 'PAID'
  | 'SUBSCRIPTION_STATE'
  | 'CANCELLED'
  | 'PAYMENT_FAILED'
  | 'REFUNDED';

const EVENT_KINDS: Record<string, BillingEventKind> = {
  'checkout.session.completed': 'CHECKOUT',
  'checkout.session.async_payment_succeeded': 'CHECKOUT',
  'invoice.paid': 'PAID',
  'invoice.payment_succeeded': 'PAID',
  'subscription.activated': 'PAID',
  'subscription.charged': 'PAID',
  'payment.captured': 'PAID',
  'customer.subscription.created': 'SUBSCRIPTION_STATE',
  'customer.subscription.updated': 'SUBSCRIPTION_STATE',
  'customer.subscription.deleted': 'CANCELLED',
  'subscription.cancelled': 'CANCELLED',
  'subscription.completed': 'CANCELLED',
  'subscription.halted': 'CANCELLED',
  'invoice.payment_failed': 'PAYMENT_FAILED',
  'payment.failed': 'PAYMENT_FAILED',
  'charge.refunded': 'REFUNDED',
  'refund.processed': 'REFUNDED',
  'payment.refunded': 'REFUNDED',
};

/** Statuses that are not listed (incomplete, incomplete_expired) never had a successful payment. */
const STRIPE_STATUSES: Record<string, SubscriptionStatus> = {
  active: 'ACTIVE',
  trialing: 'ACTIVE',
  past_due: 'PAST_DUE',
  unpaid: 'PAST_DUE',
  paused: 'PAUSED',
  canceled: 'CANCELLED',
};

const DAY_MS = 24 * 60 * 60 * 1000;

const INTERVALS = ['MONTH', 'YEAR'] as const;
type Interval = (typeof INTERVALS)[number];

const intervalOf = (raw: string | undefined): Interval | undefined => INTERVALS.find((i) => i === raw);
const priceOf = (plan: { monthlyPriceCents: number; yearlyPriceCents: number }, interval: Interval) =>
  interval === 'YEAR' ? plan.yearlyPriceCents : plan.monthlyPriceCents;

interface VerifiedBillingEvent {
  provider: BillingProvider;
  externalEventId: string;
  payloadHash?: string;
  eventType: string;
  organizationId?: string;
  planCode?: string;
  interval?: Interval;
  externalSubId?: string;
  externalCustomerId?: string;
  amountCents?: number;
  currency?: string;
  externalPaymentId?: string;
  invoiceUrl?: string;
  periodEnd?: Date;
  /** Stripe's subscription status, on customer.subscription.* events */
  subscriptionStatus?: string;
  cancelAtPeriodEnd?: boolean;
  /** The checkout finished but the money has not arrived yet */
  paymentPending?: boolean;
  partialRefund?: boolean;
  payload: Record<string, unknown>;
}

function findBillingEvent(input: VerifiedBillingEvent) {
  return prisma.billingWebhookEvent.findFirst({
    where: {
      OR: [
        { externalEventId: input.externalEventId },
        ...(input.payloadHash ? [{ provider: input.provider, payloadHash: input.payloadHash }] : []),
      ],
    },
  });
}

async function processVerifiedBillingEvent(input: VerifiedBillingEvent) {
  // Persistently deduplicate replayed billing webhooks (by externalEventId OR signed body digest)
  const existing = await findBillingEvent(input);
  if (existing) return { duplicate: true, eventId: existing.id };

  // Resolve target organization via explicit metadata OR persisted externalSubId
  let organizationId = input.organizationId;
  if (!organizationId && input.externalSubId) {
    const matchedSub = await prisma.subscription.findUnique({
      where: { externalSubId: input.externalSubId },
      select: { organizationId: true },
    });
    organizationId = matchedSub?.organizationId;
  }
  const org = organizationId
    ? await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, subscription: true },
      })
    : null;
  const kind = input.paymentPending ? undefined : EVENT_KINDS[input.eventType];

  // Changing plan starts a new Stripe subscription, so the old one must stop charging. Done before
  // anything is saved: if it fails, Stripe sends this event again.
  const current = org?.subscription;
  if (
    kind === 'CHECKOUT' &&
    current?.provider === 'STRIPE' &&
    current.externalSubId &&
    input.externalSubId &&
    current.externalSubId !== input.externalSubId &&
    current.status !== 'CANCELLED'
  ) {
    await endStripeSubscription(current.externalSubId, { creditUnusedTime: true });
  }

  let eventId: string;
  try {
    // The event is recorded together with its effects, so a failed attempt can be retried.
    eventId = await prisma.$transaction(async (tx) => {
      const saved = await tx.billingWebhookEvent.create({
        data: {
          provider: input.provider,
          externalEventId: input.externalEventId,
          payloadHash: input.payloadHash ?? null,
          eventType: input.eventType,
          verified: true,
          payload: input.payload as Prisma.InputJsonValue,
          processedAt: new Date(),
        },
        select: { id: true },
      });
      if (org && kind) await applyBillingEvent(tx, org.id, kind, input);
      return saved.id;
    });
  } catch (err) {
    // Two identical webhooks raced; the other one did the work
    const concurrent =
      (err as { code?: string })?.code === 'P2002' ? await findBillingEvent(input) : null;
    if (concurrent) return { duplicate: true, eventId: concurrent.id };
    throw err;
  }

  if (org && (kind === 'PAID' || kind === 'CHECKOUT')) await resolveNotifications(`payment_${org.id}`);
  if (org && kind === 'PAYMENT_FAILED') {
    await notifyMembers({
      organizationId: org.id,
      workspaceId: null,
      permission: 'org:billing',
      type: 'PROBLEM',
      title: 'Your payment did not go through',
      body: 'Update your payment details within 7 days to keep your plan.',
      linkUrl: '/app/billing',
      dedupeKey: `payment_${org.id}`,
    });
  }
  return { duplicate: false, eventId };
}

async function applyBillingEvent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  kind: BillingEventKind,
  input: VerifiedBillingEvent
): Promise<void> {
  // Stripe sends several events at once; take them one at a time per organization.
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "organizationId" = ${organizationId}::uuid FOR UPDATE`;
  const sub = await tx.subscription.findUnique({ where: { organizationId }, include: { plan: true } });
  const plan = input.planCode ? await tx.plan.findUnique({ where: { code: input.planCode } }) : null;
  // About a subscription this organization has replaced, or has not switched to yet
  const otherSubscription = Boolean(
    sub?.externalSubId &&
      input.externalSubId &&
      sub.externalSubId !== input.externalSubId &&
      sub.status !== 'CANCELLED' &&
      kind !== 'CHECKOUT'
  );
  const audit = (action: string, resource = 'Subscription', details: Prisma.InputJsonObject = {}) =>
    tx.auditLog.create({
      data: {
        organizationId,
        action,
        resource,
        details: { provider: input.provider, eventType: input.eventType, ...details },
      },
    });

  // Checkout sessions carry the same money as the invoice that follows them; count it once.
  if (
    (kind === 'PAID' || kind === 'PAYMENT_FAILED') &&
    input.amountCents &&
    input.externalPaymentId
  ) {
    const paid = kind === 'PAID';
    const amounts = {
      organizationId,
      provider: input.provider,
      amountCents: input.amountCents,
      currency: input.currency ?? 'USD',
    };
    await tx.paymentTransaction.upsert({
      where: { externalPaymentId: input.externalPaymentId },
      update: paid ? { status: 'PAID', paidAt: new Date() } : { status: 'FAILED' },
      create: {
        ...amounts,
        externalPaymentId: input.externalPaymentId,
        status: paid ? 'PAID' : 'FAILED',
        paidAt: paid ? new Date() : null,
      },
    });
    if (paid) {
      const settled = {
        status: 'PAID',
        paidAt: new Date(),
        ...(input.invoiceUrl ? { invoiceUrl: input.invoiceUrl } : {}),
      };
      await tx.invoice.upsert({
        where: { externalInvoiceId: input.externalPaymentId },
        update: settled,
        create: { ...amounts, ...settled, externalInvoiceId: input.externalPaymentId },
      });
    }
  }

  if (kind === 'REFUNDED') {
    if (input.externalPaymentId && !input.partialRefund) {
      await tx.paymentTransaction.updateMany({
        where: { organizationId, externalPaymentId: input.externalPaymentId },
        data: { status: 'REFUNDED' },
      });
      await tx.invoice.updateMany({
        where: { organizationId, externalInvoiceId: input.externalPaymentId },
        data: { status: 'REFUNDED' },
      });
    }
    await audit('BILLING_PAYMENT_REFUNDED', 'PaymentTransaction', {
      externalPaymentId: input.externalPaymentId ?? null,
      partial: Boolean(input.partialRefund),
    });
    return;
  }

  if (kind === 'PAYMENT_FAILED') {
    // Only a paid plan falls behind. Later retries must not extend the 7 days.
    if (sub?.status === 'ACTIVE' && !otherSubscription) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'PAST_DUE', gracePeriodEndsAt: new Date(Date.now() + 7 * DAY_MS) },
      });
    }
    await audit('BILLING_PAYMENT_FAILED', 'Subscription', {
      externalPaymentId: input.externalPaymentId ?? null,
    });
    return;
  }

  if (otherSubscription) return;

  if (kind === 'CANCELLED') {
    await tx.subscription.updateMany({
      where: { organizationId },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    await audit('BILLING_SUBSCRIPTION_CANCELLED');
    return;
  }

  // A Razorpay order is one payment whose notes the browser can edit, so the amount must match.
  const expected = plan ?? sub?.plan;
  // Stripe names the interval in the subscription; a Razorpay payment without one is a monthly one.
  const interval =
    input.interval ?? (input.provider === 'STRIPE' ? intervalOf(sub?.billingInterval) : undefined) ?? 'MONTH';
  if (
    input.eventType === 'payment.captured' &&
    !input.externalSubId &&
    expected &&
    ((input.amountCents ?? 0) < priceOf(expected, interval) ||
      (input.currency ?? 'USD') !== expected.currency)
  ) {
    await audit('BILLING_PAYMENT_MISMATCH', 'PaymentTransaction', {
      planCode: expected.code,
      amountCents: input.amountCents ?? null,
      currency: input.currency ?? null,
      externalPaymentId: input.externalPaymentId ?? null,
    });
    return;
  }

  const ids = {
    provider: input.provider,
    ...(input.externalSubId ? { externalSubId: input.externalSubId } : {}),
    ...(input.externalCustomerId ? { externalCustomerId: input.externalCustomerId } : {}),
  };

  if (kind === 'SUBSCRIPTION_STATE') {
    const status = STRIPE_STATUSES[input.subscriptionStatus ?? ''];
    if (!sub || !status) return;
    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        ...ids,
        status,
        cancelledAt:
          status === 'CANCELLED' || input.cancelAtPeriodEnd ? (sub.cancelledAt ?? new Date()) : null,
        gracePeriodEndsAt:
          input.subscriptionStatus === 'unpaid'
            ? new Date()
            : status === 'PAST_DUE'
              ? sub.status === 'PAST_DUE' && sub.gracePeriodEndsAt
                ? sub.gracePeriodEndsAt
                : new Date(Date.now() + 7 * DAY_MS)
              : null,
        ...(input.periodEnd ? { currentPeriodEnd: input.periodEnd } : {}),
      },
    });
    await audit('BILLING_SUBSCRIPTION_UPDATED', 'Subscription', { status });
    return;
  }

  // PAID or CHECKOUT
  // One Razorpay payment buys 30 days or a year; paying again early adds them to the days that are left.
  const paidUntil =
    input.provider === 'RAZORPAY' &&
    sub?.provider === 'RAZORPAY' &&
    sub.status === 'ACTIVE' &&
    (!plan || plan.id === sub.planId)
      ? Math.max(Date.now(), sub.currentPeriodEnd.getTime())
      : Date.now();
  const renewsCredits = input.eventType !== 'payment.captured' || Boolean(plan);
  const activated = {
    ...ids,
    status: 'ACTIVE' as const,
    gracePeriodEndsAt: null,
    currentPeriodStart: new Date(),
    currentPeriodEnd: input.periodEnd ?? new Date(paidUntil + (interval === 'YEAR' ? 365 : 30) * DAY_MS),
    billingInterval: interval,
    ...(renewsCredits
      ? { creditsRenewAt: interval === 'YEAR' ? new Date(Date.now() + 30 * DAY_MS) : null }
      : {}),
  };
  if (sub) {
    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        ...activated,
        cancelledAt: null,
        ...(plan ? { planId: plan.id } : {}),
        ...(renewsCredits ? { creditsRemaining: (plan ?? sub.plan).monthlyAiCredits } : {}),
      },
    });
  } else if (plan) {
    await tx.subscription.create({
      data: { ...activated, organizationId, planId: plan.id, creditsRemaining: plan.monthlyAiCredits },
    });
  }
  // Paying ends a trial; it does not lift a suspension.
  await tx.organization.updateMany({
    where: { id: organizationId, status: { in: ['TRIAL', 'CANCELLED'] } },
    data: { status: 'ACTIVE' },
  });
  await audit('BILLING_SUBSCRIPTION_ACTIVATED', 'Subscription', { planCode: input.planCode ?? null });
}

const idOf = (ref: string | { id: string } | null | undefined): string | undefined =>
  typeof ref === 'string' ? ref : ref?.id;

const dateOf = (unixSeconds: number | null | undefined): Date | undefined =>
  unixSeconds ? new Date(unixSeconds * 1000) : undefined;

billingRouter.post('/webhooks/stripe', async (req: RawBodyRequest, res, next) => {
  try {
    const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!secret) {
      throw new AppError(
        503,
        'STRIPE_WEBHOOK_SECRET_MISSING',
        'STRIPE_WEBHOOK_SECRET must be configured in server environment before processing Stripe webhooks.'
      );
    }

    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string' || !sig.trim()) {
      throw new AppError(401, 'MISSING_STRIPE_SIGNATURE', 'Missing stripe-signature header');
    }

    const rawBuffer = req.rawBody;
    if (!rawBuffer || rawBuffer.length === 0) {
      throw new AppError(400, 'MISSING_RAW_BODY', 'Raw webhook request body is required for signature verification');
    }

    let event: Stripe.Event;
    try {
      event = stripeWebhookVerifier.webhooks.constructEvent(rawBuffer, sig, secret);
    } catch (err) {
      throw new AppError(
        401,
        'INVALID_STRIPE_SIGNATURE',
        err instanceof Error ? err.message : 'Invalid Stripe webhook signature'
      );
    }

    // Fields sit in different places depending on the API version set on the Stripe webhook.
    type Metadata = { organizationId?: string; planCode?: string; interval?: string };
    type Ref = string | { id: string } | null;
    const obj = (event.data?.object ?? {}) as unknown as {
      id?: string;
      customer?: Ref;
      subscription?: Ref;
      invoice?: Ref;
      payment_intent?: Ref;
      status?: string;
      payment_status?: string;
      cancel_at_period_end?: boolean;
      current_period_end?: number;
      items?: { data?: Array<{ current_period_end?: number }> };
      lines?: { data?: Array<{ period?: { end?: number } }> };
      amount_paid?: number;
      amount_due?: number;
      refunded?: boolean;
      hosted_invoice_url?: string | null;
      currency?: string;
      metadata?: Metadata | null;
      subscription_details?: { metadata?: Metadata | null } | null;
      parent?: { subscription_details?: { metadata?: Metadata | null; subscription?: Ref } | null } | null;
    };

    const invoiceParent = obj.parent?.subscription_details;
    const meta: Metadata = {
      ...invoiceParent?.metadata,
      ...obj.subscription_details?.metadata,
      ...obj.metadata,
    };
    const isSubscription = event.type.startsWith('customer.subscription.');
    let externalPaymentId = obj.id;
    if (event.type === 'charge.refunded') {
      const paymentIntent = idOf(obj.payment_intent);
      externalPaymentId =
        idOf(obj.invoice) ??
        (paymentIntent ? await findInvoiceOfPayment(paymentIntent) : undefined) ??
        obj.id;
    }
    // A refund names neither the organization nor the subscription, only the payment.
    const organizationId =
      meta.organizationId ??
      (event.type === 'charge.refunded' && externalPaymentId
        ? (
            await prisma.paymentTransaction.findUnique({
              where: { externalPaymentId },
              select: { organizationId: true },
            })
          )?.organizationId
        : undefined);

    const result = await processVerifiedBillingEvent({
      provider: 'STRIPE',
      externalEventId: event.id,
      eventType: event.type,
      organizationId,
      planCode: meta.planCode,
      interval: intervalOf(meta.interval),
      externalSubId: isSubscription ? obj.id : (idOf(obj.subscription) ?? idOf(invoiceParent?.subscription)),
      externalCustomerId: idOf(obj.customer),
      amountCents: event.type === 'invoice.payment_failed' ? obj.amount_due : obj.amount_paid,
      currency: obj.currency?.toUpperCase(),
      externalPaymentId,
      invoiceUrl: obj.hosted_invoice_url ?? undefined,
      periodEnd: dateOf(
        isSubscription
          ? (obj.items?.data?.[0]?.current_period_end ?? obj.current_period_end)
          : obj.lines?.data?.[0]?.period?.end
      ),
      subscriptionStatus: isSubscription ? obj.status : undefined,
      cancelAtPeriodEnd: obj.cancel_at_period_end,
      paymentPending: obj.payment_status === 'unpaid',
      partialRefund: obj.refunded === false,
      payload: event as unknown as Record<string, unknown>,
    });

    res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

billingRouter.post('/webhooks/razorpay', async (req: RawBodyRequest, res, next) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!secret) {
      throw new AppError(
        503,
        'RAZORPAY_WEBHOOK_SECRET_MISSING',
        'RAZORPAY_WEBHOOK_SECRET must be configured in server environment before processing Razorpay webhooks.'
      );
    }

    const sig = req.headers['x-razorpay-signature'];
    const rawBuffer = req.rawBody;
    if (!rawBuffer || rawBuffer.length === 0) {
      throw new AppError(400, 'MISSING_RAW_BODY', 'Raw webhook request body is required for signature verification');
    }

    if (typeof sig !== 'string' || !verifyRazorpaySignature(rawBuffer, sig, secret)) {
      throw new AppError(401, 'INVALID_RAZORPAY_SIGNATURE', 'Invalid Razorpay webhook signature');
    }

    const body = req.body as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            amount?: number;
            currency?: string;
            notes?: { organizationId?: string; planCode?: string; interval?: string };
          };
        };
        subscription?: {
          entity?: {
            id?: string;
            customer_id?: string;
            notes?: { organizationId?: string; planCode?: string; interval?: string };
          };
        };
      };
    };

    const paymentEntity = body.payload?.payment?.entity;
    const subEntity = body.payload?.subscription?.entity;
    const notes = paymentEntity?.notes ?? subEntity?.notes;
    // Bind Razorpay idempotency to the HMAC-verified raw body bytes so varying an unsigned
    // x-razorpay-event-id header cannot replay an already-processed payload.
    const payloadHash = crypto.createHash('sha256').update(rawBuffer).digest('hex');
    const eventId =
      (typeof req.headers['x-razorpay-event-id'] === 'string' &&
        req.headers['x-razorpay-event-id'].trim()) ||
      payloadHash;

    const result = await processVerifiedBillingEvent({
      provider: 'RAZORPAY',
      externalEventId: eventId,
      payloadHash,
      eventType: body.event ?? 'unknown',
      organizationId: notes?.organizationId,
      planCode: notes?.planCode,
      interval: intervalOf(notes?.interval),
      externalSubId: subEntity?.id,
      externalCustomerId: subEntity?.customer_id,
      amountCents: paymentEntity?.amount,
      currency: paymentEntity?.currency?.toUpperCase(),
      externalPaymentId: paymentEntity?.id,
      payload: req.body as Record<string, unknown>,
    });

    res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// AUTHENTICATED TENANT BILLING ENDPOINTS
// ============================================================================

billingRouter.use(requireAuth, requireTenantContext);

billingRouter.get('/plans', async (_req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { monthlyPriceCents: 'asc' },
    });
    res.json({ success: true, data: plans });
  } catch (err) {
    next(err);
  }
});

billingRouter.get(
  '/trial-status',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const trialStatus = await evaluateOrganizationTrial(req.tenant!.organizationId);
      res.json({
        success: true,
        data: {
          ...trialStatus,
          isOwner: req.tenant!.role === 'ORG_OWNER',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.get(
  '/subscription',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      await evaluateOrganizationTrial(req.tenant!.organizationId);
      const sub = await prisma.subscription.findUnique({
        where: { organizationId: req.tenant!.organizationId },
        include: { plan: true },
      });
      res.json({ success: true, data: sub });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.get(
  '/invoices',
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const invoices = await prisma.invoice.findMany({
        where: { organizationId: req.tenant!.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: invoices });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.get(
  '/payments',
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const payments = await prisma.paymentTransaction.findMany({
        where: { organizationId: req.tenant!.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: payments });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.post(
  '/checkout',
  rejectDuringImpersonation,
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          planCode: z.string().min(1),
          provider: z.enum(['STRIPE', 'RAZORPAY']).default('STRIPE'),
          interval: z.enum(INTERVALS).default('MONTH'),
        })
        .parse(req.body);

      const [plan, org] = await Promise.all([
        prisma.plan.findUnique({ where: { code: input.planCode } }),
        prisma.organization.findUniqueOrThrow({
          where: { id: req.tenant!.organizationId },
          select: { billingEmail: true, subscription: true },
        }),
      ]);
      if (!plan?.isActive) throw new NotFoundError('Plan');
      const { interval } = input;
      const price = priceOf(plan, interval);
      if (price <= 0) throw new AppError(422, 'PRICE_NOT_SET', 'This plan has no price for that period yet.');

      if (input.provider === 'STRIPE') {
        const sub = org.subscription;
        const subscribed =
          sub?.provider === 'STRIPE' && sub.externalSubId && sub.status !== 'CANCELLED' ? sub : null;
        if (subscribed?.planId === plan.id && subscribed.billingInterval === interval && !subscribed.cancelledAt) {
          throw new ConflictError('You are already on this plan.');
        }
        const metadata = { organizationId: req.tenant!.organizationId, planCode: plan.code, interval };
        const customer = sub?.provider === 'STRIPE' ? sub.externalCustomerId : null;
        const session = await callStripe((stripe) =>
          stripe.checkout.sessions.create({
            mode: 'subscription',
            success_url: `${env.APP_URL}/app/billing?status=success`,
            cancel_url: `${env.APP_URL}/app/billing?status=cancelled`,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: plan.currency.toLowerCase(),
                  product_data: { name: `Neqtra AI — ${plan.name}` },
                  unit_amount: price,
                  recurring: { interval: interval === 'YEAR' ? 'year' : 'month' },
                },
              },
            ],
            metadata,
            // Also on the subscription, so its renewals and cancellation name the organization
            subscription_data: { metadata },
            ...(customer
              ? { customer }
              : { customer_email: org.billingEmail ?? req.auth!.email }),
          })
        );
        if (!session.url) throw new AppError(502, 'STRIPE_REQUEST_FAILED', 'Stripe did not return a payment page.');
        res.json({
          success: true,
          data: {
            provider: 'STRIPE',
            planCode: plan.code,
            sessionId: session.id,
            checkoutUrl: session.url,
            status: 'CHECKOUT_SESSION_CREATED',
          },
        });
        return;
      }

      if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
        throw new AppError(
          422,
          'BILLING_PROVIDER_NOT_CONFIGURED',
          'RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not configured in server environment.'
        );
      }
      // Orders are placed in rupees: a dollar price would be charged as the same number of rupees.
      if (plan.currency !== 'INR') {
        throw new AppError(
          422,
          'CURRENCY_NOT_SUPPORTED',
          `Razorpay takes payments in INR and this plan is priced in ${plan.currency}. Pay with Stripe instead.`
        );
      }

      const authHeader = Buffer.from(
        `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
      ).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: price,
          currency: 'INR',
          receipt: `nq_${req.tenant!.organizationId.slice(0, 8)}_${Date.now()}`,
          notes: { organizationId: req.tenant!.organizationId, planCode: plan.code, interval },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!rzpRes.ok) {
        throw new AppError(502, 'RAZORPAY_ORDER_FAILED', `Razorpay HTTP ${rzpRes.status}`);
      }
      const order = (await rzpRes.json()) as { id: string; amount: number; currency: string };
      res.json({
        success: true,
        data: {
          provider: 'RAZORPAY',
          planCode: plan.code,
          orderId: order.id,
          // The public half of the key pair: the payment window needs it
          keyId: process.env.RAZORPAY_KEY_ID,
          amount: order.amount,
          currency: order.currency,
          status: 'ORDER_CREATED',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.get(
  '/entitlements',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const orgId = req.tenant!.organizationId;
      await evaluateOrganizationTrial(orgId);
      const [sub, members, workspaces, agents, workflows] = await Promise.all([
        prisma.subscription.findUnique({ where: { organizationId: orgId }, include: { plan: true } }),
        prisma.organizationMember.count({ where: { organizationId: orgId } }),
        prisma.workspace.count({ where: { organizationId: orgId, deletedAt: null } }),
        prisma.aIAgent.count({ where: { organizationId: orgId, deletedAt: null } }),
        prisma.workflow.count({ where: { organizationId: orgId } }),
      ]);
      res.json({
        success: true,
        data: {
          subscriptionStatus: sub?.status ?? 'NONE',
          planCode: sub?.plan.code ?? null,
          creditsRemaining: sub?.creditsRemaining ?? 0,
          limits: sub?.plan
            ? {
                maxUsers: sub.plan.maxUsers,
                maxWorkspaces: sub.plan.maxWorkspaces,
                maxAgents: sub.plan.maxAgents,
                maxWorkflows: sub.plan.maxActiveWorkflows,
                monthlyAiCredits: sub.plan.monthlyAiCredits,
              }
            : null,
          usage: { members, workspaces, agents, workflows },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/** Stripe's own page for changing the card, seeing receipts, and undoing a cancellation. */
billingRouter.post(
  '/portal',
  rejectDuringImpersonation,
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const sub = await prisma.subscription.findUnique({
        where: { organizationId: req.tenant!.organizationId },
        select: { provider: true, externalCustomerId: true },
      });
      const customer = sub?.provider === 'STRIPE' ? sub.externalCustomerId : null;
      if (!customer) throw new ConflictError('There are no payment details yet. Choose a plan first.');
      const session = await callStripe((stripe) =>
        stripe.billingPortal.sessions.create({ customer, return_url: `${env.APP_URL}/app/billing` })
      );
      res.json({ success: true, data: { url: session.url } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Stops future charges. A paid plan keeps working until the end of the period already paid for;
 * Stripe's customer.subscription.deleted event then ends it here.
 */
billingRouter.post(
  '/cancel',
  rejectDuringImpersonation,
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const sub = await prisma.subscription.findUnique({
        where: { organizationId: req.tenant!.organizationId },
      });
      if (!sub) throw new NotFoundError('Subscription');

      const { externalSubId } = sub;
      const paidWithStripe = sub.provider === 'STRIPE' && externalSubId && sub.status !== 'CANCELLED';
      const atPeriodEnd =
        sub.status === 'ACTIVE' && Boolean(paidWithStripe || sub.provider === 'RAZORPAY');
      if (atPeriodEnd && paidWithStripe) {
        await callStripe((stripe) =>
          stripe.subscriptions.update(externalSubId!, { cancel_at_period_end: true })
        );
      } else if (paidWithStripe) {
        await endStripeSubscription(externalSubId, { creditUnusedTime: false });
      }

      const updated = await prisma.subscription.update({
        where: { id: sub.id },
        data: { cancelledAt: new Date(), ...(atPeriodEnd ? {} : { status: 'CANCELLED' }) },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          action: 'SUBSCRIPTION_CANCELLED',
          resource: 'Subscription',
          resourceId: sub.id,
          details: { atPeriodEnd },
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
