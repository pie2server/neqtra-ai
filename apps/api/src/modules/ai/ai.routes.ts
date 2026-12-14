import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma, type AIProviderType } from '@neqtra/database';
import { AppError, ForbiddenError, NotFoundError, encryptSecret } from '@neqtra/shared';
import { hasPermission, type Permission } from '@neqtra/types';
import {
  DEFAULT_AGENT_TEMPLATES,
  rankKnowledgeChunks,
  evaluateMessageSafety,
} from '@neqtra/ai-engine';
import { env } from '../../config/env.js';
import { allowsPrivateNetworkFor, assertSafeExternalUrl } from '../../lib/ssrf.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import {
  enforceAIUsageBudget,
  executeMeteredAICall,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from './ai.runtime.js';
import { getChannelAdapter } from '../../lib/adapters.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { processIncomingMessageLifecycle } from './agent-lifecycle.service.js';

export const aiRouter = Router();

aiRouter.use(requireAuth, requireTenantContext);

const PROVIDER_TYPES = [
  'OPENAI',
  'GEMINI',
  'ANTHROPIC',
  'OLLAMA',
  'OPENAI_COMPATIBLE',
] as const;

const AGENT_TYPES = [
  'SALES_REPLY',
  'LEAD_QUALIFICATION',
  'FOLLOW_UP',
  'MEETING_BOOKING',
  'CUSTOMER_SUPPORT',
  'LEAD_RESEARCH',
  'EMAIL_CLASSIFICATION',
] as const;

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

function sanitizeProvider(p: {
  id: string;
  organizationId: string | null;
  name: string;
  type: AIProviderType;
  baseUrl: string | null;
  encryptedApiKey: string | null;
  defaultModelKey: string | null;
  fallbackModelKey: string | null;
  timeoutMs: number;
  maxTokensLimit: number;
  defaultTemperature: number;
  status: string;
  lastTestedAt: Date | null;
  lastError: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  models?: unknown[];
}) {
  return {
    id: p.id,
    scope: p.organizationId ? 'organization' : 'platform',
    name: p.name,
    type: p.type,
    baseUrl: p.baseUrl,
    hasApiKey: Boolean(p.encryptedApiKey),
    defaultModelKey: p.defaultModelKey,
    fallbackModelKey: p.fallbackModelKey,
    timeoutMs: p.timeoutMs,
    maxTokensLimit: p.maxTokensLimit,
    defaultTemperature: p.defaultTemperature,
    status: p.status,
    lastTestedAt: p.lastTestedAt,
    lastError: p.lastError,
    isEnabled: p.isEnabled,
    isDefault: p.isDefault,
    models: p.models ?? [],
  };
}

// ============================================================================
// 1. AI PROVIDERS MANAGEMENT (ENCRYPTED CREDENTIALS, NEVER EXPOSED)
// ============================================================================

aiRouter.get(
  '/providers',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const providers = await prisma.aIProvider.findMany({
        where: {
          OR: [{ organizationId: req.tenant!.organizationId }, { organizationId: null }],
        },
        include: { models: { orderBy: { displayName: 'asc' } } },
        orderBy: [{ organizationId: 'desc' }, { name: 'asc' }],
      });
      res.json({ success: true, data: providers.map(sanitizeProvider) });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/providers',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          name: z.string().trim().min(2).max(80),
          type: z.enum(PROVIDER_TYPES),
          apiKey: z.string().trim().min(4).optional(),
          baseUrl: z.string().trim().url().optional().or(z.literal('')),
          defaultModelKey: z.string().trim().optional(),
          fallbackModelKey: z.string().trim().optional(),
          timeoutMs: z.coerce.number().int().min(2000).max(120000).default(30000),
          maxTokensLimit: z.coerce.number().int().min(128).max(32000).default(4096),
          defaultTemperature: z.coerce.number().min(0).max(2).default(0.3),
          isDefault: z.boolean().default(false),
        })
        .parse(req.body);

      if (input.baseUrl) {
        await assertSafeExternalUrl(input.baseUrl, { allowPrivate: allowsPrivateNetworkFor(input.type) });
      }

      const encryptedApiKey = input.apiKey
        ? encryptSecret(input.apiKey, env.ENCRYPTION_KEY)
        : null;

      if (input.isDefault) {
        await prisma.aIProvider.updateMany({
          where: { organizationId: req.tenant!.organizationId },
          data: { isDefault: false },
        });
      }

      const provider = await prisma.aIProvider.upsert({
        where: {
          organizationId_type: {
            organizationId: req.tenant!.organizationId,
            type: input.type,
          },
        },
        update: {
          name: input.name,
          ...(encryptedApiKey ? { encryptedApiKey } : {}),
          baseUrl: input.baseUrl || null,
          defaultModelKey: input.defaultModelKey ?? null,
          fallbackModelKey: input.fallbackModelKey ?? null,
          timeoutMs: input.timeoutMs,
          maxTokensLimit: input.maxTokensLimit,
          defaultTemperature: input.defaultTemperature,
          isDefault: input.isDefault,
          status: 'AWAITING_CREDENTIALS',
        },
        create: {
          organizationId: req.tenant!.organizationId,
          name: input.name,
          type: input.type,
          encryptedApiKey,
          baseUrl: input.baseUrl || null,
          defaultModelKey: input.defaultModelKey ?? null,
          fallbackModelKey: input.fallbackModelKey ?? null,
          timeoutMs: input.timeoutMs,
          maxTokensLimit: input.maxTokensLimit,
          defaultTemperature: input.defaultTemperature,
          isDefault: input.isDefault,
          status: 'AWAITING_CREDENTIALS',
        },
        include: { models: true },
      });

      res.status(201).json({ success: true, data: sanitizeProvider(provider) });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/providers/:id/test',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const provider = await prisma.aIProvider.findFirst({
        where: {
          id: String(req.params.id),
          OR: [{ organizationId: req.tenant!.organizationId }, { organizationId: null }],
        },
      });
      if (!provider) throw new NotFoundError('AIProvider');

      const runtime = await resolveProviderRuntimeConfig({
        organizationId: req.tenant!.organizationId,
        providerId: provider.id,
      });

      const result = await getAIEngine().testProvider(runtime);

      // Platform-wide providers are tested/updated only via /admin/ai/providers.
      if (provider.organizationId === req.tenant!.organizationId) {
        await prisma.aIProvider.update({
          where: { id: provider.id },
          data: {
            status: result.ok ? 'CONNECTED' : 'ERROR',
            lastTestedAt: new Date(),
            lastError: result.ok ? null : (result.error ?? 'Connection test failed'),
          },
        });
      }

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.patch(
  '/providers/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const provider = await prisma.aIProvider.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!provider) throw new NotFoundError('Organization AIProvider');

      const input = z
        .object({
          name: z.string().trim().min(2).max(80).optional(),
          apiKey: z.string().trim().min(4).optional(),
          baseUrl: z.string().trim().nullable().optional(),
          defaultModelKey: z.string().trim().nullable().optional(),
          fallbackModelKey: z.string().trim().nullable().optional(),
          timeoutMs: z.coerce.number().int().min(2000).max(120000).optional(),
          maxTokensLimit: z.coerce.number().int().min(128).max(32000).optional(),
          defaultTemperature: z.coerce.number().min(0).max(2).optional(),
          isEnabled: z.boolean().optional(),
          isDefault: z.boolean().optional(),
        })
        .parse(req.body);

      if (input.baseUrl) {
        await assertSafeExternalUrl(input.baseUrl, { allowPrivate: allowsPrivateNetworkFor(provider.type) });
      }

      const updated = await prisma.aIProvider.update({
        where: { id: provider.id },
        data: {
          name: input.name,
          ...(input.apiKey
            ? { encryptedApiKey: encryptSecret(input.apiKey, env.ENCRYPTION_KEY) }
            : {}),
          baseUrl: input.baseUrl,
          defaultModelKey: input.defaultModelKey,
          fallbackModelKey: input.fallbackModelKey,
          timeoutMs: input.timeoutMs,
          maxTokensLimit: input.maxTokensLimit,
          defaultTemperature: input.defaultTemperature,
          isEnabled: input.isEnabled,
          isDefault: input.isDefault,
        },
        include: { models: true },
      });

      res.json({ success: true, data: sanitizeProvider(updated) });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.delete(
  '/providers/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const provider = await prisma.aIProvider.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!provider) throw new NotFoundError('Organization AIProvider');
      await prisma.aIProvider.delete({ where: { id: provider.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2. AI AGENT TEMPLATES & AGENT BUILDER (WITH VERSIONING + LIFECYCLE)
// ============================================================================

aiRouter.get('/templates', requirePermission('agents:read'), (_req, res) => {
  res.json({ success: true, data: DEFAULT_AGENT_TEMPLATES });
});

aiRouter.get(
  '/agents',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const includeArchived = req.query.archived === 'true';
      const agents = await prisma.aIAgent.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          deletedAt: null,
          ...(includeArchived ? { status: 'ARCHIVED' } : { status: { not: 'ARCHIVED' } }),
        },
        include: {
          configuration: true,
          model: { include: { provider: { select: { id: true, name: true, type: true } } } },
          policies: true,
          _count: { select: { executions: true, approvals: true, versions: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: agents });
    } catch (err) {
      next(err);
    }
  }
);

const jsonRecordSchema = z.record(z.any()).optional();

aiRouter.post(
  '/agents',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          name: z.string().trim().min(2).max(100),
          description: z.string().max(500).optional(),
          category: z.string().trim().default('sales'),
          type: z.enum(AGENT_TYPES).default('SALES_REPLY'),
          executionMode: z
            .enum(['SUGGEST_ONLY', 'APPROVAL_REQUIRED', 'AUTONOMOUS'])
            .default('APPROVAL_REQUIRED'),
          modelId: z.string().uuid().optional().nullable(),
          businessPurpose: z.string().max(500).optional(),
          systemInstructions: z.string().trim().min(10).max(8000),
          communicationStyle: z.string().default('professional'),
          tone: z.string().default('professional'),
          supportedLanguages: z.array(z.string()).default(['en']),
          connectedChannels: z.array(z.string()).default(['email']),
          temperature: z.coerce.number().min(0).max(2).default(0.3),
          maxOutputTokens: z.coerce.number().int().min(100).max(4096).default(800),
          maxMessageLength: z.coerce.number().int().min(100).max(5000).default(1500),
          maxDailyActions: z.coerce.number().int().min(1).max(5000).default(100),
          dailyBudgetUsd: z.coerce.number().min(0.1).max(1000).default(10),
          workingHours: jsonRecordSchema,
          automationRules: jsonRecordSchema,
          escalationRules: jsonRecordSchema,
          approvalSettings: jsonRecordSchema,
          allowlistedTools: z
            .array(z.string())
            .default(['get_lead_details', 'search_knowledge', 'add_lead_note']),
        })
        .parse(req.body);

      const agent = await prisma.$transaction(async (tx) => {
        const created = await tx.aIAgent.create({
          data: {
            organizationId: req.tenant!.organizationId,
            workspaceId,
            modelId: input.modelId ?? null,
            name: input.name,
            description: input.description ?? null,
            category: input.category,
            type: input.type,
            executionMode: input.executionMode,
            status: 'DRAFT',
            currentVersion: 1,
            dailyBudgetUsd: input.dailyBudgetUsd,
            configuration: {
              create: {
                businessPurpose: input.businessPurpose ?? null,
                systemInstructions: input.systemInstructions,
                communicationStyle: input.communicationStyle,
                tone: input.tone,
                supportedLanguages: input.supportedLanguages,
                connectedChannels: input.connectedChannels,
                temperature: input.temperature,
                maxOutputTokens: input.maxOutputTokens,
                maxMessageLength: input.maxMessageLength,
                maxDailyActions: input.maxDailyActions,
                workingHours: (input.workingHours ?? undefined) as Prisma.InputJsonValue | undefined,
                automationRules: (input.automationRules ?? undefined) as Prisma.InputJsonValue | undefined,
                escalationRules: (input.escalationRules ?? undefined) as Prisma.InputJsonValue | undefined,
                approvalSettings: (input.approvalSettings ?? undefined) as Prisma.InputJsonValue | undefined,
                promptVersion: 1,
              },
            },
            policies: {
              create: {
                organizationId: req.tenant!.organizationId,
                workspaceId,
                allowlistedTools: input.allowlistedTools,
              },
            },
          },
          include: { configuration: true, policies: true },
        });

        await tx.agentVersion.create({
          data: {
            organizationId: req.tenant!.organizationId,
            agentId: created.id,
            version: 1,
            snapshot: input as Prisma.InputJsonValue,
            createdById: req.auth!.userId,
          },
        });

        return created;
      });

      res.status(201).json({ success: true, data: agent });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/agents/:id',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: {
          configuration: true,
          model: { include: { provider: { select: { id: true, name: true, type: true } } } },
          policies: true,
          versions: { orderBy: { version: 'desc' }, take: 15 },
          testSessions: { orderBy: { createdAt: 'desc' }, take: 10 },
        },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      res.json({ success: true, data: agent });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.patch(
  '/agents/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { configuration: true },
      });
      if (!existing) throw new NotFoundError('AIAgent');

      const input = z
        .object({
          name: z.string().trim().min(2).max(100).optional(),
          description: z.string().max(500).nullable().optional(),
          type: z.enum(AGENT_TYPES).optional(),
          executionMode: z.enum(['SUGGEST_ONLY', 'APPROVAL_REQUIRED', 'AUTONOMOUS']).optional(),
          modelId: z.string().uuid().nullable().optional(),
          businessPurpose: z.string().max(500).nullable().optional(),
          systemInstructions: z.string().trim().min(10).max(8000).optional(),
          communicationStyle: z.string().optional(),
          tone: z.string().optional(),
          supportedLanguages: z.array(z.string()).optional(),
          connectedChannels: z.array(z.string()).optional(),
          temperature: z.coerce.number().min(0).max(2).optional(),
          maxOutputTokens: z.coerce.number().int().min(100).max(4096).optional(),
          maxDailyActions: z.coerce.number().int().min(1).max(5000).optional(),
          dailyBudgetUsd: z.coerce.number().min(0.1).max(1000).optional(),
          workingHours: jsonRecordSchema,
          automationRules: jsonRecordSchema,
          escalationRules: jsonRecordSchema,
          approvalSettings: jsonRecordSchema,
          allowlistedTools: z.array(z.string()).optional(),
        })
        .parse(req.body);

      const nextVersion = existing.currentVersion + 1;

      const updated = await prisma.$transaction(async (tx) => {
        const agent = await tx.aIAgent.update({
          where: { id: existing.id },
          data: {
            name: input.name,
            description: input.description,
            type: input.type,
            executionMode: input.executionMode,
            modelId: input.modelId,
            dailyBudgetUsd: input.dailyBudgetUsd,
            currentVersion: nextVersion,
            configuration: {
              update: {
                businessPurpose: input.businessPurpose,
                systemInstructions: input.systemInstructions,
                communicationStyle: input.communicationStyle,
                tone: input.tone,
                supportedLanguages: input.supportedLanguages,
                connectedChannels: input.connectedChannels,
                temperature: input.temperature,
                maxOutputTokens: input.maxOutputTokens,
                maxDailyActions: input.maxDailyActions,
                workingHours: input.workingHours as Prisma.InputJsonValue | undefined,
                automationRules: input.automationRules as Prisma.InputJsonValue | undefined,
                escalationRules: input.escalationRules as Prisma.InputJsonValue | undefined,
                approvalSettings: input.approvalSettings as Prisma.InputJsonValue | undefined,
                promptVersion: nextVersion,
              },
            },
          },
          include: { configuration: true, policies: true },
        });

        if (input.allowlistedTools) {
          await tx.aIExecutionPolicy.upsert({
            where: { agentId: existing.id },
            update: { allowlistedTools: input.allowlistedTools },
            create: {
              organizationId: existing.organizationId,
              workspaceId: existing.workspaceId,
              agentId: existing.id,
              allowlistedTools: input.allowlistedTools,
            },
          });
        }

        await tx.agentVersion.create({
          data: {
            organizationId: existing.organizationId,
            agentId: existing.id,
            version: nextVersion,
            snapshot: { ...input, version: nextVersion } as Prisma.InputJsonValue,
            createdById: req.auth!.userId,
          },
        });

        return agent;
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.delete(
  '/agents/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!existing) throw new NotFoundError('AIAgent');

      await prisma.aIAgent.update({
        where: { id: existing.id },
        data: {
          status: 'ARCHIVED',
          deletedAt: new Date(),
        },
      });

      res.json({ success: true, data: { id: existing.id, deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/ai/agents/:id/test — Interactive Agent Playground (NEVER sends real messages!)
 */
aiRouter.post(
  '/agents/:id/test',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { configuration: true, model: true, policies: true },
      });
      if (!agent || !agent.configuration) throw new NotFoundError('AIAgent');

      const input = z
        .object({
          message: z.string().trim().min(1).max(4000),
          sessionId: z.string().uuid().optional(),
          contactName: z.string().default('Alex Prospect'),
          company: z.string().optional(),
          email: z.string().optional(),
          providerId: z.string().uuid().optional(),
          modelKey: z.string().optional(),
          temperature: z.coerce.number().min(0).max(2).optional(),
        })
        .parse(req.body);

      const { result: aiTestOut, creditsAlreadyReserved } = await executeMeteredAICall(
        { organizationId: agent.organizationId, workspaceId: agent.workspaceId, creditsCost: 1 },
        async () => {
          const runtime = await resolveProviderRuntimeConfig({
            organizationId: agent.organizationId,
            providerId: input.providerId ?? agent.model?.providerId,
            modelKey: input.modelKey ?? agent.model?.modelKey,
            temperature: input.temperature ?? agent.configuration!.temperature,
            maxOutputTokens: agent.configuration!.maxOutputTokens,
            fallbackModelKey: agent.configuration!.fallbackModelKey,
          });

          // Retrieve tenant-isolated approved knowledge chunks
          const chunks = await prisma.knowledgeChunk.findMany({
            where: {
              organizationId: agent.organizationId,
              document: { workspaceId: agent.workspaceId, status: 'READY' },
            },
            include: { document: { select: { id: true, title: true } } },
            take: 120,
          });

          const citations = rankKnowledgeChunks(
            input.message,
            chunks.map((c) => ({
              documentId: c.document.id,
              documentTitle: c.document.title,
              chunkIndex: c.chunkIndex,
              content: c.content,
              embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
            })),
            4
          );

          const engine = getAIEngine();
          const confidenceThreshold = agent.policies[0]?.confidenceThreshold ?? 0.75;
          const { classification, safety, completion: clsCompletion } = await engine.classifyMessage({
            config: runtime,
            messageText: input.message,
            confidenceThreshold,
          });

          const leadScore = engine.scoreLead({
            classification,
            email: input.email ?? 'alex@enterprise.io',
            company: input.company ?? 'Enterprise Corp',
            jobTitle: 'VP Sales',
            messageCount: 1,
          });

          const { reply, completion: replyCompletion } = await engine.generateReply({
            config: runtime,
            systemInstructions: agent.configuration!.systemInstructions,
            communicationStyle: agent.configuration!.communicationStyle,
            contactName: input.contactName,
            company: input.company,
            conversationHistory: [{ role: 'user', content: input.message }],
            knowledgeCitations: citations,
            maxMessageLength: agent.configuration!.maxMessageLength,
          });

          return { citations, classification, safety, clsCompletion, leadScore, reply, replyCompletion };
        }
      );

      const { citations, classification, safety, clsCompletion, leadScore, reply, replyCompletion } =
        aiTestOut;

      // Persist playground session + messages (strictly isolated from real customer Inbox)
      const session = input.sessionId
        ? await prisma.agentTestSession.findFirstOrThrow({
            where: { id: input.sessionId, organizationId: agent.organizationId },
          })
        : await prisma.agentTestSession.create({
            data: {
              organizationId: agent.organizationId,
              workspaceId: agent.workspaceId,
              agentId: agent.id,
              createdById: req.auth!.userId,
              title: input.message.slice(0, 60),
            },
          });

      await prisma.agentTestMessage.createMany({
        data: [
          { sessionId: session.id, role: 'user', content: input.message },
          {
            sessionId: session.id,
            role: 'assistant',
            content: reply,
            classification: classification as unknown as Prisma.InputJsonValue,
            leadScore: leadScore as unknown as Prisma.InputJsonValue,
            tokenUsage: {
              inputTokens: clsCompletion.inputTokens + replyCompletion.inputTokens,
              outputTokens: clsCompletion.outputTokens + replyCompletion.outputTokens,
            },
            estimatedCostUsd: clsCompletion.estimatedCostUsd + replyCompletion.estimatedCostUsd,
            safetyFlags: safety as unknown as Prisma.InputJsonValue,
          },
        ],
      });

      // Mark agent as tested so it is eligible for production activation
      await prisma.aIAgent.update({
        where: { id: agent.id },
        data: {
          testedAt: new Date(),
          ...(agent.status === 'DRAFT' ? { status: 'TESTING' } : {}),
        },
      });

      const totalInput = clsCompletion.inputTokens + replyCompletion.inputTokens;
      const totalOutput = clsCompletion.outputTokens + replyCompletion.outputTokens;
      const totalCost = Number(
        (clsCompletion.estimatedCostUsd + replyCompletion.estimatedCostUsd).toFixed(6)
      );

      await recordAIUsage({
        organizationId: agent.organizationId,
        workspaceId: agent.workspaceId,
        agentId: agent.id,
        userId: req.auth!.userId,
        providerType: replyCompletion.providerType,
        modelKey: replyCompletion.modelKey,
        requestType: 'playground_test',
        inputTokens: totalInput,
        outputTokens: totalOutput,
        estimatedCostUsd: totalCost,
        latencyMs: clsCompletion.latencyMs + replyCompletion.latencyMs,
        creditsAlreadyReserved,
      });

      res.json({
        success: true,
        data: {
          sessionId: session.id,
          reply,
          classification,
          leadScore,
          citations,
          safety,
          usage: {
            providerType: replyCompletion.providerType,
            modelKey: replyCompletion.modelKey,
            inputTokens: totalInput,
            outputTokens: totalOutput,
            estimatedCostUsd: totalCost,
            latencyMs: clsCompletion.latencyMs + replyCompletion.latencyMs,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/agents/:id/activate',
  requirePermission('agents:activate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      if (!agent.testedAt) {
        throw new AppError(
          400,
          'AGENT_TEST_REQUIRED',
          'Agent must be tested in the Playground at least once before activating for production.'
        );
      }

      const updated = await prisma.aIAgent.update({
        where: { id: agent.id },
        data: { status: 'ACTIVE' },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/agents/:id/pause',
  requirePermission('agents:activate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      const updated = await prisma.aIAgent.update({
        where: { id: agent.id },
        data: { status: 'PAUSED' },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/agents/:id/archive',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const agent = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!agent) throw new NotFoundError('AIAgent');
      const nextStatus = agent.status === 'ARCHIVED' ? 'PAUSED' : 'ARCHIVED';
      const updated = await prisma.aIAgent.update({
        where: { id: agent.id },
        data: { status: nextStatus },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/agents/:id/duplicate',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const source = await prisma.aIAgent.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { configuration: true, policies: true },
      });
      if (!source) throw new NotFoundError('AIAgent');

      const copy = await prisma.$transaction(async (tx) => {
        const created = await tx.aIAgent.create({
          data: {
            organizationId: source.organizationId,
            workspaceId: source.workspaceId,
            modelId: source.modelId,
            name: `${source.name} (Copy)`,
            description: source.description,
            category: source.category,
            type: source.type,
            executionMode: source.executionMode,
            status: 'DRAFT',
            currentVersion: 1,
            dailyBudgetUsd: source.dailyBudgetUsd,
            ...(source.configuration
              ? {
                  configuration: {
                    create: {
                      businessPurpose: source.configuration.businessPurpose,
                      systemInstructions: source.configuration.systemInstructions,
                      communicationStyle: source.configuration.communicationStyle,
                      tone: source.configuration.tone,
                      supportedLanguages: source.configuration.supportedLanguages,
                      connectedChannels: source.configuration.connectedChannels,
                      temperature: source.configuration.temperature,
                      maxOutputTokens: source.configuration.maxOutputTokens,
                      maxMessageLength: source.configuration.maxMessageLength,
                      fallbackModelKey: source.configuration.fallbackModelKey,
                      workingHours: (source.configuration.workingHours ?? undefined) as Prisma.InputJsonValue | undefined,
                      automationRules: (source.configuration.automationRules ?? undefined) as Prisma.InputJsonValue | undefined,
                      escalationRules: (source.configuration.escalationRules ?? undefined) as Prisma.InputJsonValue | undefined,
                      approvalSettings: (source.configuration.approvalSettings ?? undefined) as Prisma.InputJsonValue | undefined,
                      maxDailyActions: source.configuration.maxDailyActions,
                      promptVersion: 1,
                    },
                  },
                }
              : {}),
            ...(source.policies[0]
              ? {
                  policies: {
                    create: {
                      organizationId: source.organizationId,
                      workspaceId: source.workspaceId,
                      allowlistedTools: source.policies[0].allowlistedTools,
                      confidenceThreshold: source.policies[0].confidenceThreshold,
                    },
                  },
                }
              : {}),
          },
          include: { configuration: true, policies: true },
        });
        return created;
      });

      res.status(201).json({ success: true, data: copy });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/agents/:id/executions',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const executions = await prisma.agentExecution.findMany({
        where: {
          agentId: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: executions });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/agents/:id/redraft-history',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const approvals = await prisma.approvalRequest.findMany({
        where: {
          agentId: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          status: { in: ['APPROVED', 'EDITED_AND_APPROVED', 'REJECTED'] },
        },
        include: {
          conversation: {
            select: {
              id: true,
              subject: true,
              contact: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        take: 25,
      });
      res.json({ success: true, data: approvals });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 3. CLASSIFICATION, REPLY GENERATION & EXECUTION MODES
// ============================================================================

aiRouter.post(
  '/classify',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          messageText: z.string().trim().min(1).max(6000),
          conversationId: z.string().uuid().optional(),
          messageId: z.string().uuid().optional(),
        })
        .parse(req.body);

      const { result: clsOut, creditsAlreadyReserved } = await executeMeteredAICall(
        { organizationId: req.tenant!.organizationId, workspaceId, creditsCost: 1 },
        async () => {
          const runtime = await resolveProviderRuntimeConfig({
            organizationId: req.tenant!.organizationId,
          });
          return getAIEngine().classifyMessage({
            config: runtime,
            messageText: input.messageText,
          });
        }
      );
      const { classification, safety, completion } = clsOut;

      const record = await prisma.aIClassification.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          conversationId: input.conversationId ?? null,
          messageId: input.messageId ?? null,
          intent: classification.intent,
          sentiment: classification.sentiment,
          priority: classification.priority,
          confidence: classification.confidence,
          entities: classification.entities as Prisma.InputJsonValue,
          summary: classification.summary,
          recommendedAction: classification.recommended_action,
          requiresHumanReview: classification.requires_human_review,
          providerType: completion.providerType,
          modelKey: completion.modelKey,
        },
      });

      // If opt-out detected and conversationId provided, suppress contact marketing opt-out
      if (safety.optOutDetected && input.conversationId) {
        const conv = await prisma.conversation.findFirst({
          where: { id: input.conversationId, organizationId: req.tenant!.organizationId },
        });
        if (conv) {
          await prisma.contact.update({
            where: { id: conv.contactId },
            data: { optedOut: true },
          });
          await prisma.conversation.update({
            where: { id: conv.id },
            data: { intent: 'UNSUBSCRIBE' },
          });
        }
      }

      await recordAIUsage({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        userId: req.auth!.userId,
        providerType: completion.providerType,
        modelKey: completion.modelKey,
        requestType: 'classification',
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        estimatedCostUsd: completion.estimatedCostUsd,
        latencyMs: completion.latencyMs,
        creditsAlreadyReserved,
      });

      res.status(201).json({ success: true, data: { record, classification, safety } });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/classifications/:id',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const record = await prisma.aIClassification.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!record) throw new NotFoundError('AIClassification');
      res.json({ success: true, data: record });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/replies/generate',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          conversationId: z.string().uuid(),
          agentId: z.string().uuid().optional(),
          modifier: z
            .enum([
              'shorter',
              'longer',
              'more_professional',
              'friendlier',
              'more_persuasive',
              'translate',
            ])
            .optional(),
          targetLanguage: z.string().optional(),
        })
        .parse(req.body);

      const conversation = await prisma.conversation.findFirst({
        where: {
          id: input.conversationId,
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          contact: { include: { leads: { where: { deletedAt: null }, take: 1 } } },
          messages: { orderBy: { createdAt: 'asc' }, take: 12 },
        },
      });
      if (!conversation) throw new NotFoundError('Conversation');

      const agent = input.agentId
        ? await prisma.aIAgent.findFirst({
            where: {
              id: input.agentId,
              organizationId: req.tenant!.organizationId,
              deletedAt: null,
            },
            include: { configuration: true, model: true, policies: true },
          })
        : await prisma.aIAgent.findFirst({
            where: {
              organizationId: req.tenant!.organizationId,
              workspaceId: conversation.workspaceId,
              status: { in: ['ACTIVE', 'TESTING', 'DRAFT'] },
              deletedAt: null,
            },
            include: { configuration: true, model: true, policies: true },
            orderBy: { updatedAt: 'desc' },
          });

      const { result: genOut, creditsAlreadyReserved } = await executeMeteredAICall(
        {
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          creditsCost: 1,
        },
        async () => {
          const runtime = await resolveProviderRuntimeConfig({
            organizationId: conversation.organizationId,
            providerId: agent?.model?.providerId,
            modelKey: agent?.model?.modelKey,
            temperature: agent?.configuration?.temperature,
            maxOutputTokens: agent?.configuration?.maxOutputTokens,
          });

          const latestInbound =
            [...conversation.messages].reverse().find((m) => m.direction === 'INBOUND')?.bodyText ??
            conversation.subject ??
            'General inquiry';

          // Retrieve tenant-isolated RAG knowledge
          const chunks = await prisma.knowledgeChunk.findMany({
            where: {
              organizationId: conversation.organizationId,
              document: { workspaceId: conversation.workspaceId, status: 'READY' },
            },
            include: { document: { select: { id: true, title: true } } },
            take: 120,
          });
          const citations = rankKnowledgeChunks(
            latestInbound,
            chunks.map((c) => ({
              documentId: c.document.id,
              documentTitle: c.document.title,
              chunkIndex: c.chunkIndex,
              content: c.content,
              embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
            })),
            4
          );

          const engine = getAIEngine();
          const { classification, safety, completion: clsComp } = await engine.classifyMessage({
            config: runtime,
            messageText: latestInbound,
            confidenceThreshold: agent?.policies[0]?.confidenceThreshold ?? 0.75,
          });

          // Suppress marketing replies if contact opted out
          if (safety.optOutDetected || conversation.contact.optedOut) {
            await prisma.contact.update({
              where: { id: conversation.contactId },
              data: { optedOut: true },
            });
          }

          const { reply, completion: repComp } = await engine.generateReply({
            config: runtime,
            systemInstructions:
              agent?.configuration?.systemInstructions ??
              'You are a helpful B2B sales specialist. Only use approved company knowledge.',
            communicationStyle: agent?.configuration?.communicationStyle ?? 'professional',
            contactName: `${conversation.contact.firstName} ${conversation.contact.lastName ?? ''}`.trim(),
            company: conversation.contact.company,
            conversationHistory: conversation.messages.map((m) => ({
              role: m.direction === 'INBOUND' ? ('user' as const) : ('assistant' as const),
              content: m.bodyText,
            })),
            knowledgeCitations: citations,
            modifier: input.modifier,
            targetLanguage: input.targetLanguage,
            maxMessageLength: agent?.configuration?.maxMessageLength ?? 1500,
          });

          return { engine, citations, classification, safety, clsComp, reply, repComp };
        }
      );

      const { engine, citations, classification, safety, clsComp, reply, repComp } = genOut;

      // Update Lead Score & History if linked lead exists
      const linkedLead = conversation.contact.leads[0];
      const leadScore = engine.scoreLead({
        classification,
        email: conversation.contact.email,
        company: conversation.contact.company,
        jobTitle: conversation.contact.jobTitle,
        messageCount: conversation.messages.length,
        optedOut: conversation.contact.optedOut || safety.optOutDetected,
      });

      if (linkedLead) {
        await prisma.lead.update({
          where: { id: linkedLead.id },
          data: { score: leadScore.score },
        });
        await prisma.leadScoreHistory.create({
          data: {
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            leadId: linkedLead.id,
            score: leadScore.score,
            band: leadScore.band,
            breakdown: leadScore.breakdown as unknown as Prisma.InputJsonValue,
            reason: leadScore.reason,
            confidence: leadScore.confidence,
          },
        });
      }

      await prisma.conversation.update({
        where: { id: conversation.id },
        data: { intent: classification.intent },
      });

      const draft = await prisma.aIReplyDraft.create({
        data: {
          organizationId: conversation.organizationId,
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          agentId: agent?.id ?? null,
          draftText: reply,
          tone: agent?.configuration?.tone ?? 'professional',
          citations: citations as unknown as Prisma.InputJsonValue,
        },
      });

      // Execution Mode Governance (SUGGEST_ONLY | APPROVAL_REQUIRED | AUTONOMOUS)
      const mode = agent?.executionMode ?? 'APPROVAL_REQUIRED';
      let approvalRequest = null;
      let autonomousOutcome: 'SUGGESTED' | 'QUEUED_FOR_APPROVAL' | 'SENT_AUTONOMOUSLY' | 'BLOCKED_SAFETY' =
        'SUGGESTED';

      if (mode === 'APPROVAL_REQUIRED' || (mode === 'AUTONOMOUS' && !safety.safeToAutoSend)) {
        approvalRequest = await prisma.approvalRequest.create({
          data: {
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            conversationId: conversation.id,
            agentId: agent?.id ?? null,
            proposedReply: reply,
            status: 'PENDING',
          },
        });
        await prisma.conversation.update({
          where: { id: conversation.id },
          data: { status: 'AWAITING_APPROVAL' },
        });
        autonomousOutcome = safety.safeToAutoSend ? 'QUEUED_FOR_APPROVAL' : 'BLOCKED_SAFETY';
      } else if (mode === 'AUTONOMOUS' && safety.safeToAutoSend) {
        const allowlist = agent?.policies[0]?.allowlistedTools ?? [];
        if (allowlist.includes('send_email') && !conversation.contact.optedOut) {
          const adapter = getChannelAdapter(conversation.channel);
          const dispatch = await adapter.sendMessage({
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            channel: conversation.channel,
            recipientAddress: conversation.contact.email,
            subject: conversation.subject ?? undefined,
            bodyText: reply,
            threadId: conversation.externalThreadId ?? undefined,
            idempotencyKey: `auto_${draft.id}`,
          });
          if (dispatch.delivered) {
            await prisma.message.create({
              data: {
                organizationId: conversation.organizationId,
                conversationId: conversation.id,
                senderType: 'AI_AGENT',
                direction: 'OUTBOUND',
                recipientAddress: conversation.contact.email,
                providerName: dispatch.providerName,
                bodyText: reply,
                deliveryStatus: 'SENT',
                externalMessageId: dispatch.externalMessageId ?? null,
                idempotencyKey: `auto_${draft.id}`,
              },
            });
            autonomousOutcome = 'SENT_AUTONOMOUSLY';
          } else {
            approvalRequest = await prisma.approvalRequest.create({
              data: {
                organizationId: conversation.organizationId,
                workspaceId: conversation.workspaceId,
                conversationId: conversation.id,
                agentId: agent?.id ?? null,
                proposedReply: reply,
                status: 'PENDING',
              },
            });
            autonomousOutcome = 'QUEUED_FOR_APPROVAL';
          }
        } else {
          approvalRequest = await prisma.approvalRequest.create({
            data: {
              organizationId: conversation.organizationId,
              workspaceId: conversation.workspaceId,
              conversationId: conversation.id,
              agentId: agent?.id ?? null,
              proposedReply: reply,
              status: 'PENDING',
            },
          });
          autonomousOutcome = 'QUEUED_FOR_APPROVAL';
        }
      }

      if (agent) {
        await prisma.agentExecution.create({
          data: {
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            agentId: agent.id,
            conversationId: conversation.id,
            promptVersion: agent.currentVersion,
            providerType: repComp.providerType,
            modelKey: repComp.modelKey,
            inputTokens: clsComp.inputTokens + repComp.inputTokens,
            outputTokens: clsComp.outputTokens + repComp.outputTokens,
            costUsdMicros: Math.round(
              (clsComp.estimatedCostUsd + repComp.estimatedCostUsd) * 1_000_000
            ),
            latencyMs: clsComp.latencyMs + repComp.latencyMs,
            structuredOutput: {
              classification,
              safety,
              autonomousOutcome,
            } as unknown as Prisma.InputJsonValue,
          },
        });
      }

      await recordAIUsage({
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        agentId: agent?.id ?? null,
        userId: req.auth!.userId,
        providerType: repComp.providerType,
        modelKey: repComp.modelKey,
        requestType: 'reply_generation',
        inputTokens: clsComp.inputTokens + repComp.inputTokens,
        outputTokens: clsComp.outputTokens + repComp.outputTokens,
        estimatedCostUsd: Number((clsComp.estimatedCostUsd + repComp.estimatedCostUsd).toFixed(6)),
        latencyMs: clsComp.latencyMs + repComp.latencyMs,
        creditsAlreadyReserved,
      });

      res.status(201).json({
        success: true,
        data: {
          draft,
          classification,
          leadScore,
          citations,
          safety,
          executionMode: mode,
          autonomousOutcome,
          approvalRequest,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/replies/:id/regenerate',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.aIReplyDraft.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('AIReplyDraft');

      const input = z
        .object({
          modifier: z
            .enum([
              'shorter',
              'longer',
              'more_professional',
              'friendlier',
              'more_persuasive',
              'translate',
            ])
            .optional(),
          targetLanguage: z.string().optional(),
        })
        .parse(req.body ?? {});

      const { result: regenOut, creditsAlreadyReserved } = await executeMeteredAICall(
        {
          organizationId: existing.organizationId,
          workspaceId: existing.workspaceId,
          creditsCost: 1,
        },
        async () => {
          const runtime = await resolveProviderRuntimeConfig({
            organizationId: existing.organizationId,
          });
          return getAIEngine().generateReply({
            config: runtime,
            systemInstructions: 'Rewrite the draft reply while preserving factual accuracy.',
            communicationStyle: existing.tone,
            contactName: 'Prospect',
            conversationHistory: [{ role: 'user', content: existing.draftText }],
            modifier: input.modifier,
            targetLanguage: input.targetLanguage,
          });
        }
      );
      const { reply, completion } = regenOut;

      const updated = await prisma.aIReplyDraft.update({
        where: { id: existing.id },
        data: { draftText: reply, version: existing.version + 1 },
      });

      await recordAIUsage({
        organizationId: existing.organizationId,
        workspaceId: existing.workspaceId,
        agentId: existing.agentId,
        userId: req.auth!.userId,
        providerType: completion.providerType,
        modelKey: completion.modelKey,
        requestType: 'reply_regenerate',
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        estimatedCostUsd: completion.estimatedCostUsd,
        latencyMs: completion.latencyMs,
        creditsAlreadyReserved,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 4. APPROVAL CENTER (AUDITABLE HUMAN-IN-THE-LOOP)
// ============================================================================

aiRouter.get(
  '/approvals',
  requirePermission('inbox:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'PENDING';
      const approvals = await prisma.approvalRequest.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          ...(status !== 'ALL' ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
        },
        include: {
          agent: { select: { id: true, name: true, type: true } },
          conversation: {
            include: {
              contact: { select: { id: true, firstName: true, lastName: true, email: true, company: true } },
              messages: { orderBy: { createdAt: 'desc' }, take: 2 },
            },
          },
          decisions: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: approvals });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/approvals/:id/approve',
  requirePermission('inbox:approve'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z.object({ editedReply: z.string().trim().min(1).optional() }).parse(req.body ?? {});
      const approval = await prisma.approvalRequest.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          status: 'PENDING',
        },
        include: { conversation: { include: { contact: true } } },
      });
      if (!approval) throw new NotFoundError('Pending ApprovalRequest');

      const finalText = input.editedReply ?? approval.proposedReply;
      const decisionStatus = input.editedReply ? 'EDITED_AND_APPROVED' : 'APPROVED';

      const adapter = getChannelAdapter(approval.conversation.channel);
      const dispatch = await adapter.sendMessage({
        organizationId: approval.organizationId,
        workspaceId: approval.workspaceId,
        channel: approval.conversation.channel,
        recipientAddress: approval.conversation.contact.email,
        subject: approval.conversation.subject ?? undefined,
        bodyText: finalText,
        threadId: approval.conversation.externalThreadId ?? undefined,
        idempotencyKey: `approval_${approval.id}`,
      });

      const updated = await prisma.$transaction(async (tx) => {
        const reqUpdated = await tx.approvalRequest.update({
          where: { id: approval.id },
          data: {
            status: decisionStatus,
            editedReply: input.editedReply ?? null,
            reviewedById: req.auth!.userId,
            reviewedAt: new Date(),
          },
        });

        await tx.approvalDecision.create({
          data: {
            organizationId: approval.organizationId,
            approvalRequestId: approval.id,
            decision: decisionStatus,
            reviewerId: req.auth!.userId,
            editedText: input.editedReply ?? null,
          },
        });

        if (dispatch.delivered) {
          await tx.message.create({
            data: {
              organizationId: approval.organizationId,
              conversationId: approval.conversationId,
              senderType: 'AI_AGENT',
              senderUserId: req.auth!.userId,
              direction: 'OUTBOUND',
              recipientAddress: approval.conversation.contact.email,
              providerName: dispatch.providerName,
              bodyText: finalText,
              deliveryStatus: 'SENT',
              externalMessageId: dispatch.externalMessageId ?? null,
              idempotencyKey: `approval_${approval.id}`,
            },
          });
          await tx.conversation.update({
            where: { id: approval.conversationId },
            data: { status: 'WAITING_FOR_CUSTOMER', lastMessageAt: new Date() },
          });
        }

        return reqUpdated;
      });

      res.json({
        success: true,
        data: {
          approval: updated,
          delivered: dispatch.delivered,
          deliveryNote: dispatch.delivered
            ? 'Approved and dispatched via connected channel.'
            : dispatch.errorMessage,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/approvals/:id/reject',
  requirePermission('inbox:approve'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { reason } = z
        .object({ reason: z.string().trim().min(1).max(500).default('Rejected by reviewer') })
        .parse(req.body ?? {});

      const approval = await prisma.approvalRequest.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          status: 'PENDING',
        },
      });
      if (!approval) throw new NotFoundError('Pending ApprovalRequest');

      const updated = await prisma.$transaction(async (tx) => {
        const reqUpdated = await tx.approvalRequest.update({
          where: { id: approval.id },
          data: {
            status: 'REJECTED',
            rejectionReason: reason,
            reviewedById: req.auth!.userId,
            reviewedAt: new Date(),
          },
        });
        await tx.approvalDecision.create({
          data: {
            organizationId: approval.organizationId,
            approvalRequestId: approval.id,
            decision: 'REJECTED',
            reviewerId: req.auth!.userId,
            reason,
          },
        });
        return reqUpdated;
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 5. USAGE, COSTS, BUDGETS & ALLOWLISTED TOOLS
// ============================================================================

aiRouter.get(
  '/usage',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const records = await prisma.aIUsageRecord.findMany({
        where: { organizationId: req.tenant!.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const totals = records.reduce(
        (acc, r) => ({
          requests: acc.requests + 1,
          inputTokens: acc.inputTokens + r.inputTokens,
          outputTokens: acc.outputTokens + r.outputTokens,
          estimatedCostUsd: Number((acc.estimatedCostUsd + r.estimatedCostUsd).toFixed(6)),
        }),
        { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 }
      );
      res.json({
        success: true,
        data: { totals, costBasis: 'estimated_unless_provider_billed', records },
      });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/costs',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const byModel = await prisma.aIUsageRecord.groupBy({
        by: ['providerType', 'modelKey'],
        where: { organizationId: req.tenant!.organizationId },
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: { id: true },
      });
      res.json({ success: true, data: byModel });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/budgets',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const budgets = await prisma.aIUsageBudget.findMany({
        where: { organizationId: req.tenant!.organizationId },
      });
      res.json({ success: true, data: budgets });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.put(
  '/budgets',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          dailyLimitUsd: z.coerce.number().min(0.01).max(10000),
          monthlyLimitUsd: z.coerce.number().min(0.1).max(100000),
          alertThreshold: z.coerce.number().min(0.1).max(1).default(0.8),
          hardThrottle: z.boolean().default(true),
        })
        .parse(req.body);

      const existing = await prisma.aIUsageBudget.findFirst({
        where: { organizationId: req.tenant!.organizationId, workspaceId: null },
      });

      const budget = existing
        ? await prisma.aIUsageBudget.update({ where: { id: existing.id }, data: input })
        : await prisma.aIUsageBudget.create({
            data: { organizationId: req.tenant!.organizationId, ...input },
          });

      res.json({ success: true, data: budget });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.get(
  '/tools',
  requirePermission('agents:read'),
  async (_req, res, next) => {
    try {
      const tools = await prisma.aITool.findMany({
        where: { isEnabled: true },
        orderBy: { name: 'asc' },
      });
      res.json({ success: true, data: tools });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/tools/:id/execute',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const start = Date.now();
      const workspaceId = await resolveWorkspaceId(req);
      const idOrKey = String(req.params.id);
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrKey);
      const tool = await prisma.aITool.findFirst({
        where: {
          ...(isUuid ? { id: idOrKey } : { key: idOrKey }),
          isEnabled: true,
        },
      });
      if (!tool) throw new NotFoundError('AITool');

      // Server-side RBAC check independent of AI request
      if (
        !hasPermission(req.tenant!.role, tool.requiredPermission as Permission)
      ) {
        throw new ForbiddenError(`Missing tool permission: ${tool.requiredPermission}`);
      }

      const body = z
        .object({
          agentId: z.string().uuid().optional(),
          input: z.record(z.unknown()).default({}),
        })
        .parse(req.body ?? {});

      if (body.agentId) {
        const policy = await prisma.aIExecutionPolicy.findFirst({
          where: { agentId: body.agentId, organizationId: req.tenant!.organizationId },
        });
        if (policy && !policy.allowlistedTools.includes(tool.key)) {
          throw new ForbiddenError(`Tool "${tool.key}" is not allowlisted for this agent`);
        }
      }

      let output: Record<string, unknown> = {};
      if (tool.key === 'get_lead_details') {
        const leadId = String(body.input.leadId ?? '');
        const lead = await prisma.lead.findFirst({
          where: { id: leadId, organizationId: req.tenant!.organizationId, deletedAt: null },
          include: { contact: true, stage: true },
        });
        if (!lead) throw new NotFoundError('Lead');
        output = { lead };
      } else if (tool.key === 'add_lead_note') {
        const leadId = String(body.input.leadId ?? '');
        const content = String(body.input.content ?? '').trim();
        const lead = await prisma.lead.findFirst({
          where: { id: leadId, organizationId: req.tenant!.organizationId, deletedAt: null },
        });
        if (!lead) throw new NotFoundError('Lead');
        const note = await prisma.internalNote.create({
          data: {
            organizationId: req.tenant!.organizationId,
            workspaceId: lead.workspaceId,
            leadId: lead.id,
            authorId: req.auth!.userId,
            content,
          },
        });
        await recordActivityEvent({
          organizationId: req.tenant!.organizationId,
          workspaceId: lead.workspaceId,
          actorId: req.auth!.userId,
          leadId: lead.id,
          eventType: 'NOTE_ADDED',
          title: 'AI tool added internal note',
          description: content.slice(0, 120),
        });
        output = { noteId: note.id };
      } else if (tool.key === 'search_knowledge') {
        const query = String(body.input.query ?? '');
        const chunks = await prisma.knowledgeChunk.findMany({
          where: {
            organizationId: req.tenant!.organizationId,
            document: { workspaceId, status: 'READY' },
          },
          include: { document: { select: { id: true, title: true } } },
          take: 100,
        });
        const citations = rankKnowledgeChunks(
          query,
          chunks.map((c) => ({
            documentId: c.document.id,
            documentTitle: c.document.title,
            chunkIndex: c.chunkIndex,
            content: c.content,
            embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
          }))
        );
        output = { citations };
      } else {
        throw new AppError(
          422,
          'TOOL_REQUIRES_APPROVAL_OR_STAGE4',
          `Tool "${tool.key}" requires human approval or a connected Stage 4 provider.`
        );
      }

      const execution = await prisma.toolExecution.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          toolId: tool.id,
          agentId: body.agentId ?? null,
          actorId: req.auth!.userId,
          input: body.input as Prisma.InputJsonValue,
          output: output as Prisma.InputJsonValue,
          status: 'COMPLETED',
          durationMs: Date.now() - start,
        },
      });

      res.json({ success: true, data: { execution, output } });
    } catch (err) {
      next(err);
    }
  }
);

aiRouter.post(
  '/process-incoming',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          contactEmail: z.string().trim().email(),
          firstName: z.string().trim().optional(),
          lastName: z.string().trim().optional(),
          company: z.string().trim().optional(),
          jobTitle: z.string().trim().optional(),
          channel: z.enum(['email', 'linkedin', 'whatsapp', 'webhook']).default('email'),
          subject: z.string().trim().max(255).optional(),
          bodyText: z.string().trim().min(1).max(8000),
          externalThreadId: z.string().trim().optional(),
          externalMessageId: z.string().trim().optional(),
          agentId: z.string().uuid().optional(),
        })
        .parse(req.body);

      const result = await processIncomingMessageLifecycle({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        ...input,
      });

      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);
