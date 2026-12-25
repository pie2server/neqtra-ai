import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Router, type Response } from 'express';
import type { Redis } from 'ioredis';
import { UnauthorizedError } from '@neqtra/shared';
import { resolveAuthContext, resolveTenantContext } from '../middleware/auth.js';
import { createRedisClient } from './redis.js';
import { logger } from './logger.js';

export type RealtimeEventType =
  | 'conversation.created'
  | 'conversation.updated'
  | 'conversation.assigned'
  | 'message.created'
  | 'message.failed'
  | 'message.status_updated'
  | 'lead.created'
  | 'lead.updated'
  | 'lead.stage_changed'
  | 'contact.updated'
  | 'note.created'
  | 'activity.created'
  | 'team.updated'
  | 'meeting.updated'
  | 'notification.updated'
  | 'sequence.delivery_failed'
  | 'workflow.updated'
  | 'dialer.call.updated'
  | 'dialer.queue.updated';

export interface TenantRealtimeEvent {
  id: string;
  organizationId: string;
  workspaceId?: string;
  type: RealtimeEventType;
  payload: Record<string, unknown>;
  timestamp: string;
}

const CHANNEL_PREFIX = 'neqtra:events:';

class DistributedRealtimeBus {
  private emitter = new EventEmitter();
  private readonly instanceId = crypto.randomBytes(6).toString('hex');
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private initialized = false;

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  async initRedisPubSub(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      this.pubClient = createRedisClient('realtime-pub', true);
      this.subClient = createRedisClient('realtime-sub', true);

      this.subClient.on('pmessage', (_pattern: string, channel: string, rawMessage: string) => {
        try {
          const parsed = JSON.parse(rawMessage) as {
            originInstanceId?: string;
            event?: TenantRealtimeEvent;
          };
          if (!parsed?.event || parsed.originInstanceId === this.instanceId) {
            return;
          }
          const orgId = channel.startsWith(CHANNEL_PREFIX)
            ? channel.slice(CHANNEL_PREFIX.length)
            : parsed.event.organizationId;
          this.emitter.emit(`org:${orgId}`, parsed.event);
        } catch {
          // Ignore malformed pubsub JSON
        }
      });

      await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
      await this.subClient.psubscribe(`${CHANNEL_PREFIX}*`);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : 'Redis Pub/Sub init failed' },
        'Realtime bus falling back to local emitter until Redis recovers'
      );
    }
  }

  emit(
    organizationId: string,
    type: RealtimeEventType,
    payload: Record<string, unknown>,
    workspaceId?: string
  ): TenantRealtimeEvent {
    const event: TenantRealtimeEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      organizationId,
      workspaceId,
      type,
      payload,
      timestamp: new Date().toISOString(),
    };

    // Deliver locally to SSE subscribers on this API replica immediately
    this.emitter.emit(`org:${organizationId}`, event);

    // Broadcast across all other API replicas over Redis Pub/Sub safely
    if (this.pubClient && this.pubClient.status === 'ready') {
      void this.pubClient
        .publish(
          `${CHANNEL_PREFIX}${organizationId}`,
          JSON.stringify({ originInstanceId: this.instanceId, event })
        )
        .catch(() => {
          // Non-fatal on transient Redis blip
        });
    }

    return event;
  }

  subscribe(
    organizationId: string,
    workspaceId: string | undefined,
    handler: (event: TenantRealtimeEvent) => void
  ): () => void {
    const listener = (event: TenantRealtimeEvent) => {
      if (workspaceId && event.workspaceId && event.workspaceId !== workspaceId) {
        return;
      }
      handler(event);
    };
    this.emitter.on(`org:${organizationId}`, listener);
    return () => {
      this.emitter.off(`org:${organizationId}`, listener);
    };
  }

  getInstanceId(): string {
    return this.instanceId;
  }

  isRedisPubSubReady(): boolean {
    return (
      this.pubClient?.status === 'ready' && this.subClient?.status === 'ready'
    );
  }

  async shutdown(): Promise<void> {
    this.initialized = false;
    const p = this.pubClient;
    const s = this.subClient;
    this.pubClient = null;
    this.subClient = null;
    try {
      if (s) {
        await s.punsubscribe(`${CHANNEL_PREFIX}*`).catch(() => {});
        s.disconnect(false);
      }
      if (p) {
        p.disconnect(false);
      }
    } catch {
      // ignore disconnect errors
    }
  }
}

export const realtimeBus = new DistributedRealtimeBus();

export const eventsRouter = Router();

// Re-check interval for open streams, clamped to [1 s, 60 s]; invalid values fall back to 30 s.
const configuredRevalidateMs = Number(process.env.REALTIME_REVALIDATE_MS);
const REALTIME_REVALIDATE_MS =
  Number.isFinite(configuredRevalidateMs) && configuredRevalidateMs > 0
    ? Math.min(60_000, Math.max(1_000, configuredRevalidateMs))
    : 30_000;

/**
 * GET /api/v1/events/stream
 * Authenticated, tenant-isolated Server-Sent Events stream backed by Redis Pub/Sub.
 */
eventsRouter.get('/stream', async (req, res: Response, next) => {
  // Registered before any await so a client that leaves during authorization is never leaked.
  let closed = false;
  const teardown: Array<() => void> = [];
  const cleanup = () => {
    if (closed) return;
    closed = true;
    for (const fn of teardown) fn();
    res.end();
  };
  req.on('close', cleanup);

  try {
    const authHeader = req.headers.authorization;
    const rawToken =
      (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null) ||
      (typeof req.query.token === 'string' ? req.query.token.trim() : null);

    if (!rawToken) {
      throw new UnauthorizedError('Missing authentication token for real-time stream');
    }

    const organizationId =
      (typeof req.headers['x-organization-id'] === 'string' &&
        req.headers['x-organization-id'].trim()) ||
      (typeof req.query.organizationId === 'string' && req.query.organizationId.trim()) ||
      undefined;

    const workspaceId =
      (typeof req.headers['x-workspace-id'] === 'string' &&
        req.headers['x-workspace-id'].trim()) ||
      (typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()) ||
      undefined;

    // Same DB-backed checks as the REST API: active user, unrevoked session, active
    // impersonation locked to its org, real membership of a non-suspended org.
    const authorize = async () =>
      resolveTenantContext(await resolveAuthContext(rawToken), organizationId, workspaceId);
    const tenant = await authorize();
    if (closed) return;
    const tokenExpiresAtMs = (decodeJwtExp(rawToken) ?? 0) * 1000;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (eventName: string, data: unknown) => {
      if (!closed) res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('connected', {
      organizationId: tenant.organizationId,
      workspaceId: workspaceId ?? null,
      instanceId: realtimeBus.getInstanceId(),
      distributed: realtimeBus.isRedisPubSubReady(),
      connectedAt: new Date().toISOString(),
    });

    teardown.push(
      realtimeBus.subscribe(tenant.organizationId, workspaceId, (event) => {
        writeEvent(event.type, event);
      })
    );

    const heartbeat = setInterval(() => {
      if (!closed) res.write(': keepalive\n\n');
    }, 25_000);
    teardown.push(() => clearInterval(heartbeat));

    // Re-check authorization periodically and at token expiry; revocation, disabled user,
    // ended impersonation or lost membership closes the stream. The reason tells the client
    // whether refreshing its token and reconnecting can help.
    let checking = false;
    const revalidate = () => {
      if (closed || checking) return;
      checking = true;
      authorize()
        .catch(() => {
          const reason = Date.now() >= tokenExpiresAtMs ? 'token_expired' : 'access_revoked';
          writeEvent('unauthorized', { reason });
          cleanup();
        })
        .finally(() => {
          checking = false;
        });
    };
    const interval = setInterval(revalidate, REALTIME_REVALIDATE_MS);
    teardown.push(() => clearInterval(interval));
    if (tokenExpiresAtMs > 0) {
      const expiry = setTimeout(revalidate, Math.max(0, tokenExpiresAtMs - Date.now()) + 50);
      teardown.push(() => clearTimeout(expiry));
    }
  } catch (err) {
    req.off('close', cleanup);
    closed = true;
    for (const fn of teardown) fn();
    next(err);
  }
});

function decodeJwtExp(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

