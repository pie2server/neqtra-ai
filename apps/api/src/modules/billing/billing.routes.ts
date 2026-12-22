import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import Stripe from 'stripe';
import { z } from 'zod';
import { prisma, type BillingProvider, type Prisma } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { notifyMembers, resolveNotifications } from '../notifications/notify.js';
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

async function processVerifiedBillingEvent(input: {
  provider: BillingProvider;
  externalEventId: string;
  payloadHash?: string;
  eventType: string;
  organizationId?: string;
  planCode?: string;
  externalSubId?: string;
  externalCustomerId?: string;
  amountCents?: number;
  currency?: string;
  externalPaymentId?: string;
  payload: Record<string, unknown>;
}) {
  // Persistently deduplicate replayed billing webhooks (by externalEventId OR signed body digest)
  const existing = await prisma.billingWebhookEvent.findFirst({
    where: {
      OR: [
        { externalEventId: input.externalEventId },
        ...(input.payloadHash ? [{ provider: input.provider, payloadHash: input.payloadHash }] : []),
      ],
    },
  });
  if (existing) {
    return { duplicate: true, eventId: existing.id };
  }

  let savedEvent;
  try {
    savedEvent = await prisma.billingWebhookEvent.create({
      data: {
        provider: input.provider,
        externalEventId: input.externalEventId,
        payloadHash: input.payloadHash ?? null,
        eventType: input.eventType,
        verified: true,
        payload: input.payload as Prisma.InputJsonValue,
        processedAt: new Date(),
      },
    });
  } catch (err) {
    // Handle unique violation if two identical webhooks race concurrently
    if ((err as { code?: string })?.code === 'P2002') {
      const concurrent = await prisma.billingWebhookEvent.findFirst({
        where: {
          OR: [
            { externalEventId: input.externalEventId },
            ...(input.payloadHash ? [{ provider: input.provider, payloadHash: input.payloadHash }] : []),
          ],
        },
      });
      if (concurrent) return { duplicate: true, eventId: concurrent.id };
    }
    throw err;
  }

  // Resolve target organization via explicit metadata OR persisted externalSubId
  let resolvedOrgId = input.organizationId;
  if (!resolvedOrgId && input.externalSubId) {
    const matchedSub = await prisma.subscription.findUnique({
      where: { externalSubId: input.externalSubId },
      select: { organizationId: true },
    });
    resolvedOrgId = matchedSub?.organizationId;
  }

  if (resolvedOrgId) {
    const org = await prisma.organization.findUnique({ where: { id: resolvedOrgId } });
    if (org) {
      if (
        input.eventType === 'invoice.paid' ||
        input.eventType === 'invoice.payment_succeeded' ||
        input.eventType === 'checkout.session.completed' ||
        input.eventType === 'subscription.activated' ||
        input.eventType === 'subscription.charged' ||
        input.eventType === 'payment.captured' ||
        input.eventType === 'customer.subscription.created' ||
        input.eventType === 'customer.subscription.updated'
      ) {
        const targetPlan = input.planCode
          ? await prisma.plan.findUnique({ where: { code: input.planCode } })
          : null;

        await prisma.$transaction(async (tx) => {
          const existingSub = await tx.subscription.findUnique({
            where: { organizationId: org.id },
            include: { plan: true },
          });
          if (existingSub) {
            const creditsReset =
              targetPlan?.monthlyAiCredits ??
              (input.eventType === 'invoice.paid' ||
              input.eventType === 'invoice.payment_succeeded' ||
              input.eventType === 'subscription.charged'
                ? existingSub.plan.monthlyAiCredits
                : undefined);

            await tx.subscription.update({
              where: { id: existingSub.id },
              data: {
                status: 'ACTIVE',
                provider: input.provider,
                cancelledAt: null,
                gracePeriodEndsAt: null,
                ...(input.externalSubId ? { externalSubId: input.externalSubId } : {}),
                ...(input.externalCustomerId ? { externalCustomerId: input.externalCustomerId } : {}),
                ...(targetPlan ? { planId: targetPlan.id } : {}),
                ...(typeof creditsReset === 'number' ? { creditsRemaining: creditsReset } : {}),
                currentPeriodStart: new Date(),
                currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
              },
            });
          }
          await tx.organization.update({
            where: { id: org.id },
            data: { status: 'ACTIVE' },
          });

          if (input.amountCents && input.externalPaymentId) {
            await tx.paymentTransaction.upsert({
              where: { externalPaymentId: input.externalPaymentId },
              update: { status: 'PAID', paidAt: new Date() },
              create: {
                organizationId: org.id,
                provider: input.provider,
                externalPaymentId: input.externalPaymentId,
                amountCents: input.amountCents,
                currency: input.currency ?? 'USD',
                status: 'PAID',
                paidAt: new Date(),
              },
            });
            await tx.invoice.upsert({
              where: { externalInvoiceId: input.externalPaymentId },
              update: { status: 'PAID', paidAt: new Date() },
              create: {
                organizationId: org.id,
                provider: input.provider,
                externalInvoiceId: input.externalPaymentId,
                amountCents: input.amountCents,
                currency: input.currency ?? 'USD',
                status: 'PAID',
                paidAt: new Date(),
              },
            });
          }

          await tx.auditLog.create({
            data: {
              organizationId: org.id,
              action: 'BILLING_SUBSCRIPTION_ACTIVATED',
              resource: 'Subscription',
              details: {
                provider: input.provider,
                eventType: input.eventType,
                planCode: input.planCode ?? null,
              },
            },
          });
        });
        await resolveNotifications(`payment_${org.id}`);
      } else if (
        input.eventType === 'customer.subscription.deleted' ||
        input.eventType === 'subscription.cancelled' ||
        input.eventType === 'subscription.completed' ||
        input.eventType === 'subscription.halted'
      ) {
        await prisma.$transaction(async (tx) => {
          await tx.subscription.updateMany({
            where: { organizationId: org.id },
            data: {
              status: 'CANCELLED',
              cancelledAt: new Date(),
            },
          });
          await tx.auditLog.create({
            data: {
              organizationId: org.id,
              action: 'BILLING_SUBSCRIPTION_CANCELLED',
              resource: 'Subscription',
              details: { provider: input.provider, eventType: input.eventType },
            },
          });
        });
      } else if (
        input.eventType === 'invoice.payment_failed' ||
        input.eventType === 'payment.failed'
      ) {
        await prisma.$transaction(async (tx) => {
          await tx.subscription.updateMany({
            where: { organizationId: org.id },
            data: {
              status: 'PAST_DUE',
              gracePeriodEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
          });
          if (input.amountCents && input.externalPaymentId) {
            await tx.paymentTransaction.upsert({
              where: { externalPaymentId: input.externalPaymentId },
              update: { status: 'FAILED' },
              create: {
                organizationId: org.id,
                provider: input.provider,
                externalPaymentId: input.externalPaymentId,
                amountCents: input.amountCents,
                currency: input.currency ?? 'USD',
                status: 'FAILED',
              },
            });
          }
          await tx.auditLog.create({
            data: {
              organizationId: org.id,
              action: 'BILLING_PAYMENT_FAILED',
              resource: 'Subscription',
              details: {
                provider: input.provider,
                eventType: input.eventType,
                externalPaymentId: input.externalPaymentId ?? null,
              },
            },
          });
        });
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
      } else if (
        input.eventType === 'charge.refunded' ||
        input.eventType === 'refund.processed' ||
        input.eventType === 'payment.refunded'
      ) {
        await prisma.$transaction(async (tx) => {
          if (input.externalPaymentId) {
            await tx.paymentTransaction.updateMany({
              where: { organizationId: org.id, externalPaymentId: input.externalPaymentId },
              data: { status: 'REFUNDED' },
            });
            await tx.invoice.updateMany({
              where: { organizationId: org.id, externalInvoiceId: input.externalPaymentId },
              data: { status: 'REFUNDED' },
            });
          }
          await tx.auditLog.create({
            data: {
              organizationId: org.id,
              action: 'BILLING_PAYMENT_REFUNDED',
              resource: 'PaymentTransaction',
              details: {
                provider: input.provider,
                eventType: input.eventType,
                externalPaymentId: input.externalPaymentId ?? null,
              },
            },
          });
        });
      }
    }
  }

  return { duplicate: false, eventId: savedEvent.id };
}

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

    const obj = (event.data?.object ?? {}) as unknown as {
      id?: string;
      customer?: string;
      subscription?: string;
      amount_paid?: number;
      amount_total?: number;
      currency?: string;
      metadata?: { organizationId?: string; planCode?: string };
      subscription_details?: { metadata?: { organizationId?: string; planCode?: string } };
    };

    const meta = obj.metadata ?? obj.subscription_details?.metadata;
    const externalSubId =
      event.type.startsWith('customer.subscription.') ? obj.id : obj.subscription;

    const result = await processVerifiedBillingEvent({
      provider: 'STRIPE',
      externalEventId: event.id,
      eventType: event.type,
      organizationId: meta?.organizationId,
      planCode: meta?.planCode,
      externalSubId,
      externalCustomerId: typeof obj.customer === 'string' ? obj.customer : undefined,
      amountCents: obj.amount_paid ?? obj.amount_total,
      currency: obj.currency?.toUpperCase(),
      externalPaymentId: obj.id,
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
            notes?: { organizationId?: string; planCode?: string };
          };
        };
        subscription?: {
          entity?: {
            id?: string;
            customer_id?: string;
            notes?: { organizationId?: string; planCode?: string };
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
        })
        .parse(req.body);

      const plan = await prisma.plan.findUnique({ where: { code: input.planCode } });
      if (!plan) throw new NotFoundError('Plan');

      if (input.provider === 'STRIPE' && !process.env.STRIPE_SECRET_KEY) {
        throw new AppError(
          422,
          'BILLING_PROVIDER_NOT_CONFIGURED',
          'STRIPE_SECRET_KEY is not configured in server environment. Paid subscriptions cannot be activated without verified Stripe credentials.'
        );
      }
      if (
        input.provider === 'RAZORPAY' &&
        (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)
      ) {
        throw new AppError(
          422,
          'BILLING_PROVIDER_NOT_CONFIGURED',
          'RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not configured in server environment.'
        );
      }

      if (input.provider === 'STRIPE' && process.env.STRIPE_SECRET_KEY) {
        const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            mode: 'subscription',
            success_url: `${process.env.APP_URL || 'http://localhost:5173'}/app/billing?status=success`,
            cancel_url: `${process.env.APP_URL || 'http://localhost:5173'}/app/billing?status=cancelled`,
            'line_items[0][price_data][currency]': 'usd',
            'line_items[0][price_data][product_data][name]': `Neqtra AI — ${plan.name}`,
            'line_items[0][price_data][unit_amount]': String(plan.monthlyPriceCents),
            'line_items[0][price_data][recurring][interval]': 'month',
            'line_items[0][quantity]': '1',
            'metadata[organizationId]': req.tenant!.organizationId,
            'metadata[planCode]': plan.code,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!stripeRes.ok) {
          throw new AppError(502, 'STRIPE_CHECKOUT_FAILED', `Stripe HTTP ${stripeRes.status}`);
        }
        const session = (await stripeRes.json()) as { id: string; url: string };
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
          amount: plan.monthlyPriceCents,
          currency: 'INR',
          receipt: `nq_${req.tenant!.organizationId.slice(0, 8)}_${Date.now()}`,
          notes: { organizationId: req.tenant!.organizationId, planCode: plan.code },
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

billingRouter.post(
  '/cancel',
  requirePermission('org:billing'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const sub = await prisma.subscription.findUnique({
        where: { organizationId: req.tenant!.organizationId },
      });
      if (!sub) throw new NotFoundError('Subscription');

      const updated = await prisma.subscription.update({
        where: { id: sub.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          action: 'SUBSCRIPTION_CANCELLED',
          resource: 'Subscription',
          resourceId: sub.id,
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
