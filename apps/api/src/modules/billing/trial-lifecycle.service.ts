import { prisma, type Subscription } from '@neqtra/database';
import { logger } from '../../lib/logger.js';
import { env } from '../../config/env.js';
import { notifyMembers } from '../notifications/notify.js';

export type TrialAlertKind =
  | 'TRIAL_ENDING_3D'
  | 'TRIAL_ENDING_1D'
  | 'TRIAL_EXPIRED'
  | 'CREDITS_DEPLETED';

export interface TrialStatusDTO {
  status: string;
  planCode: string | null;
  planName: string | null;
  isTrial: boolean;
  trialEndsAt: string | null;
  daysRemaining: number | null;
  creditsRemaining: number;
  monthlyAiCredits: number;
  trialExpired: boolean;
  creditsDepleted: boolean;
  requiresPayment: boolean;
  alertSeverity: 'none' | 'warning' | 'critical';
  alertKind: TrialAlertKind | null;
  alertTitle: string | null;
  alertMessage: string | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Dispatches a billing alert email to an Organization Owner.
 * Uses Resend or SendGrid if configured in env; otherwise records structured log transport.
 */
async function dispatchOwnerEmail(params: {
  to: string;
  ownerName: string;
  orgName: string;
  subject: string;
  headline: string;
  body: string;
  ctaUrl: string;
  ctaLabel: string;
}): Promise<{ delivered: boolean; provider: 'resend' | 'sendgrid' | 'log' }> {
  const fromAddress = process.env.BILLING_ALERT_FROM_EMAIL || process.env.EMAIL_FROM || 'billing@neqtra.ai';
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0f172a;">
      <div style="background: #0a0f14; color: #ffffff; padding: 20px 24px; border-radius: 14px 14px 0 0;">
        <p style="margin: 0; font-size: 13px; color: #34d399; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;">Neqtra AI Billing Alert</p>
        <h2 style="margin: 8px 0 0; font-size: 20px; line-height: 1.3;">${params.headline}</h2>
      </div>
      <div style="border: 1px solid #e2e8f0; border-top: 0; border-radius: 0 0 14px 14px; padding: 24px; background: #ffffff;">
        <p style="margin: 0 0 12px; font-size: 14px;">Hi ${params.ownerName || 'there'},</p>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #334155;">${params.body}</p>
        <a href="${params.ctaUrl}" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 11px 20px; border-radius: 10px;">
          ${params.ctaLabel}
        </a>
        <p style="margin: 20px 0 0; font-size: 12px; color: #64748b;">
          Organization: <strong>${params.orgName}</strong> · This alert is sent exclusively to Organization Owners.
        </p>
      </div>
    </div>
  `;

  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [params.to],
          subject: params.subject,
          html,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return { delivered: true, provider: 'resend' };
      logger.warn({ status: res.status, to: params.to }, 'Resend billing alert email returned non-OK');
    } catch (err) {
      logger.error({ err, to: params.to }, 'Failed sending billing alert via Resend');
    }
  }

  if (process.env.SENDGRID_API_KEY) {
    try {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to }] }],
          from: { email: fromAddress, name: 'Neqtra AI Billing' },
          subject: params.subject,
          content: [{ type: 'text/html', value: html }],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return { delivered: true, provider: 'sendgrid' };
      logger.warn({ status: res.status, to: params.to }, 'SendGrid billing alert email returned non-OK');
    } catch (err) {
      logger.error({ err, to: params.to }, 'Failed sending billing alert via SendGrid');
    }
  }

  logger.info(
    {
      to: params.to,
      orgName: params.orgName,
      subject: params.subject,
      ctaUrl: params.ctaUrl,
    },
    'Owner billing alert email queued (log transport; configure RESEND_API_KEY or SENDGRID_API_KEY for SMTP/API delivery)'
  );
  return { delivered: true, provider: 'log' };
}

/**
 * Sends a deduplicated email + in-app notification strictly to the Organization Owners (`ORG_OWNER`).
 */
export async function sendOwnerBillingAlert(params: {
  organizationId: string;
  orgName: string;
  kind: TrialAlertKind;
  dedupeKey: string;
  title: string;
  body: string;
}): Promise<void> {
  try {
    // 1. Check dedupe in AuditLog so we never spam the owner with duplicate emails for the same milestone
    const alreadySent = await prisma.auditLog.findFirst({
      where: {
        organizationId: params.organizationId,
        action: 'OWNER_BILLING_ALERT_SENT',
        resourceId: params.dedupeKey,
      },
      select: { id: true },
    });
    if (alreadySent) return;

    // 2. Fetch ONLY Organization Owners (ORG_OWNER)
    const owners = await prisma.organizationMember.findMany({
      where: {
        organizationId: params.organizationId,
        role: 'ORG_OWNER',
        user: { deletedAt: null },
      },
      include: {
        user: { select: { id: true, email: true, fullName: true } },
      },
    });
    if (owners.length === 0) return;

    const ownerUserIds = owners.map((o) => o.user.id);
    const billingUrl = `${env.APP_URL.replace(/\/$/, '')}/app/billing`;

    // 3. In-app + push notification strictly to ORG_OWNER users
    await notifyMembers({
      organizationId: params.organizationId,
      workspaceId: null,
      type: 'PROBLEM',
      title: params.title,
      body: params.body,
      linkUrl: '/app/billing',
      dedupeKey: params.dedupeKey,
      userIds: ownerUserIds,
    });

    // 4. Send email to each ORG_OWNER
    const results = await Promise.all(
      owners.map((o) =>
        dispatchOwnerEmail({
          to: o.user.email,
          ownerName: o.user.fullName,
          orgName: params.orgName,
          subject: `[Neqtra AI] ${params.title}`,
          headline: params.title,
          body: params.body,
          ctaUrl: billingUrl,
          ctaLabel: 'Upgrade & Pay for a Plan',
        })
      )
    );

    // 5. Audit record (also serves as durable email deduplication lock)
    await prisma.auditLog.create({
      data: {
        organizationId: params.organizationId,
        action: 'OWNER_BILLING_ALERT_SENT',
        resource: 'Subscription',
        resourceId: params.dedupeKey,
        details: {
          kind: params.kind,
          recipients: owners.map((o) => o.user.email),
          providers: results.map((r) => r.provider),
        },
      },
    });
  } catch (err) {
    logger.error({ err, organizationId: params.organizationId, kind: params.kind }, 'Failed sending owner billing alert');
  }
}

/** Whether the plan may be used now. A failed payment has a grace period, and an admin can give one. */
export function planIsActive(sub: Pick<Subscription, 'status' | 'currentPeriodEnd' | 'gracePeriodEndsAt'>): boolean {
  const now = new Date();
  if (sub.status === 'ACTIVE') return true;
  if (sub.status === 'TRIALING') return sub.currentPeriodEnd > now;
  return (
    (sub.status === 'PAST_DUE' || sub.status === 'GRACE_PERIOD') &&
    (!sub.gracePeriodEndsAt || sub.gracePeriodEndsAt > now)
  );
}

/**
 * Evaluates an organization's 14-day free trial and AI credit balance:
 * - After 14 days (`now >= currentPeriodEnd` while `TRIALING`): transitions to `PAST_DUE`,
 *   clamps `creditsRemaining` to `0`, and sends email + in-app alert to ORG_OWNER.
 * - When free credits hit `0`: flags payment required and alerts ORG_OWNER.
 * - When <= 3 days remain in trial: alerts ORG_OWNER once per milestone (3d, 1d).
 */
export async function evaluateOrganizationTrial(organizationId: string): Promise<TrialStatusDTO> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      subscription: {
        include: {
          plan: { select: { code: true, name: true, monthlyAiCredits: true } },
        },
      },
    },
  });

  const sub = org?.subscription;
  if (!org || !sub) {
    return {
      status: 'NONE',
      planCode: null,
      planName: null,
      isTrial: false,
      trialEndsAt: null,
      daysRemaining: null,
      creditsRemaining: 0,
      monthlyAiCredits: 0,
      trialExpired: true,
      creditsDepleted: true,
      requiresPayment: true,
      alertSeverity: 'critical',
      alertKind: 'TRIAL_EXPIRED',
      alertTitle: 'Subscription Required',
      alertMessage: 'Please select and pay for a plan to activate AI agents and workspace automation.',
    };
  }

  const now = new Date();
  let status = sub.status;
  let creditsRemaining = sub.creditsRemaining;
  let gracePeriodEndsAt = sub.gracePeriodEndsAt;
  const trialEndsAt = sub.currentPeriodEnd;
  const periodKey = trialEndsAt.toISOString().slice(0, 10);

  // 1. Enforce 14-day free trial expiration: set status to PAST_DUE and zero out free credits
  if (status === 'TRIALING' && now >= trialEndsAt) {
    const updated = await prisma.subscription.updateMany({
      where: { id: sub.id, status: 'TRIALING' },
      data: {
        status: 'PAST_DUE',
        creditsRemaining: 0,
        gracePeriodEndsAt: now,
      },
    });
    status = 'PAST_DUE';
    creditsRemaining = 0;

    if (updated.count > 0) {
      await prisma.auditLog.create({
        data: {
          organizationId,
          action: 'TRIAL_EXPIRED_ENFORCED',
          resource: 'Subscription',
          resourceId: sub.id,
          details: { previousCredits: sub.creditsRemaining, trialEndsAt: trialEndsAt.toISOString() },
        },
      });
    }

    await sendOwnerBillingAlert({
      organizationId,
      orgName: org.name,
      kind: 'TRIAL_EXPIRED',
      dedupeKey: `trial-expired:${organizationId}:${periodKey}`,
      title: 'Your free trial has ended',
      body: `Your free trial for ${org.name} has expired and remaining free credits have been reset to 0. Please choose and pay for a plan to continue running AI agents and inbox automation.`,
    });
  }

  // Razorpay takes one payment at a time, so nothing else ends the period that it paid for.
  if (status === 'ACTIVE' && sub.provider === 'RAZORPAY' && !sub.externalSubId && now >= sub.currentPeriodEnd) {
    status = sub.cancelledAt ? 'CANCELLED' : 'PAST_DUE';
    gracePeriodEndsAt = sub.cancelledAt ? null : new Date(sub.currentPeriodEnd.getTime() + 7 * MS_PER_DAY);
    const ended = await prisma.subscription.updateMany({
      where: { id: sub.id, status: 'ACTIVE', currentPeriodEnd: sub.currentPeriodEnd },
      data: { status, gracePeriodEndsAt },
    });
    if (ended.count > 0 && !sub.cancelledAt) {
      await sendOwnerBillingAlert({
        organizationId,
        orgName: org.name,
        kind: 'TRIAL_EXPIRED',
        dedupeKey: `period-ended:${organizationId}:${periodKey}`,
        title: 'Your plan needs a new payment',
        body: `The time you paid for on ${org.name} has ended. Pay again within 7 days to keep your AI agents running.`,
      });
    }
  }

  const isTrial = status === 'TRIALING';
  const daysRemaining = isTrial
    ? Math.max(0, Math.ceil((trialEndsAt.getTime() - now.getTime()) / MS_PER_DAY))
    : null;
  // After a failed payment a paid plan keeps working for a few days (see reserveAICreditsAndBudget).
  const inGracePeriod =
    status === 'PAST_DUE' && Boolean(gracePeriodEndsAt && gracePeriodEndsAt > now);
  const trialExpired =
    (status === 'PAST_DUE' && !inGracePeriod) || status === 'CANCELLED' || status === 'PAUSED';
  const hadPaidPlan = Boolean(sub.externalSubId) || sub.provider === 'RAZORPAY';
  const creditsDepleted = creditsRemaining <= 0;
  const requiresPayment = trialExpired || creditsDepleted;

  // 2. Alert Owner when free credits hit 0 (even before day 14)
  if (creditsDepleted && !trialExpired) {
    await sendOwnerBillingAlert({
      organizationId,
      orgName: org.name,
      kind: 'CREDITS_DEPLETED',
      dedupeKey: `credits-zero:${organizationId}:${periodKey}`,
      title: 'Your free AI credits have reached 0',
      body: `All AI credits for ${org.name} have been used (0 remaining). Upgrade and pay for a plan to restore AI replies, lead qualification, and meeting booking.`,
    });
  } else if (isTrial && daysRemaining !== null && daysRemaining <= 3) {
    const milestone: TrialAlertKind = daysRemaining <= 1 ? 'TRIAL_ENDING_1D' : 'TRIAL_ENDING_3D';
    await sendOwnerBillingAlert({
      organizationId,
      orgName: org.name,
      kind: milestone,
      dedupeKey: `${milestone.toLowerCase()}:${organizationId}:${periodKey}`,
      title:
        daysRemaining <= 1
          ? 'Your free trial ends in 24 hours'
          : `Your free trial ends in ${daysRemaining} days`,
      body: `Your free trial for ${org.name} ends on ${trialEndsAt.toLocaleDateString()}. Upgrade to a paid plan before your trial expires to avoid any interruption and keep your AI credits active.`,
    });
  }

  let alertSeverity: 'none' | 'warning' | 'critical' = 'none';
  let alertKind: TrialAlertKind | null = null;
  let alertTitle: string | null = null;
  let alertMessage: string | null = null;

  if (trialExpired) {
    alertSeverity = 'critical';
    alertKind = 'TRIAL_EXPIRED';
    alertTitle = hadPaidPlan ? 'Your plan has ended' : 'Your free trial has ended';
    alertMessage = hadPaidPlan
      ? 'Choose and pay for a plan to resume AI agents and workspace automation.'
      : 'Your free trial has expired and free credits have been reset to 0. Choose and pay for a plan to resume AI agents and workspace automation.';
  } else if (creditsDepleted) {
    alertSeverity = 'critical';
    alertKind = 'CREDITS_DEPLETED';
    alertTitle = '0 AI credits remaining';
    alertMessage =
      'You have used all available free AI credits. Upgrade and pay for a plan to continue generating AI replies and automating conversations.';
  } else if (isTrial && daysRemaining !== null && daysRemaining <= 3) {
    alertSeverity = 'warning';
    alertKind = daysRemaining <= 1 ? 'TRIAL_ENDING_1D' : 'TRIAL_ENDING_3D';
    alertTitle =
      daysRemaining <= 1
        ? 'Your free trial ends tomorrow'
        : `Your free trial ends in ${daysRemaining} days`;
    alertMessage = `Upgrade to a paid plan before ${trialEndsAt.toLocaleDateString()} so your AI agents keep running without interruption.`;
  }

  return {
    status,
    planCode: sub.plan?.code ?? null,
    planName: sub.plan?.name ?? null,
    isTrial,
    trialEndsAt: trialEndsAt.toISOString(),
    daysRemaining,
    creditsRemaining,
    monthlyAiCredits: sub.plan?.monthlyAiCredits ?? 0,
    trialExpired,
    creditsDepleted,
    requiresPayment,
    alertSeverity,
    alertKind,
    alertTitle,
    alertMessage,
  };
}

/** Yearly plans are paid once a year, but their AI credits are a monthly amount. */
export async function renewYearlyPlanCredits(now = new Date()): Promise<number> {
  const due = await prisma.subscription.findMany({
    where: {
      billingInterval: 'YEAR',
      status: 'ACTIVE',
      creditsRenewAt: { lte: now },
      currentPeriodEnd: { gt: now },
    },
    include: { plan: { select: { monthlyAiCredits: true } } },
  });
  let renewed = 0;
  for (const sub of due) {
    let next = sub.creditsRenewAt!.getTime();
    while (next <= now.getTime()) next += 30 * MS_PER_DAY;
    const { count } = await prisma.subscription.updateMany({
      where: { id: sub.id, creditsRenewAt: sub.creditsRenewAt },
      data: { creditsRemaining: sub.plan.monthlyAiCredits, creditsRenewAt: new Date(next) },
    });
    renewed += count;
  }
  return renewed;
}

let lastSweepAt = 0;

/**
 * Periodic sweep invoked by the worker scheduler (throttled to every 15 minutes)
 * to automatically expire ended 14-day trials, zero free credits, and email ORG_OWNERs.
 */
export async function runTrialExpirationSweep(): Promise<number> {
  const now = Date.now();
  if (now - lastSweepAt < 15 * 60 * 1000) return 0;
  lastSweepAt = now;
  await renewYearlyPlanCredits(new Date(now));

  try {
    const threshold = new Date(now + 3 * MS_PER_DAY);
    const candidates = await prisma.subscription.findMany({
      where: {
        OR: [
          { status: 'TRIALING', currentPeriodEnd: { lte: threshold } },
          { status: 'TRIALING', creditsRemaining: { lte: 0 } },
          { status: 'ACTIVE', provider: 'RAZORPAY', externalSubId: null, currentPeriodEnd: { lte: new Date(now) } },
        ],
        organization: { deletedAt: null },
      },
      select: { organizationId: true },
      // The longest overdue first, so trials that merely ran out of credits never crowd them out
      orderBy: { currentPeriodEnd: 'asc' },
      take: 100,
    });

    for (const c of candidates) {
      await evaluateOrganizationTrial(c.organizationId);
    }
    return candidates.length;
  } catch (err) {
    logger.error({ err }, 'Trial expiration sweep failed');
    return 0;
  }
}
