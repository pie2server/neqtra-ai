import express from 'express';
import cors from 'cors';
import { ForbiddenError } from '@neqtra/shared';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { prisma } from '@neqtra/database';
import { env } from './config/env.js';
import { llmsText, openApiSpec } from './lib/openapi.js';
import { getRedisHealth } from './lib/redis.js';
import { apiRateLimit } from './lib/api-rate-limit.js';
import { errorHandler } from './middleware/error-handler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { authSecurityRouter } from './modules/auth/security.routes.js';
import { organizationsRouter } from './modules/organizations/organizations.routes.js';
import { organizationAccountRouter } from './modules/organizations/account.routes.js';
import { workspacesRouter } from './modules/workspaces/workspaces.routes.js';
import { analyticsRouter } from './modules/analytics/analytics.routes.js';
import { contactsRouter } from './modules/contacts/contacts.routes.js';
import { leadsRouter } from './modules/leads/leads.routes.js';
import { pipelinesRouter } from './modules/pipelines/pipelines.routes.js';
import { inboxRouter } from './modules/inbox/inbox.routes.js';
import { outboxRouter } from './modules/messaging/outbox.routes.js';
import { outboxEnabled, outboxReady } from './modules/messaging/outbox.service.js';
import { isSystemEmailConfigured } from './lib/dev-mailbox.js';
import { teamRouter } from './modules/team/team.routes.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { knowledgeRouter } from './modules/knowledge/knowledge.routes.js';
import { integrationsRouter } from './modules/integrations/integrations.routes.js';
import { webhooksRouter } from './modules/webhooks/webhooks.routes.js';
import { meetingsRouter } from './modules/meetings/meetings.routes.js';
import { publicBookingRouter } from './modules/meetings/public-booking.routes.js';
import { workflowsRouter } from './modules/workflows/workflows.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { usageRouter } from './modules/usage/usage.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { apiKeysRouter } from './modules/apikeys/apikeys.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { externalRouter } from './modules/external/external.routes.js';
import { mcpRouter } from './modules/mcp/mcp.routes.js';
import { publicExperienceRouter } from './modules/studio/public-experience.routes.js';
import { dialerRouter } from './modules/dialer/dialer.routes.js';
import { receptionistHooksRouter, receptionistRouter } from './modules/receptionist/receptionist.routes.js';
import { supportRouter } from './modules/support/support.routes.js';
import { eventsRouter } from './lib/realtime.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());

  const allowedOrigins = env.CORS_ORIGINS.split(',').map((o) => o.trim());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || env.NODE_ENV !== 'production') {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );

  if (env.NODE_ENV !== 'test') app.use('/api', apiRateLimit());

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use(cookieParser());

  if (env.NODE_ENV !== 'test') {
    app.use(
      '/api/v1/auth',
      rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 60,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === 'GET' && (req.path === '/me' || req.path === '/runtime'),
      })
    );
  }

  // Public API documentation. The page itself is apps/web/public/docs.html
  app.get('/api/docs', (_req, res) => res.redirect(new URL('/docs.html', env.APP_URL).href));
  app.get('/api/docs.json', (_req, res) => res.json(openApiSpec));
  app.get('/api/docs/llms.txt', (_req, res) => res.type('text/plain').send(llmsText()));

  // Health checks
  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const redis = await getRedisHealth();
      // Sending needs the OutboundDelivery table; the flag only selects how UNKNOWN is stored.
      const outbound = { tableReady: await outboxReady(), unknownStatusEnabled: outboxEnabled() };
      res.json({
        success: true,
        data: {
          status: 'healthy',
          service: 'neqtra-api',
          database: 'connected',
          redis,
          outbound,
          systemEmail: { configured: isSystemEmailConfigured() },
          timestamp: new Date().toISOString(),
        },
      });
    } catch {
      res.status(503).json({
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database connectivity check failed',
        },
      });
    }
  });

  // Public marketing & pricing configuration
  app.use('/api/v1/public', publicExperienceRouter);

  // Versioned API routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/auth', authSecurityRouter);
  app.use('/api/v1/organizations', organizationsRouter);
  app.use('/api/v1/organizations', organizationAccountRouter);
  app.use('/api/v1/workspaces', workspacesRouter);
  app.use('/api/v1/analytics', analyticsRouter);
  app.use('/api/v1/contacts', contactsRouter);
  app.use('/api/v1/leads', leadsRouter);
  app.use('/api/v1/pipelines', pipelinesRouter);
  app.use('/api/v1/conversations', inboxRouter);
  app.use('/api/v1/outbound-deliveries', outboxRouter);
  app.use('/api/v1/team', teamRouter);
  app.use('/api/v1/ai', aiRouter);
  app.use('/api/v1/knowledge', knowledgeRouter);
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/webhooks', webhooksRouter);
  app.use('/api/v1/meetings', meetingsRouter);
  app.use('/api/v1/public/booking', publicBookingRouter);
  app.use('/api/v1/workflows', workflowsRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/usage', usageRouter);
  app.use('/api/v1/support', supportRouter);
  app.use('/api/v1/billing', billingRouter);
  app.use('/api/v1/dialer', dialerRouter);
  app.use('/api/v1/receptionists', receptionistRouter);
  app.use('/api/v1/receptionist-hooks', receptionistHooksRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/api-keys', apiKeysRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/events', eventsRouter);
  app.use('/api/external/v1', externalRouter);
  app.use('/api/mcp', mcpRouter);

  // 404 handler
  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
    });
  });

  app.use(errorHandler);
  return app;
}
