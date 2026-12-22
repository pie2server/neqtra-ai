import { prisma, type AIProviderType } from '@neqtra/database';
import { AppError, decryptSecret } from '@neqtra/shared';
import {
  AIIntelligenceEngine,
  HttpAIProviderTransport,
  type AICompletionTransport,
  type AIProviderRuntimeConfig,
  type ProviderFetch,
  type ProviderKind,
} from '@neqtra/ai-engine';
import { secureFetch, type SecureFetchInit } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { allowsPrivateNetworkFor } from '../../lib/ssrf.js';
import { logger } from '../../lib/logger.js';

/** Every AI provider call (tenant or platform configured) goes through the outbound boundary. */
const aiProviderFetch: ProviderFetch = (url, init, { providerType }) =>
  secureFetch(url, {
    ...(init as SecureFetchInit),
    allowPrivateNetwork: allowsPrivateNetworkFor(providerType),
    maxRedirects: 0,
  });

let activeTransport: AICompletionTransport = new HttpAIProviderTransport(aiProviderFetch);

/**
 * Strictly for automated tests (NODE_ENV=test) to inject MockAIProviderTransport.
 */
export function setAITransportForTests(transport: AICompletionTransport): void {
  if (env.NODE_ENV !== 'test') {
    throw new Error('Test transport injection is only permitted in NODE_ENV=test');
  }
  activeTransport = transport;
}

/**
 * Maps a provider/transport failure to a safe category. Provider response bodies can echo
 * request data (OpenAI 401s include a masked key), so they never leave the server log.
 */
export function safeProviderFailureReason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  if (/api key is not configured/i.test(message)) return 'API key is not configured';
  if (name === 'OutboundRequestBlockedError') return 'endpoint blocked by network policy';
  if (name === 'TimeoutError' || name === 'AbortError' || /timed? ?out/i.test(message)) return 'request timed out';
  const status = message.match(/error \((\d{3})\)/i)?.[1];
  if (status) return `HTTP ${status}`;
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|fetch failed/i.test(message)) return 'endpoint unreachable';
  return 'request failed';
}

/** Converts provider failures into a recoverable 502; AppErrors (credits, config) pass through. */
function withSafeProviderErrors(transport: AICompletionTransport): AICompletionTransport {
  return {
    testConnection: (config) => transport.testConnection(config),
    complete: async (req) => {
      try {
        return await transport.complete(req);
      } catch (err) {
        if (err instanceof AppError) throw err;
        logger.warn(
          { err, providerType: req.config.providerType, modelKey: req.config.modelKey },
          'AI provider call failed'
        );
        throw new AppError(
          502,
          'AI_PROVIDER_ERROR',
          `AI provider ${req.config.providerType} failed: ${safeProviderFailureReason(err)}`
        );
      }
    },
  };
}

export function getAIEngine(): AIIntelligenceEngine {
  return new AIIntelligenceEngine(withSafeProviderErrors(activeTransport));
}

function getEnvApiKey(type: AIProviderType): string | undefined {
  if (type === 'OPENAI') return process.env.OPENAI_API_KEY || undefined;
  if (type === 'GEMINI') return process.env.GEMINI_API_KEY || undefined;
  if (type === 'ANTHROPIC') return process.env.ANTHROPIC_API_KEY || undefined;
  return undefined;
}

export async function resolveProviderRuntimeConfig(input: {
  organizationId: string;
  providerId?: string | null;
  modelKey?: string | null;
  temperature?: number;
  maxOutputTokens?: number;
  fallbackModelKey?: string | null;
}): Promise<AIProviderRuntimeConfig> {
  const provider = input.providerId
    ? await prisma.aIProvider.findFirst({
        where: {
          id: input.providerId,
          OR: [{ organizationId: input.organizationId }, { organizationId: null }],
          isEnabled: true,
        },
        include: { models: { where: { isEnabled: true }, take: 1 } },
      })
    : await prisma.aIProvider.findFirst({
        where: {
          OR: [{ organizationId: input.organizationId }, { organizationId: null }],
          isEnabled: true,
        },
        // The tenant's own provider wins; platform providers (organizationId NULL) are only the fallback.
        orderBy: [
          { organizationId: { sort: 'desc', nulls: 'last' } },
          { isDefault: 'desc' },
          { updatedAt: 'desc' },
        ],
        include: { models: { where: { isEnabled: true }, take: 1 } },
      });

  if (!provider) {
    throw new AppError(
      422,
      'AI_PROVIDER_NOT_CONFIGURED',
      'No enabled AI provider found. Configure a provider in AI Settings first.'
    );
  }

  let apiKey: string | undefined;
  if (provider.encryptedApiKey) {
    apiKey = decryptSecret(provider.encryptedApiKey, env.ENCRYPTION_KEY);
  } else {
    apiKey = getEnvApiKey(provider.type);
  }

  const defaultModel =
    input.modelKey ||
    provider.defaultModelKey ||
    provider.models[0]?.modelKey ||
    (provider.type === 'GEMINI'
      ? 'gemini-2.0-flash'
      : provider.type === 'ANTHROPIC'
        ? 'claude-3-5-sonnet-latest'
        : provider.type === 'OLLAMA'
          ? 'llama3.2'
          : 'gpt-4o-mini');

  return {
    providerType: provider.type as ProviderKind,
    apiKey,
    baseUrl: provider.baseUrl || (provider.type === 'OLLAMA' ? process.env.OLLAMA_BASE_URL : null),
    modelKey: defaultModel,
    fallbackModelKey: input.fallbackModelKey ?? provider.fallbackModelKey,
    timeoutMs: provider.timeoutMs,
    temperature: input.temperature ?? provider.defaultTemperature,
    maxOutputTokens: Math.min(input.maxOutputTokens ?? 800, provider.maxTokensLimit),
  };
}

export async function isAnyAIProviderConfigured(
  organizationId: string
): Promise<{ configured: boolean; reason?: string }> {
  const provider = await prisma.aIProvider.findFirst({
    where: {
      OR: [{ organizationId }, { organizationId: null }],
      isEnabled: true,
    },
    orderBy: [
      { organizationId: { sort: 'desc', nulls: 'last' } },
      { isDefault: 'desc' },
      { updatedAt: 'desc' },
    ],
    select: {
      id: true,
      type: true,
      name: true,
      encryptedApiKey: true,
      baseUrl: true,
    },
  });

  if (!provider) {
    return {
      configured: false,
      reason: 'No enabled AI provider found. Configure an API key in Settings -> BYOK / AI Settings.',
    };
  }

  let ready = false;
  if (provider.type === 'OLLAMA') {
    const rawUrl = provider.baseUrl || process.env.OLLAMA_BASE_URL;
    if (rawUrl) {
      const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::|\/|$)/i.test(
        rawUrl.trim()
      );
      ready = !isLocalhost || Boolean(env.OLLAMA_ALLOW_PRIVATE_NETWORK);
    }
  } else {
    ready = Boolean(provider.encryptedApiKey) || Boolean(getEnvApiKey(provider.type));
  }

  if (!ready) {
    return {
      configured: false,
      reason: `${provider.name} has no API key configured yet. Add a provider key in Settings -> BYOK / AI Settings.`,
    };
  }

  return { configured: true };
}

export interface AICreditReservation {
  organizationId: string;
  workspaceId: string | null;
  creditsReserved: number;
  alreadyCommitted: boolean;
  released: boolean;
}

/**
 * Enforces workspace ownership, USD budget caps, subscription status,
 * AND atomically reserves AI credits BEFORE invoking external LLMs so
 * concurrent requests can never overspend or drive credits negative.
 */
export async function reserveAICreditsAndBudget(
  organizationId: string,
  workspaceId?: string | null,
  options?: { creditsCost?: number; idempotencyKey?: string }
): Promise<AICreditReservation> {
  const creditsCost = Math.max(1, Math.floor(options?.creditsCost ?? 1));

  // Enforce workspace-to-organization ownership when workspaceId is provided
  if (workspaceId) {
    const ws = await prisma.workspace.findFirst({
      where: { id: workspaceId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!ws) {
      throw new AppError(
        403,
        'WORKSPACE_ACCESS_DENIED',
        'Workspace does not belong to the authenticated organization subscription.'
      );
    }
  }

  // Idempotent duplicate request check: already-completed event does not reserve again
  if (options?.idempotencyKey) {
    const existing = await prisma.aIUsageRecord.findUnique({
      where: { idempotencyKey: options.idempotencyKey },
      select: { id: true, success: true },
    });
    if (existing?.success) {
      return {
        organizationId,
        workspaceId: workspaceId ?? null,
        creditsReserved: 0,
        alreadyCommitted: true,
        released: true,
      };
    }
  }

  // 1. Check hard daily / monthly USD budget rules (throws 429)
  const budget = await prisma.aIUsageBudget.findFirst({
    where: {
      organizationId,
      ...(workspaceId ? { OR: [{ workspaceId }, { workspaceId: null }] } : { workspaceId: null }),
    },
    orderBy: { workspaceId: 'desc' },
  });

  if (budget && budget.hardThrottle) {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const [dailyAgg, monthlyAgg] = await Promise.all([
      prisma.aIUsageRecord.aggregate({
        where: { organizationId, createdAt: { gte: startOfDay } },
        _sum: { estimatedCostUsd: true },
      }),
      prisma.aIUsageRecord.aggregate({
        where: { organizationId, createdAt: { gte: startOfMonth } },
        _sum: { estimatedCostUsd: true },
      }),
    ]);

    const dailySpend = dailyAgg._sum.estimatedCostUsd ?? 0;
    const monthlySpend = monthlyAgg._sum.estimatedCostUsd ?? 0;

    if (dailySpend >= budget.dailyLimitUsd) {
      throw new AppError(
        429,
        'AI_DAILY_BUDGET_EXCEEDED',
        `Daily AI budget limit ($${budget.dailyLimitUsd.toFixed(2)}) reached for this organization.`
      );
    }
    if (monthlySpend >= budget.monthlyLimitUsd) {
      throw new AppError(
        429,
        'AI_MONTHLY_BUDGET_EXCEEDED',
        `Monthly AI budget limit ($${budget.monthlyLimitUsd.toFixed(2)}) reached for this organization.`
      );
    }
  }

  // 2. Enforce active subscription status + atomic conditional credit reservation
  const sub = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { id: true, status: true, creditsRemaining: true, gracePeriodEndsAt: true },
  });

  if (!sub) {
    throw new AppError(
      402,
      'SUBSCRIPTION_REQUIRED',
      'An active organization subscription is required to use AI capabilities.'
    );
  }

  const pastDueWithinGrace =
    sub.status === 'PAST_DUE' && (!sub.gracePeriodEndsAt || sub.gracePeriodEndsAt > new Date());
  if (!['TRIALING', 'ACTIVE'].includes(sub.status) && !pastDueWithinGrace) {
    throw new AppError(
      402,
      'SUBSCRIPTION_INACTIVE',
      `Subscription status (${sub.status}) does not allow AI execution. Please renew your plan.`
    );
  }

  const claimed = await prisma.subscription.updateMany({
    where: {
      organizationId,
      status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] },
      creditsRemaining: { gte: creditsCost },
    },
    data: { creditsRemaining: { decrement: creditsCost } },
  });

  if (claimed.count !== 1) {
    throw new AppError(
      402,
      'INSUFFICIENT_AI_CREDITS',
      `Insufficient AI credits remaining (${sub.creditsRemaining} remaining, ${creditsCost} required). Upgrade your plan or add AI credits.`
    );
  }

  return {
    organizationId,
    workspaceId: workspaceId ?? null,
    creditsReserved: creditsCost,
    alreadyCommitted: false,
    released: false,
  };
}

/**
 * Releases reserved AI credits back to Subscription.creditsRemaining when an AI call fails.
 * Safe against duplicate release calls.
 */
export async function releaseAICreditReservation(reservation: AICreditReservation): Promise<void> {
  if (reservation.released || reservation.creditsReserved <= 0) return;
  reservation.released = true;
  await prisma.subscription.updateMany({
    where: { organizationId: reservation.organizationId },
    data: { creditsRemaining: { increment: reservation.creditsReserved } },
  });
}

/**
 * Backwards-compatible pre-flight budget check (validates USD caps, subscription & available balance).
 */
export async function enforceAIUsageBudget(
  organizationId: string,
  workspaceId?: string | null
): Promise<void> {
  const res = await reserveAICreditsAndBudget(organizationId, workspaceId, { creditsCost: 1 });
  // Release immediately if caller invokes legacy enforce-only without metered wrapper;
  // metered callers should use executeMeteredAICall() or reserveAICreditsAndBudget().
  await releaseAICreditReservation(res);
}

/**
 * Wraps an AI execution block in atomic credit reservation + automatic failure refund.
 */
export async function executeMeteredAICall<T>(
  input: {
    organizationId: string;
    workspaceId?: string | null;
    creditsCost?: number;
    idempotencyKey?: string;
  },
  fn: (ctx: { alreadyCommitted: boolean }) => Promise<T>
): Promise<{ result: T; creditsAlreadyReserved: boolean }> {
  const reservation = await reserveAICreditsAndBudget(input.organizationId, input.workspaceId, {
    creditsCost: input.creditsCost,
    idempotencyKey: input.idempotencyKey,
  });

  try {
    const result = await fn({ alreadyCommitted: reservation.alreadyCommitted });
    return {
      result,
      creditsAlreadyReserved: !reservation.alreadyCommitted && reservation.creditsReserved > 0,
    };
  } catch (err) {
    await releaseAICreditReservation(reservation);
    throw err;
  }
}

export async function recordAIUsage(input: {
  organizationId: string;
  workspaceId?: string | null;
  agentId?: string | null;
  userId?: string | null;
  providerType: AIProviderType;
  modelKey: string;
  requestType: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  estimatedCostUsd: number;
  latencyMs: number;
  success?: boolean;
  errorMessage?: string;
  creditsCost?: number;
  creditsAlreadyReserved?: boolean;
  idempotencyKey?: string;
}) {
  const isSuccess = input.success ?? true;
  const creditsCost = isSuccess ? Math.max(0, Math.floor(input.creditsCost ?? 1)) : 0;

  if (input.workspaceId) {
    const ws = await prisma.workspace.findFirst({
      where: { id: input.workspaceId, organizationId: input.organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!ws) {
      throw new AppError(
        403,
        'WORKSPACE_ACCESS_DENIED',
        'Workspace does not belong to organization subscription'
      );
    }
  }

  try {
    return await prisma.$transaction(async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.aIUsageRecord.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existing) {
          if (input.creditsAlreadyReserved && creditsCost > 0) {
            await tx.subscription.updateMany({
              where: { organizationId: input.organizationId },
              data: { creditsRemaining: { increment: creditsCost } },
            });
          }
          return existing;
        }
      }

      if (isSuccess && creditsCost > 0 && !input.creditsAlreadyReserved) {
        const deducted = await tx.subscription.updateMany({
          where: {
            organizationId: input.organizationId,
            status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] },
            creditsRemaining: { gte: creditsCost },
          },
          data: { creditsRemaining: { decrement: creditsCost } },
        });
        if (deducted.count !== 1) {
          throw new AppError(
            402,
            'INSUFFICIENT_AI_CREDITS',
            'Insufficient AI credits remaining for this organization subscription.'
          );
        }
      }

      if (!isSuccess && input.creditsAlreadyReserved && (input.creditsCost ?? 1) > 0) {
        await tx.subscription.updateMany({
          where: { organizationId: input.organizationId },
          data: { creditsRemaining: { increment: Math.max(1, Math.floor(input.creditsCost ?? 1)) } },
        });
      }

      return tx.aIUsageRecord.create({
        data: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId ?? null,
          agentId: input.agentId ?? null,
          userId: input.userId ?? null,
          providerType: input.providerType,
          modelKey: input.modelKey,
          requestType: input.requestType,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          cachedTokens: input.cachedTokens ?? 0,
          estimatedCostUsd: input.estimatedCostUsd,
          latencyMs: input.latencyMs,
          creditsDeducted: creditsCost,
          idempotencyKey: input.idempotencyKey ?? null,
          success: isSuccess,
          errorMessage: input.errorMessage ?? null,
        },
      });
    });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002' && input.idempotencyKey) {
      if (input.creditsAlreadyReserved && creditsCost > 0) {
        await prisma.subscription.updateMany({
          where: { organizationId: input.organizationId },
          data: { creditsRemaining: { increment: creditsCost } },
        });
      }
      const existing = await prisma.aIUsageRecord.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }
    throw err;
  }
}
