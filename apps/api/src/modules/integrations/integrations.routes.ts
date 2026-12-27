import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma, type IntegrationProvider, type Prisma } from '@neqtra/database';
import { AppError, NotFoundError, decryptSecret, encryptSecret } from '@neqtra/shared';
import {
  OAUTH_PROVIDERS,
  PROVIDER_CATALOG,
  buildAuthorizationUrl,
  exchangeOAuthCode,
  findWhatsAppPhoneNumberId,
  generatePkcePair,
  getOAuthClient,
  getProviderAdapter,
  getProviderMeta,
  missingGoogleScopes,
  revokeGoogleToken,
  testExternalConnector,
  verifyProviderInboundWebhookSignature,
  type ConnectionTestResult,
  type OAuthTokens,
} from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { resolveNotifications } from '../notifications/notify.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { logger } from '../../lib/logger.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { realtimeBus } from '../../lib/realtime.js';
import { assertSafeExternalUrl } from '../../lib/ssrf.js';
import { INBOX_PROVIDERS } from '../inbox/sync.js';
import { runIntegrationSync, SyncInProgressError } from './sync.service.js';
import { statusAfterCustomerReply } from '../ai/reply-policy.js';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { getAccessToken } from '../../lib/integration-auth.js';

export const integrationsRouter = Router();

function normalizeProviderKey(raw: string): IntegrationProvider {
  const up = raw.trim().toUpperCase();
  const aliases: Record<string, IntegrationProvider> = {
    WHATSAPP: 'WHATSAPP_BUSINESS',
    OUTLOOK_CALENDAR: 'MICROSOFT_CALENDAR',
    EMAILBISON: 'EMAIL_BISON',
    CALCOM: 'CAL_COM',
  };
  return aliases[up] ?? (up as IntegrationProvider);
}

function stripIntegrationSecrets<T extends { encryptedWebhookSecret?: string | null }>(item: T) {
  const { encryptedWebhookSecret: _hidden, ...rest } = item;
  return rest;
}

function generateEncryptedWebhookSecret() {
  const plaintext = `whsec_in_${crypto.randomBytes(24).toString('hex')}`;
  return {
    plaintext,
    encrypted: encryptSecret(plaintext, env.ENCRYPTION_KEY),
  };
}

/**
 * Validates tenant-supplied destination URLs in integration credentials before they are stored.
 * Requests re-validate at connect time anyway (resilientFetch -> secureFetch).
 */
async function assertCredentialUrlsSafe(provider: string, credentials: Record<string, string>): Promise<void> {
  for (const urlKey of ['baseUrl', 'webhookUrl', 'endpointUrl'] as const) {
    const val = credentials[urlKey];
    if (val && /^https?:\/\//i.test(val)) {
      await assertSafeExternalUrl(val);
    } else if (val && provider !== 'GOHIGHLEVEL' && (urlKey === 'webhookUrl' || val.includes('://'))) {
      await assertSafeExternalUrl(val);
    }
  }
}

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

/** One address for every provider; the saved state says which one is answering. */
export function oauthRedirectUri(provider: string): string {
  const legacy =
    OAUTH_PROVIDERS[provider]?.clientIdEnv === 'GOOGLE_CLIENT_ID'
      ? process.env.GOOGLE_REDIRECT_URI
      : OAUTH_PROVIDERS[provider]?.clientIdEnv === 'MICROSOFT_CLIENT_ID'
        ? process.env.MICROSOFT_REDIRECT_URI
        : undefined;
  return legacy || `${env.API_URL}/api/v1/integrations/oauth/callback`;
}

/** Stores a verified connection. Connecting the same account again refreshes it, not duplicates it. */
async function saveConnection(input: {
  organizationId: string;
  workspaceId: string;
  provider: IntegrationProvider;
  displayName?: string;
  account: ConnectionTestResult;
  settings?: Record<string, unknown>;
  tokens?: OAuthTokens;
  credentials?: Record<string, string>;
}) {
  const { organizationId, workspaceId, provider, account, tokens, credentials } = input;
  const label = account.accountEmail ?? account.accountName ?? getProviderMeta(provider)?.name;
  // Lets the provider send us replies; shown once, when the connection is made
  const webhook = generateEncryptedWebhookSecret();
  const saved = await prisma.$transaction(async (tx) => {
    const existing = account.externalAccountId
      ? await tx.integration.findFirst({
          where: {
            workspaceId,
            provider,
            accounts: { some: { externalAccountId: account.externalAccountId } },
          },
          select: { id: true, oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 } },
        })
      : null;

    const data = {
      status: 'CONNECTED' as const,
      lastTestedAt: new Date(),
      lastError: null,
      ...(input.settings ? { settings: input.settings as Prisma.InputJsonValue } : {}),
    };
    if (existing) {
      await tx.oAuthToken.deleteMany({ where: { integrationId: existing.id } });
      await tx.integrationCredential.deleteMany({ where: { integrationId: existing.id } });
    }
    const integration = existing
      ? await tx.integration.update({ where: { id: existing.id }, data })
      : await tx.integration.create({
          data: {
            ...data,
            organizationId,
            workspaceId,
            provider,
            displayName: input.displayName ?? label ?? provider,
            encryptedWebhookSecret: webhook.encrypted,
            webhookSecretRotatedAt: new Date(),
            ...(account.externalAccountId
              ? {
                  accounts: {
                    create: {
                      organizationId,
                      workspaceId,
                      externalAccountId: account.externalAccountId,
                      accountEmail: account.accountEmail ?? null,
                      accountName: account.accountName ?? null,
                    },
                  },
                }
              : {}),
          },
        });

    if (tokens) {
      await tx.oAuthToken.create({
        data: {
          organizationId,
          integrationId: integration.id,
          encryptedAccessToken: encryptSecret(tokens.accessToken, env.ENCRYPTION_KEY),
          encryptedRefreshToken: tokens.refreshToken
            ? encryptSecret(tokens.refreshToken, env.ENCRYPTION_KEY)
            : (existing?.oauthTokens[0]?.encryptedRefreshToken ?? null),
          scope: tokens.scope ?? null,
          expiresAt: tokens.expiresIn ? new Date(Date.now() + tokens.expiresIn * 1000) : null,
        },
      });
    }
    if (credentials) {
      await tx.integrationCredential.create({
        data: {
          organizationId,
          integrationId: integration.id,
          encryptedPayload: encryptSecret(JSON.stringify(credentials), env.ENCRYPTION_KEY),
        },
      });
    }
    await tx.integrationLog.create({
      data: {
        organizationId,
        workspaceId,
        integrationId: integration.id,
        level: 'info',
        action: existing ? 'RECONNECTED' : 'CONNECTED',
        message: `Connected ${label ?? provider}`,
      },
    });
    return { ...integration, isNew: !existing };
  });
  await resolveNotifications(`connection_${saved.id}`);
  const { isNew, ...integration } = saved;
  return {
    ...stripIntegrationSecrets(integration),
    ...(isNew ? { webhookSecret: webhook.plaintext } : {}),
    inboundWebhookUrl: `${env.API_URL}/api/v1/integrations/inbound/${provider.toLowerCase()}/${saved.id}`,
  };
}

// ============================================================================
// PUBLIC OAUTH CALLBACK & PROVIDER WEBHOOK ENDPOINTS (STATE / SIGNATURE VERIFIED)
// ============================================================================

/** Best-effort revoke of tokens we will not keep (S-8). */
async function revokeUnkept(provider: IntegrationProvider, token: string | undefined) {
  if (!token || (provider !== 'GMAIL' && provider !== 'GOOGLE_CALENDAR')) return;
  const r = await revokeGoogleToken(token);
  if (!r.ok) logger.warn({ provider, status: r.status, error: r.error }, 'oauth.revoke_unkept_failed');
}

/**
 * GET /api/v1/integrations/oauth/callback
 * Providers send the browser here. It only hands the answer to the web app, which finishes the
 * connection as the signed-in user, so nobody can attach an account to someone else's workspace.
 */
integrationsRouter.get('/:provider/callback', (req, res) => {
  const target = new URL('/app/integrations/callback', env.APP_URL);
  for (const key of ['state', 'code', 'error']) {
    const value = req.query[key];
    if (typeof value === 'string') target.searchParams.set(key, value);
  }
  res.redirect(302, target.toString());
});

/**
 * GET /api/v1/integrations/inbound/whatsapp_business — Meta Cloud API Webhook Challenge
 */
integrationsRouter.get('/inbound/whatsapp_business', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'neqtra-whatsapp-verify';

  if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
    // As plain text: it comes from the link, and as a web page it could show anything under our address
    res.type('text/plain').send(challenge);
    return;
  }
  res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Invalid verify token' } });
});

/**
 * Per-integration cryptographically verified inbound webhook processor.
 * Supports multiple vendor HMAC schemes over raw wire HTTP bytes, timestamp replay windows,
 * per-integration idempotency keys, and strict workspace isolation (never uses JWT_SECRET).
 */
async function handleInboundIntegrationWebhook(
  req: Request & { rawBody?: Buffer },
  res: Response,
  next: NextFunction
) {
  try {
    const providerParam = normalizeProviderKey(String(req.params.provider));
    const integrationId =
      (typeof req.params.integrationId === 'string' && req.params.integrationId.trim()) ||
      (typeof req.headers['x-integration-id'] === 'string' && req.headers['x-integration-id'].trim()) ||
      (typeof req.query.integrationId === 'string' && req.query.integrationId.trim()) ||
      '';

    if (!integrationId) {
      throw new AppError(
        400,
        'INTEGRATION_ID_REQUIRED',
        'Per-integration webhook authentication requires integrationId in URL path (/inbound/:provider/:integrationId), X-Integration-Id header, or integrationId query parameter.'
      );
    }

    const integration = await prisma.integration.findUnique({
      where: { id: integrationId },
      select: {
        id: true,
        organizationId: true,
        workspaceId: true,
        provider: true,
        encryptedWebhookSecret: true,
      },
    });

    if (!integration || integration.provider !== providerParam) {
      throw new NotFoundError('Integration');
    }

    if (!integration.encryptedWebhookSecret) {
      throw new AppError(
        401,
        'WEBHOOK_SECRET_NOT_CONFIGURED',
        'No inbound webhook secret is configured for this integration. Rotate the webhook secret first.'
      );
    }

    // Strict workspace boundary: reject spoofed workspace headers/params targeting another workspace
    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const claimedWorkspaceId =
      (typeof req.headers['x-workspace-id'] === 'string' && req.headers['x-workspace-id'].trim()) ||
      (typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()) ||
      (typeof bodyObj.workspaceId === 'string' && bodyObj.workspaceId.trim()) ||
      undefined;

    if (claimedWorkspaceId && claimedWorkspaceId !== integration.workspaceId) {
      throw new AppError(
        403,
        'WEBHOOK_WORKSPACE_MISMATCH',
        'Webhook payload/header workspaceId does not match the authenticated integration workspace.'
      );
    }

    const rawBuffer = req.rawBody;
    if (!rawBuffer || rawBuffer.length === 0) {
      throw new AppError(400, 'MISSING_RAW_BODY', 'Raw HTTP body bytes are required for webhook verification');
    }

    const perIntegrationSecret = decryptSecret(
      integration.encryptedWebhookSecret,
      env.ENCRYPTION_KEY
    );

    const sigCheck = verifyProviderInboundWebhookSignature({
      provider: integration.provider,
      rawBody: rawBuffer,
      headers: req.headers as Record<string, string | string[] | undefined>,
      secret: perIntegrationSecret,
    });

    if (!sigCheck.valid) {
      throw new AppError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        sigCheck.reason ?? 'Invalid per-integration webhook signature'
      );
    }

    const rawIdemKey =
      (typeof req.headers['x-idempotency-key'] === 'string' &&
        req.headers['x-idempotency-key'].trim()) ||
      (typeof req.headers['x-slack-request-id'] === 'string' &&
        req.headers['x-slack-request-id'].trim()) ||
      crypto.createHash('sha256').update(rawBuffer).digest('hex');

    const scopedIdempotencyKey = `${integration.id}:${rawIdemKey}`;

    const existing = await prisma.webhookEvent.findUnique({
      where: { idempotencyKey: scopedIdempotencyKey },
    });
    if (existing) {
      res.status(200).json({ success: true, data: { duplicate: true, eventId: existing.id } });
      return;
    }

    const adapter = getProviderAdapter(integration.provider);
    const normalized = adapter?.parseWebhook?.(bodyObj, req.headers) ?? null;

    let event;
    try {
      event = await prisma.webhookEvent.create({
        data: {
          organizationId: integration.organizationId,
          integrationId: integration.id,
          provider: integration.provider,
          eventType: String(normalized?.eventType ?? bodyObj.eventType ?? 'provider.event'),
          idempotencyKey: scopedIdempotencyKey,
          payload: bodyObj as Prisma.InputJsonValue,
          verified: true,
          processedAt: new Date(),
        },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        const concurrent = await prisma.webhookEvent.findUnique({
          where: { idempotencyKey: scopedIdempotencyKey },
        });
        if (concurrent) {
          res.status(200).json({ success: true, data: { duplicate: true, eventId: concurrent.id } });
          return;
        }
      }
      throw err;
    }

    const workspaceId = integration.workspaceId;
    const organizationId = integration.organizationId;

    let ingestedConversationId: string | undefined;
    if (
      normalized?.eventType === 'message.received' &&
      normalized.contactEmail &&
      normalized.bodyText
    ) {
      const contact = await prisma.contact.upsert({
        where: {
          workspaceId_email: { workspaceId, email: normalized.contactEmail },
        },
        update: {
          firstName: normalized.contactFirstName || undefined,
          lastName: normalized.contactLastName || undefined,
          company: normalized.company || undefined,
        },
        create: {
          organizationId,
          workspaceId,
          email: normalized.contactEmail,
          firstName: normalized.contactFirstName || normalized.contactEmail.split('@')[0],
          lastName: normalized.contactLastName ?? null,
          company: normalized.company ?? null,
          source: integration.provider.toLowerCase(),
        },
      });

      let conv = normalized.externalThreadId
        ? await prisma.conversation.findFirst({
            where: { workspaceId, externalThreadId: normalized.externalThreadId },
          })
        : null;
      if (!conv) {
        conv = await prisma.conversation.create({
          data: {
            organizationId,
            workspaceId,
            contactId: contact.id,
            channel: normalized.channel ?? 'email',
            externalThreadId: normalized.externalThreadId ?? null,
            subject: normalized.subject ?? `Reply from ${contact.firstName}`,
            status: 'OPEN',
            unreadCount: 1,
            lastMessageAt: new Date(),
          },
        });
      } else {
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { unreadCount: { increment: 1 }, lastMessageAt: new Date(), status: statusAfterCustomerReply(conv.status) },
        });
      }

      await prisma.message.create({
        data: {
          organizationId,
          conversationId: conv.id,
          senderType: 'CONTACT',
          direction: 'INBOUND',
          bodyText: normalized.bodyText,
          externalMessageId: normalized.externalMessageId ?? null,
          providerName: integration.provider,
          receivedAt: new Date(normalized.occurredAt ?? Date.now()),
        },
      });
      ingestedConversationId = conv.id;
      realtimeBus.emit(
        organizationId,
        'message.created',
        { conversationId: conv.id, channel: conv.channel, provider: integration.provider },
        workspaceId
      );
    } else if (
      normalized?.externalMessageId &&
      normalized.deliveryStatus &&
      (normalized.eventType === 'message.delivered' ||
        normalized.eventType === 'message.bounced' ||
        normalized.eventType === 'message.failed')
    ) {
      const msg = await prisma.message.findFirst({
        where: {
          organizationId,
          externalMessageId: normalized.externalMessageId,
          conversation: { workspaceId },
        },
        include: { conversation: { select: { id: true, contactId: true } } },
      });
      if (msg) {
        await prisma.message.update({
          where: { id: msg.id },
          data: {
            deliveryStatus: normalized.deliveryStatus,
            metadata: {
              ...((msg.metadata as Record<string, unknown>) ?? {}),
              lastWebhookStatus: normalized.deliveryStatus,
              failureReason: normalized.failureReason ?? null,
              webhookUpdatedAt: new Date().toISOString(),
            },
          },
        });
        await recordActivityEvent({
          organizationId,
          workspaceId,
          contactId: msg.conversation.contactId,
          conversationId: msg.conversationId,
          eventType:
            normalized.deliveryStatus === 'DELIVERED' ? 'MESSAGE_DELIVERED' : 'MESSAGE_FAILED',
          title: `Delivery status updated to ${normalized.deliveryStatus} via ${integration.provider}`,
          description: normalized.failureReason ?? normalized.externalMessageId,
        });
        realtimeBus.emit(
          organizationId,
          'message.status_updated',
          {
            conversationId: msg.conversationId,
            messageId: msg.id,
            deliveryStatus: normalized.deliveryStatus,
            provider: integration.provider,
          },
          workspaceId
        );
      }
    }

    res.status(201).json({
      success: true,
      data: {
        duplicate: false,
        eventId: event.id,
        signatureScheme: sigCheck.scheme,
        normalizedEventType: normalized?.eventType ?? null,
        ingestedConversationId,
      },
    });
  } catch (err) {
    next(err);
  }
}

integrationsRouter.post('/inbound/:provider/:integrationId', handleInboundIntegrationWebhook);
integrationsRouter.post('/inbound/:provider', handleInboundIntegrationWebhook);

// ============================================================================
// AUTHENTICATED TENANT-ISOLATED INTEGRATION HUB ENDPOINTS
// ============================================================================

integrationsRouter.use(requireAuth, requireTenantContext);

integrationsRouter.get('/catalog', requirePermission('integrations:read'), (_req, res) => {
  res.json({
    success: true,
    data: PROVIDER_CATALOG.map((meta) => {
      const oauth = OAUTH_PROVIDERS[meta.provider];
      return {
        ...meta,
        oauth: oauth
          ? {
              ready: Boolean(getOAuthClient(meta.provider)),
              // Not a secret: a company's Google or Microsoft admin needs it to allow our app
              clientId: getOAuthClient(meta.provider)?.clientId ?? null,
              envVars: [oauth.clientIdEnv, oauth.clientSecretEnv],
              redirectUri: oauthRedirectUri(meta.provider),
              consoleUrl: oauth.consoleUrl,
              setupNote: oauth.setupNote,
            }
          : null,
      };
    }),
  });
});

/**
 * POST /api/v1/integrations/oauth/complete
 * Finishes one-click sign-in: checks the one-time state belongs to this user, swaps the code for
 * tokens, verifies them against the live provider and stores them encrypted.
 */
integrationsRouter.post(
  '/oauth/complete',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({ state: z.string().min(1).max(200), code: z.string().min(1).max(4000) })
        .parse(req.body);
      const saved = await prisma.oAuthState.findUnique({ where: { stateToken: input.state } });
      // Claiming it atomically means the same sign-in can never be completed twice
      const claimed =
        saved &&
        saved.userId === req.auth!.userId &&
        saved.organizationId === req.tenant!.organizationId &&
        (
          await prisma.oAuthState.updateMany({
            where: { id: saved.id, consumedAt: null, expiresAt: { gt: new Date() } },
            data: { consumedAt: new Date() },
          })
        ).count === 1;
      if (!claimed) {
        throw new AppError(
          400,
          'INVALID_OAUTH_STATE',
          'This sign-in link has expired or was already used. Please click Connect again.'
        );
      }

      const { provider, organizationId, workspaceId } = saved;
      let tokens: OAuthTokens;
      try {
        tokens = await exchangeOAuthCode(provider, {
          code: input.code,
          redirectUri: saved.redirectUri,
          codeVerifier: saved.codeVerifier,
        });
      } catch (err) {
        throw new AppError(
          502,
          'OAUTH_EXCHANGE_FAILED',
          err instanceof Error ? err.message : 'Sign-in failed'
        );
      }
      if (missingGoogleScopes(provider, tokens.scope).length) {
        await revokeUnkept(provider, tokens.refreshToken ?? tokens.accessToken);
        throw new AppError(
          422,
          'OAUTH_PERMISSIONS_MISSING',
          'Some permissions were left unticked. Click Connect again and tick every box.'
        );
      }

      const settings: Record<string, string> = {};
      if (tokens.apiBaseUrl) settings.apiBaseUrl = tokens.apiBaseUrl;
      if (provider === 'WHATSAPP_BUSINESS') {
        const phoneNumberId = await findWhatsAppPhoneNumberId(tokens.accessToken);
        if (!phoneNumberId) {
          throw new AppError(
            422,
            'WHATSAPP_NUMBER_MISSING',
            'No WhatsApp phone number was shared. Add one to your WhatsApp Business account, then connect again.'
          );
        }
        settings.phoneNumberId = phoneNumberId;
      }

      const account = await testExternalConnector({
        provider,
        credentials: { accessToken: tokens.accessToken, ...settings },
      });
      if (!account.ok) {
        await revokeUnkept(provider, tokens.refreshToken ?? tokens.accessToken);
        throw new AppError(
          422,
          'CONNECTION_FAILED',
          account.error ?? 'The connection could not be verified'
        );
      }
      const integration = await saveConnection({
        organizationId,
        workspaceId,
        provider,
        account,
        settings,
        tokens,
      });
      res.status(201).json({
        success: true,
        data: {
          id: integration.id,
          provider,
          name: getProviderMeta(provider)?.name ?? provider,
          displayName: integration.displayName,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const items = await prisma.integration.findMany({
        where: { organizationId, ...(workspaceId ? { workspaceId } : {}) },
        include: {
          accounts: true,
          permissions: true,
          syncStates: true,
          syncJobs: { orderBy: { createdAt: 'desc' }, take: 5 },
          logs: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: items.map(stripIntegrationSecrets) });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const item = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          accounts: true,
          permissions: true,
          syncStates: true,
          syncJobs: { orderBy: { createdAt: 'desc' }, take: 20 },
          logs: { orderBy: { createdAt: 'desc' }, take: 30 },
          fieldMappings: true,
          conflicts: { where: { resolvedAt: null } },
        },
      });
      if (!item) throw new NotFoundError('Integration');
      res.json({ success: true, data: stripIntegrationSecrets(item) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:provider/connect
 * Without credentials: starts one-click sign-in and returns the provider's page.
 * With credentials: checks the pasted key and stores it encrypted. A key that fails isn't saved.
 */
integrationsRouter.post(
  '/:provider/connect',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const provider = normalizeProviderKey(String(req.params.provider));
      const meta = getProviderMeta(provider);
      if (!meta) throw new NotFoundError(`Integration provider ${provider}`);
      const organizationId = req.tenant!.organizationId;
      const workspaceId = await resolveWorkspaceId(req);
      const body = z
        .object({
          displayName: z.string().trim().min(2).max(100).optional(),
          credentials: z.record(z.string(), z.string().trim().max(5000)).default({}),
        })
        .parse(req.body ?? {});

      if (Object.keys(body.credentials).length) {
        if (!meta.credentialFields) {
          throw new AppError(422, 'KEY_NOT_SUPPORTED', `${meta.name} can't be connected with a key.`);
        }
        await assertCredentialUrlsSafe(provider, body.credentials);
        const account = await testExternalConnector({ provider, credentials: body.credentials });
        if (!account.ok) {
          throw new AppError(
            422,
            'CONNECTION_FAILED',
            `${meta.name}: ${account.error ?? 'the connection could not be verified'}`
          );
        }
        const integration = await saveConnection({
          organizationId,
          workspaceId,
          provider,
          displayName: body.displayName,
          account,
          credentials: body.credentials,
        });
        res.status(201).json({ success: true, data: integration });
        return;
      }

      const oauth = OAUTH_PROVIDERS[provider];
      if (!oauth) {
        throw new AppError(422, 'CREDENTIALS_REQUIRED', `${meta.name} needs a key to connect.`);
      }
      const redirectUri = oauthRedirectUri(provider);
      if (!getOAuthClient(provider)) {
        throw new AppError(
          422,
          'OAUTH_CREDENTIALS_MISSING',
          `${meta.name} can't be connected yet. Please contact support.`,
          { requiredEnvVars: [oauth.clientIdEnv, oauth.clientSecretEnv], redirectUri }
        );
      }

      const state = crypto.randomBytes(24).toString('hex');
      const { codeVerifier, codeChallenge } = generatePkcePair();
      await prisma.oAuthState.create({
        data: {
          organizationId,
          workspaceId,
          userId: req.auth!.userId,
          provider,
          stateToken: state,
          codeVerifier,
          redirectUri,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
      res.status(201).json({
        success: true,
        data: {
          mode: 'oauth2',
          authorizationUrl: buildAuthorizationUrl(provider, { redirectUri, state, codeChallenge }),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:id/test
 * Executes a real provider connection check and updates Integration.status honestly.
 */
integrationsRouter.post(
  '/:id/test',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const credentials = integration.oauthTokens[0]
        ? {
            ...(integration.settings as Record<string, string> | null),
            accessToken: await getAccessToken(integration.id),
          }
        : integration.credentials[0]
          ? (JSON.parse(
              decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
            ) as Record<string, string>)
          : null;
      const result = credentials
        ? await testExternalConnector({ provider: integration.provider, credentials })
        : { ok: false, latencyMs: 0, error: 'No credentials stored for this integration' };

      await prisma.integration.update({
        where: { id: integration.id },
        data: {
          status: result.ok ? 'CONNECTED' : 'ERROR',
          lastTestedAt: new Date(),
          lastError: result.ok ? null : (result.error ?? 'Connection test failed'),
        },
      });

      await prisma.integrationLog.create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          level: result.ok ? 'info' : 'error',
          action: 'CONNECTION_TEST',
          message: result.ok
            ? `Connection verified (${result.latencyMs}ms)`
            : (result.error ?? 'Connection failed'),
        },
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:id/sync
 * Runs a tracked IntegrationSyncJob (Gmail/Outlook message sync with duplicate prevention).
 */
integrationsRouter.post(
  '/:id/sync',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');
      const adapter = getProviderAdapter(integration.provider);
      if (!adapter?.listMessages && !adapter?.listContacts && !INBOX_PROVIDERS.includes(integration.provider as never)) {
        throw new AppError(
          422,
          'SYNC_NOT_SUPPORTED',
          `${getProviderMeta(integration.provider)?.name ?? integration.provider} doesn't import data yet.`
        );
      }
      if (integration.status !== 'CONNECTED') {
        throw new AppError(
          422,
          'INTEGRATION_NOT_CONNECTED',
          'Integration must pass connection test before synchronizing.'
        );
      }

      let result;
      try {
        result = await runIntegrationSync(integration);
      } catch (err) {
        if (err instanceof SyncInProgressError) {
          throw new AppError(409, 'SYNC_IN_PROGRESS', 'This mailbox is already syncing.');
        }
        throw err;
      }
      if (result.ok) {
        res.json({ success: true, data: result.job });
      } else {
        res.status(502).json({
          success: false,
          error: { code: 'SYNC_FAILED', message: result.job.errorMessage ?? 'Sync failed' },
        });
      }
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id/mappings',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const mappings = await prisma.fieldMapping.findMany({
        where: {
          integrationId: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      res.json({ success: true, data: mappings });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.patch(
  '/:id/mappings',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const input = z
        .object({
          mappings: z.array(
            z.object({
              entityType: z.string().default('contact'),
              internalField: z.string().min(1),
              externalField: z.string().min(1),
              syncDirection: z.enum(['outbound', 'inbound', 'bidirectional']).default('bidirectional'),
              conflictPolicy: z
                .enum(['NEQTRA_WINS', 'EXTERNAL_WINS', 'LATEST_WINS', 'MANUAL'])
                .default('LATEST_WINS'),
            })
          ),
        })
        .parse(req.body);

      const saved = [];
      for (const m of input.mappings) {
        const row = await prisma.fieldMapping.upsert({
          where: {
            integrationId_entityType_internalField: {
              integrationId: integration.id,
              entityType: m.entityType,
              internalField: m.internalField,
            },
          },
          update: {
            externalField: m.externalField,
            syncDirection: m.syncDirection,
            conflictPolicy: m.conflictPolicy,
          },
          create: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            ...m,
          },
        });
        saved.push(row);
      }

      res.json({ success: true, data: saved });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id/resources',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const creds: Record<string, string> = integration.credentials[0]
        ? (JSON.parse(
            decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
          ) as Record<string, string>)
        : {};
      if (integration.oauthTokens[0]) {
        creds.accessToken = await resolveFreshOAuthAccessToken(
          integration.provider,
          integration.oauthTokens[0]
        );
      }

      const adapter = getProviderAdapter(integration.provider);
      const campaigns = adapter?.listCampaigns ? await adapter.listCampaigns(creds).catch(() => []) : [];
      const mailboxes = adapter?.listMailboxes ? await adapter.listMailboxes(creds).catch(() => []) : [];
      res.json({ success: true, data: { campaigns, mailboxes } });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  '/:id/rotate-credentials',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const { credentials } = z
        .object({ credentials: z.record(z.string(), z.string()).refine((o) => Object.keys(o).length > 0) })
        .parse(req.body ?? {});
      // Same destination rules as connect; previously rotation stored URLs unchecked (N4).
      await assertCredentialUrlsSafe(integration.provider, credentials);

      await prisma.$transaction([
        prisma.integrationCredential.create({
          data: {
            organizationId: integration.organizationId,
            integrationId: integration.id,
            encryptedPayload: encryptSecret(JSON.stringify(credentials), env.ENCRYPTION_KEY),
          },
        }),
        prisma.integration.update({
          where: { id: integration.id },
          data: { status: 'AWAITING_CREDENTIALS', lastError: null },
        }),
        prisma.integrationLog.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'CREDENTIALS_ROTATED',
            message: 'Encrypted credentials rotated. Run connection test to re-verify.',
          },
        }),
      ]);

      res.json({ success: true, data: { rotated: true, status: 'AWAITING_CREDENTIALS' } });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  '/:id/rotate-webhook-secret',
  rejectDuringImpersonation,
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const generated = generateEncryptedWebhookSecret();
      const [updated] = await prisma.$transaction([
        prisma.integration.update({
          where: { id: integration.id },
          data: {
            encryptedWebhookSecret: generated.encrypted,
            webhookSecretVersion: { increment: 1 },
            webhookSecretRotatedAt: new Date(),
          },
          select: {
            id: true,
            provider: true,
            webhookSecretVersion: true,
            webhookSecretRotatedAt: true,
          },
        }),
        prisma.integrationLog.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'WEBHOOK_SECRET_ROTATED',
            message: 'Per-integration inbound webhook signing secret rotated.',
          },
        }),
      ]);

      res.json({
        success: true,
        data: {
          rotated: true,
          version: updated.webhookSecretVersion,
          rotatedAt: updated.webhookSecretRotatedAt,
          webhookSecret: generated.plaintext,
          inboundWebhookUrl: `${env.API_URL}/api/v1/integrations/inbound/${integration.provider.toLowerCase()}/${integration.id}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.delete(
  '/:id',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      // S-5: revoke the grant at Google before forgetting the token. A revoke failure never blocks
      // the local disconnect; the user is told to remove access in their Google account.
      let revoke: { attempted: boolean; ok: boolean; status?: number; error?: string } = { attempted: false, ok: false };
      if (integration.provider === 'GMAIL' || integration.provider === 'GOOGLE_CALENDAR') {
        const token = await prisma.oAuthToken.findFirst({ where: { integrationId: integration.id }, orderBy: { createdAt: 'desc' } });
        if (token) {
          let plaintext: string | null = null;
          try {
            plaintext = decryptSecret(token.encryptedRefreshToken ?? token.encryptedAccessToken, env.ENCRYPTION_KEY);
          } catch {
            revoke = { attempted: false, ok: false, error: 'token_unreadable' };
          }
          if (plaintext) revoke = { attempted: true, ...(await revokeGoogleToken(plaintext)) };
        }
      }

      await prisma.$transaction([
        prisma.integration.delete({ where: { id: integration.id } }),
        prisma.auditLog.create({
          data: {
            organizationId: integration.organizationId,
            userId: req.auth!.userId,
            action: 'INTEGRATION_DISCONNECTED',
            resource: 'Integration',
            resourceId: integration.id,
            details: {
              workspaceId: integration.workspaceId,
              provider: integration.provider,
              revokeAttempted: revoke.attempted,
              revoked: revoke.ok,
              revokeStatus: revoke.status ?? null,
              revokeError: revoke.error ?? null,
            },
          },
        }),
      ]);
      await resolveNotifications(`connection_${integration.id}`);
      const needsManualRevoke = revoke.attempted && !revoke.ok;
      res.json({
        success: true,
        data: {
          disconnected: true,
          revokedAtProvider: revoke.ok,
          ...(needsManualRevoke || revoke.error === 'token_unreadable'
            ? { warning: 'Disconnected here, but Google did not confirm the access was removed. Remove Neqtra in your Google Account under Security > Third-party connections.' }
            : {}),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
