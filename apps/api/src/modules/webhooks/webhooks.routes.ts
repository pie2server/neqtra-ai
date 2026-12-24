import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError, decryptSecret, encryptSecret } from '@neqtra/shared';
import { signWebhookPayload } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { assertSafeExternalUrl, safeFetchExternalUrl } from '../../lib/ssrf.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const webhooksRouter = Router();

webhooksRouter.use(requireAuth, requireTenantContext);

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

webhooksRouter.get(
  '/',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const endpoints = await prisma.webhookEndpoint.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          deliveries: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { createdAt: 'desc' },
      });

      res.json({
        success: true,
        data: endpoints.map(({ encryptedSecret: _hidden, ...rest }) => rest),
      });
    } catch (err) {
      next(err);
    }
  }
);

webhooksRouter.post(
  '/',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          url: z.string().url(),
          description: z.string().max(300).optional(),
          subscribedEvents: z.array(z.string().min(1)).default(['lead.created', 'conversation.message', 'meeting.booked']),
          timeoutMs: z.coerce.number().int().min(1000).max(30000).default(10000),
        })
        .parse(req.body);

      await assertSafeExternalUrl(input.url);

      const signingSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
      const endpoint = await prisma.webhookEndpoint.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          url: input.url,
          description: input.description ?? null,
          encryptedSecret: encryptSecret(signingSecret, env.ENCRYPTION_KEY),
          subscribedEvents: input.subscribedEvents,
          timeoutMs: input.timeoutMs,
        },
      });

      const { encryptedSecret: _hidden, ...safe } = endpoint;
      res.status(201).json({
        success: true,
        data: {
          endpoint: safe,
          // Shown once on creation
          signingSecret,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

webhooksRouter.post(
  '/:id/rotate-secret',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const endpoint = await prisma.webhookEndpoint.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!endpoint) throw new NotFoundError('WebhookEndpoint');

      const signingSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
      await prisma.webhookEndpoint.update({
        where: { id: endpoint.id },
        data: { encryptedSecret: encryptSecret(signingSecret, env.ENCRYPTION_KEY) },
      });

      res.json({ success: true, data: { signingSecret } });
    } catch (err) {
      next(err);
    }
  }
);

webhooksRouter.post(
  '/:id/test',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const endpoint = await prisma.webhookEndpoint.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!endpoint) throw new NotFoundError('WebhookEndpoint');

      const secret = decryptSecret(endpoint.encryptedSecret, env.ENCRYPTION_KEY);
      const idempotencyKey = `wh_test_${crypto.randomUUID()}`;
      const payloadObj = {
        id: idempotencyKey,
        event: 'webhook.test',
        organizationId: endpoint.organizationId,
        workspaceId: endpoint.workspaceId,
        timestamp: new Date().toISOString(),
      };
      const payloadStr = JSON.stringify(payloadObj);
      const { signatureHeader } = signWebhookPayload(payloadStr, secret);

      let statusCode: number | null = null;
      let responseBody = '';
      let success = false;
      try {
        const { response: resp } = await safeFetchExternalUrl(endpoint.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Neqtra-Signature': signatureHeader,
            'X-Idempotency-Key': idempotencyKey,
          },
          body: payloadStr,
          timeoutMs: endpoint.timeoutMs,
        });
        statusCode = resp.status;
        responseBody = (await resp.text()).slice(0, 500);
        success = resp.ok;
      } catch (err) {
        responseBody = err instanceof Error ? err.message : 'Delivery failed';
      }

      const delivery = await prisma.webhookDelivery.create({
        data: {
          organizationId: endpoint.organizationId,
          endpointId: endpoint.id,
          eventType: 'webhook.test',
          idempotencyKey,
          payload: payloadObj as Prisma.InputJsonValue,
          statusCode,
          responseBody,
          success,
          deliveredAt: success ? new Date() : null,
        },
      });

      res.json({ success: true, data: delivery });
    } catch (err) {
      next(err);
    }
  }
);

webhooksRouter.get(
  '/:id/deliveries',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const deliveries = await prisma.webhookDelivery.findMany({
        where: {
          endpointId: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { endpoint: { workspaceId: req.tenant!.workspaceId } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: deliveries });
    } catch (err) {
      next(err);
    }
  }
);

webhooksRouter.delete(
  '/:id',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const endpoint = await prisma.webhookEndpoint.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!endpoint) throw new NotFoundError('WebhookEndpoint');
      await prisma.webhookEndpoint.delete({ where: { id: endpoint.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);
