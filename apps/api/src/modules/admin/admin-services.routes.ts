import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { OAUTH_PROVIDERS } from '@neqtra/integrations';
import { AppError, NotFoundError, ValidationError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { clearSignInAttempts } from '../../lib/attempts.js';
import { deliverSystemEmail, isSystemEmailConfigured } from '../../lib/dev-mailbox.js';
import { removeServiceKeys, saveServiceKeys, SECRET_PREFIX } from '../../lib/platform-settings.js';
import { requireAdminPermission, type AuthenticatedRequest } from '../../middleware/auth.js';
import { confirmPassword } from '../auth/security.routes.js';
import { callStripe } from '../billing/stripe.js';
import { dograhAdapter } from '../dialer/dograh.adapter.js';
import { oauthRedirectUri } from '../integrations/integrations.routes.js';

/** Keys of outside services. Who holds them can move money and read mail, so only full admins may. */
export const adminServicesRouter = Router();
adminServicesRouter.use(requireAdminPermission('admin:*'));

interface Field {
  name: string;
  label: string;
  /** Never sent back to the browser */
  secret?: boolean;
  optional?: boolean;
  /** Catches a key pasted into the wrong box */
  pattern?: RegExp;
  hint?: string;
}
interface Service {
  id: string;
  name: string;
  purpose: string;
  consoleUrl: string;
  fields: Field[];
  /** The address to paste at the provider */
  callbackUrl?: string;
  note?: string;
  test?: (admin: { email: string }) => Promise<string>;
}

const signIn = (provider: string, name: string, purpose: string, extra: Field[] = []): Service => {
  const oauth = OAUTH_PROVIDERS[provider];
  return {
    id: provider.toLowerCase(),
    name,
    purpose,
    consoleUrl: oauth.consoleUrl,
    note: oauth.setupNote,
    callbackUrl: oauthRedirectUri(provider),
    fields: [
      { name: oauth.clientIdEnv, label: 'Client ID' },
      { name: oauth.clientSecretEnv, label: 'Client secret', secret: true },
      ...extra,
    ],
  };
};

const check = async (url: string, init: RequestInit, service: string): Promise<void> => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) {
    throw new AppError(
      422,
      'SERVICE_TEST_FAILED',
      res ? `${service} did not accept this (${res.status}). Check the saved values.` : `${service} can't be reached.`
    );
  }
};

const services = (): Service[] => [
  {
    id: 'email',
    name: 'Email (Resend)',
    purpose: 'Sign-up confirmations, password resets and alerts',
    consoleUrl: 'https://resend.com/api-keys',
    fields: [
      { name: 'RESEND_API_KEY', label: 'API key', secret: true, pattern: /^re_/, hint: 'Starts with re_' },
      { name: 'EMAIL_FROM', label: 'Sender', pattern: /^[^<>]+@[^<>\s]+$|^[^<>]+<[^<>\s]+@[^<>\s]+>$/, hint: 'Neqtra AI <no-reply@yourdomain.com>' },
    ],
    note: 'Verify your domain at Resend first, or it only sends to your own address.',
    test: async ({ email }) => {
      const { delivered } = await deliverSystemEmail({
        to: email,
        subject: 'Neqtra can send email',
        text: 'This is a test from Service Keys in your admin console. Email works.',
        kind: 'admin_test',
      });
      if (!delivered) {
        throw new AppError(422, 'SERVICE_TEST_FAILED', 'Resend did not accept the email. Check the key, the sender and the domain.');
      }
      return env.NODE_ENV === 'production'
        ? 'A test email is on its way to you.'
        : 'This is a test copy, so the email was saved on the computer and not sent.';
    },
  },
  {
    id: 'stripe',
    name: 'Stripe',
    purpose: 'Card payments for plans priced in dollars',
    consoleUrl: 'https://dashboard.stripe.com/apikeys',
    callbackUrl: `${env.API_URL}/api/v1/billing/webhooks/stripe`,
    fields: [
      { name: 'STRIPE_SECRET_KEY', label: 'Secret key', secret: true, pattern: /^(sk|rk)_/, hint: 'Starts with sk_' },
      { name: 'STRIPE_WEBHOOK_SECRET', label: 'Webhook signing secret', secret: true, pattern: /^whsec_/, hint: 'Starts with whsec_' },
    ],
    note: 'Without the webhook, a payment is taken but the plan does not start.',
    test: async () => {
      await callStripe((stripe) => stripe.balance.retrieve());
      return 'Stripe accepts the secret key. The webhook secret is only proven by a first payment.';
    },
  },
  {
    id: 'razorpay',
    name: 'Razorpay',
    purpose: 'UPI and card payments for plans priced in rupees',
    consoleUrl: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
    callbackUrl: `${env.API_URL}/api/v1/billing/webhooks/razorpay`,
    fields: [
      { name: 'RAZORPAY_KEY_ID', label: 'Key ID', pattern: /^rzp_/, hint: 'Starts with rzp_' },
      { name: 'RAZORPAY_KEY_SECRET', label: 'Key secret', secret: true },
      { name: 'RAZORPAY_WEBHOOK_SECRET', label: 'Webhook secret', secret: true, hint: 'The one you choose when you add the webhook' },
    ],
    note: 'Without the webhook, a payment is taken but the plan does not start.',
    test: async () => {
      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      await check('https://api.razorpay.com/v1/payments?count=1', { headers: { Authorization: `Basic ${auth}` } }, 'Razorpay');
      return 'Razorpay accepts the key. The webhook secret is only proven by a first payment.';
    },
  },
  {
    id: 'voice',
    name: 'Voice server (Dograh)',
    purpose: 'Answers the inbound calls of every customer',
    consoleUrl: 'https://docs.dograh.com',
    fields: [
      { name: 'DOGRAH_API_URL', label: 'Address', pattern: /^https?:\/\/[^\s/]+/, hint: 'https://voice-api.yourdomain.com' },
      { name: 'DOGRAH_API_KEY', label: 'API key', secret: true },
      { name: 'DOGRAH_UI_URL', label: 'Dashboard address', optional: true, pattern: /^https?:\/\/[^\s/]+/ },
    ],
    note: 'Another server means that every customer’s calls have to be connected again.',
    test: async () => {
      // Needs the key, unlike the health address
      await dograhAdapter.send('GET', '/organizations/telephony-configs');
      return 'The voice server accepts the key.';
    },
  },
  signIn('GMAIL', 'Google', 'Lets customers connect Gmail and Google Calendar'),
  signIn('OUTLOOK', 'Microsoft', 'Lets customers connect Outlook and Microsoft Calendar'),
  signIn('SLACK', 'Slack', 'Lets customers get alerts in Slack'),
  signIn('HUBSPOT', 'HubSpot', 'One-click sign-in. Customers can also paste their own key'),
  signIn('SALESFORCE', 'Salesforce', 'Lets customers connect Salesforce'),
  signIn('PIPEDRIVE', 'Pipedrive', 'One-click sign-in. Customers can also paste their own key'),
  signIn('CALENDLY', 'Calendly', 'One-click sign-in. Customers can also paste their own key'),
  signIn('CAL_COM', 'Cal.com', 'One-click sign-in. Customers can also paste their own key'),
  signIn('LINKEDIN_PARTNER', 'LinkedIn', 'Lets customers connect LinkedIn'),
  signIn('WHATSAPP_BUSINESS', 'WhatsApp (Meta)', 'One-click sign-in. Customers can also paste their own key', [
    { name: 'META_LOGIN_CONFIG_ID', label: 'Login configuration ID', optional: true },
  ]),
  {
    id: 'alerts',
    name: 'Outage alerts (healthchecks.io)',
    purpose: 'Tells you when Neqtra or the voice server is down',
    consoleUrl: 'https://healthchecks.io',
    fields: [{ name: 'HEARTBEAT_URL', label: 'Ping address', secret: true, pattern: /^https:\/\//, hint: 'https://hc-ping.com/…' }],
    test: async () => {
      await check(process.env.HEARTBEAT_URL!, { method: 'POST' }, 'The alert service');
      return 'The alert service answered.';
    },
  },
];

const isReady = (s: Service) =>
  s.id === 'email' ? isSystemEmailConfigured() : s.fields.every((f) => f.optional || process.env[f.name]?.trim());

function find(id: unknown): Service {
  const service = services().find((s) => s.id === id);
  if (!service) throw new NotFoundError('Service');
  return service;
}

const audit = (req: AuthenticatedRequest, action: string, service: Service, names: string[]) =>
  prisma.auditLog.create({
    data: {
      userId: req.auth!.userId,
      action,
      resource: 'PlatformSetting',
      details: { service: service.name, keys: names },
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    },
  });

adminServicesRouter.get('/', async (_req, res, next) => {
  try {
    const saved = await prisma.platformSetting.findMany({
      where: { key: { startsWith: SECRET_PREFIX } },
      select: { key: true },
    });
    const savedHere = new Set(saved.map((s) => s.key.slice(SECRET_PREFIX.length)));
    res.json({
      success: true,
      data: services().map((s) => ({
        id: s.id,
        name: s.name,
        purpose: s.purpose,
        consoleUrl: s.consoleUrl,
        callbackUrl: s.callbackUrl ?? null,
        note: s.note ?? null,
        ready: isReady(s),
        testable: Boolean(s.test),
        savedHere: s.fields.some((f) => savedHere.has(f.name)),
        fields: s.fields.map((f) => ({
          name: f.name,
          label: f.label,
          secret: Boolean(f.secret),
          hint: f.hint ?? null,
          isSet: Boolean(process.env[f.name]?.trim()),
          value: f.secret ? null : (process.env[f.name] ?? null),
        })),
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminServicesRouter.put('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const service = find(req.params.id);
    const input = z
      .object({
        password: z.string().min(1).max(200),
        values: z.record(z.string(), z.string().trim().min(1).max(1000).regex(/^[\x20-\x7e]+$/, 'Only plain characters are allowed.')),
      })
      .parse(req.body);
    const names = Object.keys(input.values);
    if (!names.length) throw new ValidationError('Fill in at least one value.');
    for (const name of names) {
      const field = service.fields.find((f) => f.name === name);
      if (!field) throw new ValidationError(`${name} does not belong to ${service.name}.`);
      if (field.pattern && !field.pattern.test(input.values[name])) {
        throw new ValidationError(`${field.label} does not look right. ${field.hint ?? ''}`.trim());
      }
    }
    await clearSignInAttempts((await confirmPassword(req.auth!.userId, input.password)).email);
    await saveServiceKeys(input.values, req.auth!.userId);
    await audit(req, 'ADMIN_SERVICE_KEYS_SAVED', service, names);
    res.json({ success: true, data: { ready: isReady(service) } });
  } catch (err) {
    next(err);
  }
});

adminServicesRouter.post('/:id/remove', async (req: AuthenticatedRequest, res, next) => {
  try {
    const service = find(req.params.id);
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
    await clearSignInAttempts((await confirmPassword(req.auth!.userId, password)).email);
    const names = service.fields.map((f) => f.name);
    await removeServiceKeys(names);
    await audit(req, 'ADMIN_SERVICE_KEYS_REMOVED', service, names);
    res.json({ success: true, data: { ready: isReady(service) } });
  } catch (err) {
    next(err);
  }
});

adminServicesRouter.post('/:id/test', async (req: AuthenticatedRequest, res, next) => {
  try {
    const service = find(req.params.id);
    if (!service.test) throw new NotFoundError('Test');
    if (!isReady(service)) throw new AppError(422, 'SERVICE_NOT_READY', 'Fill in the missing values first.');
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { email: true } });
    res.json({ success: true, data: { message: await service.test(admin) } });
  } catch (err) {
    next(err);
  }
});
