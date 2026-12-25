import { prisma, type IntegrationProvider, type Prisma } from '@neqtra/database';
import { AppError, decryptSecret } from '@neqtra/shared';
import { getProviderAdapter, GMAIL_MODIFY_SCOPE, GMAIL_SEND_SCOPE, type SendEmailInput } from '@neqtra/integrations';
import { env } from '../config/env.js';
import { getAccessToken } from './integration-auth.js';
import { logger } from './logger.js';
import { OUTBOUND_DISABLED_CODE, OUTBOUND_DISABLED_MESSAGE, outboundSendBlockReason } from './outbound-guard.js';

export interface OutboundMessageRequest {
  organizationId: string;
  workspaceId: string;
  channel: string;
  recipientAddress: string;
  fromEmail?: string;
  subject?: string;
  bodyText: string;
  bodyHtml?: string;
  threadId?: string;
  /** Lets email replies go out from the mailbox, and in the thread, they belong to. */
  conversationId?: string;
  /** Sent without a person reviewing it. */
  automated?: boolean;
  inReplyTo?: string;
  campaignId?: string;
  emailStatsId?: string;
  replyToUuid?: string;
  contactId?: string;
  replyToActivityId?: string;
  idempotencyKey: string;
  /**
   * Runs immediately before the provider is called (after credentials and OAuth refresh). A
   * non-null result cancels the send: the provider is never called and the reason is returned.
   */
  beforeDispatch?: () => Promise<string | null>;
}

export type OutboundFailureCode =
  | 'MISSING_CONNECTION'
  | 'MISSING_CREDENTIALS'
  | 'NOT_IMPLEMENTED'
  | 'INVALID_PAYLOAD'
  | 'PROVIDER_AUTH_FAILED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_PERMANENT_ERROR'
  | 'PROVIDER_TRANSIENT_ERROR'
  | 'PROVIDER_OUTCOME_UNKNOWN'
  | 'SEND_SCOPE_NOT_GRANTED'
  | typeof OUTBOUND_DISABLED_CODE;

export interface OutboundMessageResult {
  delivered: boolean;
  requiresConnection: boolean;
  providerName: string;
  externalMessageId?: string;
  deliveryStatus: 'SENT' | 'QUEUED' | 'FAILED' | 'DRAFT';
  httpStatus?: number;
  retryable?: boolean;
  rateLimited?: boolean;
  /** The provider may have sent it: never retry automatically, check the mailbox first. */
  outcomeUnknown?: boolean;
  failureCode?: OutboundFailureCode;
  errorMessage?: string;
  /** Set when `beforeDispatch` cancelled the send: the provider was not called. */
  cancelledBeforeDispatch?: string;
}

export interface MessagingProviderAdapter {
  readonly channel: string;
  readonly supportedProviders: IntegrationProvider[];
  checkConnection(workspaceId: string): Promise<{
    connected: boolean;
    provider?: IntegrationProvider;
    integrationId?: string;
    message: string;
  }>;
  sendMessage(req: OutboundMessageRequest): Promise<OutboundMessageResult>;
}

const connectionInclude = {
  oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
  credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
  accounts: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.IntegrationInclude;
type Connection = Prisma.IntegrationGetPayload<{ include: typeof connectionInclude }>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class BaseChannelAdapter implements MessagingProviderAdapter {
  constructor(
    public readonly channel: string,
    public readonly supportedProviders: IntegrationProvider[]
  ) {}

  async checkConnection(workspaceId: string) {
    const active = await prisma.integration.findFirst({
      where: {
        workspaceId,
        provider: { in: this.supportedProviders },
        status: 'CONNECTED',
      },
      orderBy: [{ lastTestedAt: 'desc' }, { updatedAt: 'desc' }],
      select: { id: true, provider: true, displayName: true },
    });

    if (!active) {
      return {
        connected: false,
        message:
          this.channel === 'linkedin'
            ? 'LinkedIn is not connected. Connect HeyReach in Integrations to answer from here.'
            : `No connected ${this.channel} integration found. Connect a provider (${this.supportedProviders.join(', ')}) in Integrations before sending live outbound messages.`,
      };
    }

    return {
      connected: true,
      provider: active.provider,
      integrationId: active.id,
      message: `Connected via ${active.displayName}`,
    };
  }

  /** The connection a message goes out through. */
  protected findConnection(req: OutboundMessageRequest): Promise<Connection | null> {
    return prisma.integration.findFirst({
      where: {
        organizationId: req.organizationId,
        workspaceId: req.workspaceId,
        provider: { in: this.supportedProviders },
        status: 'CONNECTED',
      },
      include: connectionInclude,
      orderBy: [{ lastTestedAt: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  /** The connection this conversation came in through, even if it needs to be reconnected. */
  protected async connectionOfThread(req: OutboundMessageRequest): Promise<Connection | null> {
    if (!req.conversationId) return null;
    const messages = await prisma.message.findMany({
      where: { conversationId: req.conversationId },
      select: { id: true },
    });
    const mapping = await prisma.externalRecordMapping.findFirst({
      where: {
        workspaceId: req.workspaceId,
        entityType: 'message',
        internalId: { in: messages.map((m) => m.id) },
      },
      orderBy: { createdAt: 'desc' },
      select: { integrationId: true },
    });
    if (!mapping) return null;
    return prisma.integration.findFirst({
      where: {
        id: mapping.integrationId,
        organizationId: req.organizationId,
        workspaceId: req.workspaceId,
        provider: { in: this.supportedProviders },
      },
      include: connectionInclude,
    });
  }

  /** What makes the message an answer in the customer's thread. */
  protected async threadFields(
    _req: OutboundMessageRequest,
    _provider: IntegrationProvider
  ): Promise<Partial<SendEmailInput>> {
    return {};
  }

  protected async afterSend(
    _req: OutboundMessageRequest,
    _response?: Record<string, unknown>
  ): Promise<void> {}

  private async logDeliveryEvent(input: {
    organizationId: string;
    workspaceId: string;
    integrationId: string;
    level: 'info' | 'error';
    action: string;
    message: string;
  }) {
    await prisma.integrationLog
      .create({
        data: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          integrationId: input.integrationId,
          level: input.level,
          action: input.action,
          message: input.message.slice(0, 500),
        },
      })
      .catch(() => {});
  }

  async sendMessage(req: OutboundMessageRequest): Promise<OutboundMessageResult> {
    // A-16: first, before any integration lookup, token refresh or provider call. Returned, not
    // thrown: a throw after the outbox reserve would be recorded as "may have been sent".
    const blocked = outboundSendBlockReason(req.organizationId);
    if (blocked) {
      logger.warn(
        { organizationId: req.organizationId, workspaceId: req.workspaceId, channel: this.channel, reason: blocked },
        'outbound.send_blocked_non_production'
      );
      return {
        delivered: false,
        requiresConnection: false,
        providerName: this.channel,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: OUTBOUND_DISABLED_CODE,
        errorMessage: OUTBOUND_DISABLED_MESSAGE,
      };
    }

    if (!req.bodyText?.trim()) {
      return {
        delivered: false,
        requiresConnection: false,
        providerName: this.channel,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'INVALID_PAYLOAD',
        errorMessage: 'Message bodyText cannot be empty.',
      };
    }

    if (this.channel === 'email' && !EMAIL_RE.test(req.recipientAddress?.trim() || '')) {
      return {
        delivered: false,
        requiresConnection: false,
        providerName: this.channel,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'INVALID_PAYLOAD',
        errorMessage: `Invalid recipient email address: "${req.recipientAddress}"`,
      };
    }

    // Idempotency check: never send twice for the same completed idempotencyKey
    if (req.idempotencyKey) {
      const prior = await prisma.message.findUnique({
        where: { idempotencyKey: req.idempotencyKey },
        select: {
          deliveryStatus: true,
          externalMessageId: true,
          providerName: true,
        },
      });
      if (prior && (prior.deliveryStatus === 'SENT' || prior.deliveryStatus === 'DELIVERED')) {
        return {
          delivered: true,
          requiresConnection: false,
          providerName: prior.providerName ?? this.channel,
          externalMessageId: prior.externalMessageId ?? undefined,
          deliveryStatus: 'SENT',
        };
      }
    }

    const active = await this.findConnection(req);

    if (!active) {
      return {
        delivered: false,
        requiresConnection: true,
        providerName: this.channel,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'MISSING_CONNECTION',
        errorMessage: `No connected ${this.channel} integration found. Connect a supported provider (${this.supportedProviders.join(', ')}) before sending outbound messages.`,
      };
    }

    if (active.status !== 'CONNECTED') {
      return {
        delivered: false,
        requiresConnection: true,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'MISSING_CONNECTION',
        errorMessage: `${active.displayName} needs to be reconnected in Integrations before you can reply from it.`,
      };
    }

    const adapter = getProviderAdapter(active.provider);
    if (!adapter?.sendMessage) {
      await this.logDeliveryEvent({
        organizationId: req.organizationId,
        workspaceId: req.workspaceId,
        integrationId: active.id,
        level: 'error',
        action: 'SEND_NOT_IMPLEMENTED',
        message: `Outbound delivery not implemented for provider ${active.provider}.`,
      });
      return {
        delivered: false,
        requiresConnection: false,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'NOT_IMPLEMENTED',
        errorMessage: `Provider ${active.provider} does not support automated outbound message dispatch (NOT_IMPLEMENTED).`,
      };
    }

    // S-3: a read-only Gmail grant cannot send; fail before any token refresh or Google call.
    const grantedScope = active.oauthTokens[0]?.scope;
    if (active.provider === 'GMAIL' && grantedScope && !grantedScope.split(/\s+/).some((s) => s === GMAIL_SEND_SCOPE || s === GMAIL_MODIFY_SCOPE)) {
      return {
        delivered: false,
        requiresConnection: false,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'SEND_SCOPE_NOT_GRANTED',
        errorMessage: 'This Gmail connection is read-only. Sending needs Gmail send permission, which has not been granted.',
      };
    }

    const creds: Record<string, string> = {};
    if (active.credentials[0]) {
      try {
        Object.assign(
          creds,
          JSON.parse(decryptSecret(active.credentials[0].encryptedPayload, env.ENCRYPTION_KEY))
        );
      } catch {
        return {
          delivered: false,
          requiresConnection: true,
          providerName: active.provider,
          deliveryStatus: 'FAILED',
          retryable: false,
          failureCode: 'MISSING_CREDENTIALS',
          errorMessage: `Failed to decrypt stored credentials for ${active.provider}. Re-enter credentials.`,
        };
      }
    }

    if (active.oauthTokens[0]) {
      try {
        creds.accessToken = await getAccessToken(active.id);
      } catch (err) {
        // getAccessToken already asked for a new sign-in if the old one was refused. Anything else
        // (network, provider outage) passes by itself, so the mailbox stays connected.
        const msg = err instanceof Error ? err.message : 'OAuth token refresh failed';
        const refused = err instanceof AppError;
        await this.logDeliveryEvent({
          organizationId: req.organizationId,
          workspaceId: req.workspaceId,
          integrationId: active.id,
          level: 'error',
          action: 'TOKEN_REFRESH_FAILED',
          message: msg,
        });
        return {
          delivered: false,
          requiresConnection: false,
          providerName: active.provider,
          deliveryStatus: 'FAILED',
          ...(refused ? { httpStatus: 401 } : {}),
          retryable: !refused,
          failureCode: refused ? 'PROVIDER_AUTH_FAILED' : 'PROVIDER_TRANSIENT_ERROR',
          errorMessage: msg,
        };
      }
    }

    const validation = adapter.validateCredentials(creds);
    if (!validation.valid) {
      await this.logDeliveryEvent({
        organizationId: req.organizationId,
        workspaceId: req.workspaceId,
        integrationId: active.id,
        level: 'error',
        action: 'SEND_MISSING_CREDENTIALS',
        message: validation.reason ?? 'Missing required provider credentials.',
      });
      return {
        delivered: false,
        requiresConnection: true,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        retryable: false,
        failureCode: 'MISSING_CREDENTIALS',
        errorMessage:
          validation.reason ??
          `No valid credentials stored for connected provider ${active.provider}.`,
      };
    }

    const thread = await this.threadFields(req, active.provider);

    const cancelled = await req.beforeDispatch?.();
    if (cancelled) {
      return {
        delivered: false,
        requiresConnection: false,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        retryable: false,
        cancelledBeforeDispatch: cancelled,
        errorMessage: `Send cancelled before dispatch: ${cancelled}`,
      };
    }
    const senderEmail = req.fromEmail ?? active.accounts[0]?.accountEmail ?? creds.fromEmail;
    const providerResult = await adapter.sendMessage(creds, {
      accessToken: creds.accessToken ?? '',
      fromEmail: senderEmail ?? undefined,
      senderEmail: senderEmail ?? undefined,
      to: req.recipientAddress.trim(),
      subject: req.subject?.trim() || 'Follow-up',
      bodyText: req.bodyText,
      bodyHtml: req.bodyHtml,
      threadId: req.threadId,
      inReplyTo: req.inReplyTo,
      campaignId: req.campaignId,
      emailStatsId: req.emailStatsId,
      replyToUuid: req.replyToUuid,
      contactId: req.contactId,
      replyToActivityId: req.replyToActivityId,
      idempotencyKey: req.idempotencyKey,
      automated: req.automated,
      ...thread,
    });

    if (!providerResult.delivered) {
      // A throttle answered with 403 (Gmail) is not a credentials problem: never disconnect for it.
      const isAuthError =
        (providerResult.httpStatus === 401 ||
          // HeyReach answers 403 when one LinkedIn profile can't write; its key still works
          (providerResult.httpStatus === 403 && active.provider !== 'HEYREACH')) &&
        !providerResult.rateLimited;
      if (isAuthError) {
        await prisma.integration.update({
          where: { id: active.id },
          data: {
            status: 'ERROR',
            lastError: (providerResult.error ?? 'Provider rejected credentials').slice(0, 300),
          },
        });
      }

      await this.logDeliveryEvent({
        organizationId: req.organizationId,
        workspaceId: req.workspaceId,
        integrationId: active.id,
        level: 'error',
        action: 'MESSAGE_SEND_FAILED',
        message: providerResult.error ?? `${active.provider} send failed`,
      });

      const failureCode: OutboundFailureCode = isAuthError
        ? 'PROVIDER_AUTH_FAILED'
        : providerResult.outcomeUnknown
          ? 'PROVIDER_OUTCOME_UNKNOWN'
          : providerResult.rateLimited
          ? 'PROVIDER_RATE_LIMITED'
          : providerResult.retryable
            ? 'PROVIDER_TRANSIENT_ERROR'
            : 'PROVIDER_PERMANENT_ERROR';

      return {
        delivered: false,
        requiresConnection: false,
        providerName: active.provider,
        deliveryStatus: 'FAILED',
        httpStatus: providerResult.httpStatus,
        retryable: Boolean(providerResult.retryable) && !providerResult.outcomeUnknown,
        rateLimited: Boolean(providerResult.rateLimited),
        outcomeUnknown: Boolean(providerResult.outcomeUnknown),
        failureCode,
        errorMessage: providerResult.error ?? `${active.provider} outbound send failed`,
      };
    }

    await this.afterSend(req, providerResult.rawResponse).catch(() => {});
    await this.logDeliveryEvent({
      organizationId: req.organizationId,
      workspaceId: req.workspaceId,
      integrationId: active.id,
      level: 'info',
      action: 'MESSAGE_SENT',
      message: `Dispatched outbound message via ${active.provider}${providerResult.externalMessageId ? ` (externalId=${providerResult.externalMessageId})` : ''}`,
    });

    return {
      delivered: true,
      requiresConnection: false,
      providerName: active.provider,
      externalMessageId: providerResult.externalMessageId,
      deliveryStatus: providerResult.deliveryStatus ?? 'SENT',
      httpStatus: providerResult.httpStatus ?? 200,
    };
  }
}

const MAILBOX_PROVIDERS: IntegrationProvider[] = ['GMAIL', 'OUTLOOK'];

/** Answers from the mailbox, and in the thread, that the customer wrote to. */
class EmailChannelAdapter extends BaseChannelAdapter {
  protected async findConnection(req: OutboundMessageRequest) {
    return (
      (await this.connectionOfThread(req)) ??
      (await prisma.integration.findFirst({
        where: {
          organizationId: req.organizationId,
          workspaceId: req.workspaceId,
          provider: { in: MAILBOX_PROVIDERS },
          status: 'CONNECTED',
        },
        include: connectionInclude,
        orderBy: { createdAt: 'asc' },
      })) ??
      super.findConnection(req)
    );
  }

  protected async threadFields(req: OutboundMessageRequest, provider: IntegrationProvider) {
    if (!req.conversationId || !MAILBOX_PROVIDERS.includes(provider)) return {};
    const replyingTo = await prisma.message.findFirst({
      where: {
        conversationId: req.conversationId,
        direction: 'INBOUND',
        externalMessageId: { not: null },
        providerName: provider,
      },
      orderBy: { sentAt: 'desc' },
      select: { externalMessageId: true, metadata: true },
    });
    if (!replyingTo) return {};
    const rfcMessageId = (replyingTo.metadata as { rfcMessageId?: string } | null)?.rfcMessageId;
    const subject = req.subject?.trim() || '(No Subject)';
    return {
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
      ...(rfcMessageId ? { inReplyTo: rfcMessageId, references: rfcMessageId } : {}),
      ...(provider === 'OUTLOOK' ? { replyToMessageId: replyingTo.externalMessageId! } : {}),
    };
  }

  protected async afterSend(req: OutboundMessageRequest, response?: Record<string, unknown>) {
    // So the customer's answer lands in this conversation
    if (req.conversationId && !req.threadId && typeof response?.threadId === 'string') {
      await prisma.conversation.update({
        where: { id: req.conversationId },
        data: { externalThreadId: response.threadId },
      });
    }
  }
}

/** Answers from the LinkedIn profile that the person wrote to. */
class LinkedInChannelAdapter extends BaseChannelAdapter {
  protected async findConnection(req: OutboundMessageRequest) {
    return (await this.connectionOfThread(req)) ?? super.findConnection(req);
  }
}

/** Where a reply in this conversation goes. */
export const recipientOf = (c: {
  channel: string;
  contact: { email: string | null; linkedinUrl: string | null };
}): string => (c.channel === 'linkedin' ? (c.contact.linkedinUrl ?? 'LinkedIn') : (c.contact.email ?? ''));

export const channelAdapters: Record<string, MessagingProviderAdapter> = {
  email: new EmailChannelAdapter('email', [
    'GMAIL',
    'OUTLOOK',
    'SMARTLEAD',
    'INSTANTLY',
    'LEMLIST',
    'EMAIL_BISON',
    'PLUSVIBE',
    'SMTP_IMAP',
  ]),
  linkedin: new LinkedInChannelAdapter('linkedin', [
    'HEYREACH',
  ]),
  whatsapp: new BaseChannelAdapter('whatsapp', ['WHATSAPP_BUSINESS']),
  webhook: new BaseChannelAdapter('webhook', ['WEBHOOK']),
};

export function getChannelAdapter(channel: string): MessagingProviderAdapter {
  return channelAdapters[channel.toLowerCase()] ?? channelAdapters.webhook;
}

export const stage2DisabledAIStatus = {
  enabled: false,
  stage: 'Stage 3',
  message:
    'AI response generation and intent classification are live when an AI provider is configured.',
};
