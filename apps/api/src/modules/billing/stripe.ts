import Stripe from 'stripe';
import { AppError } from '@neqtra/shared';
import { logger } from '../../lib/logger.js';

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    throw new AppError(
      422,
      'BILLING_PROVIDER_NOT_CONFIGURED',
      'STRIPE_SECRET_KEY is not configured in server environment. Paid subscriptions cannot be activated without verified Stripe credentials.'
    );
  }
  return new Stripe(key, {
    timeout: 15_000,
    maxNetworkRetries: 1,
    httpClient: Stripe.createFetchHttpClient((...args) => fetch(...args)),
  });
}

/** Runs one Stripe call. Stripe's own error text goes to the log, not to the customer. */
export async function callStripe<T>(run: (stripe: Stripe) => Promise<T>): Promise<T> {
  const stripe = stripeClient();
  try {
    return await run(stripe);
  } catch (err) {
    const { code, type, statusCode, requestId } = err as Stripe.errors.StripeError;
    logger.error({ code, type, statusCode, requestId }, 'Stripe request failed');
    throw new AppError(502, 'STRIPE_REQUEST_FAILED', 'Stripe could not complete this. Try again in a moment.', {
      stripeCode: code ?? null,
    });
  }
}

/** Ends a Stripe subscription now. One that Stripe no longer has counts as ended. */
export async function endStripeSubscription(
  subscriptionId: string,
  options: { creditUnusedTime: boolean }
): Promise<void> {
  try {
    await callStripe((stripe) =>
      stripe.subscriptions.cancel(subscriptionId, {
        prorate: options.creditUnusedTime,
        invoice_now: options.creditUnusedTime,
      })
    );
  } catch (err) {
    const details = err instanceof AppError ? (err.details as { stripeCode?: string } | undefined) : undefined;
    if (details?.stripeCode !== 'resource_missing') throw err;
  }
}

/** The invoice a refunded payment belongs to. Charges no longer name their invoice themselves. */
export async function findInvoiceOfPayment(paymentIntentId: string): Promise<string | undefined> {
  const payments = await callStripe((stripe) =>
    stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent: paymentIntentId },
      limit: 1,
    })
  );
  const invoice = payments.data[0]?.invoice;
  return typeof invoice === 'string' ? invoice : invoice?.id;
}
