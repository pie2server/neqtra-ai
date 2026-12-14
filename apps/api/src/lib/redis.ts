import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const trackedClients = new Set<Redis>();
let sharedCommandClient: Redis | null = null;
let sharedConnectPromise: Promise<void> | null = null;

export interface RedisHealthStatus {
  configured: boolean;
  connected: boolean;
  status: string;
  latencyMs?: number;
  error?: string;
}

function attachSafeErrorHandler(client: Redis, role: string): void {
  client.on('error', (err) => {
    logger.warn({ err: err.message, role }, 'Redis client connection error');
  });
}

/**
 * Creates a dedicated ioredis connection configured for BullMQ Workers/Queues
 * (maxRetriesPerRequest: null required by BullMQ).
 */
export function createBullMQConnection(role = 'bullmq'): Redis {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 250, 5_000),
  });
  attachSafeErrorHandler(client, role);
  trackedClients.add(client);
  return client;
}

/**
 * Creates a dedicated ioredis client for Pub/Sub or rate limiting.
 */
export function createRedisClient(role: string, lazy = true): Redis {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    lazyConnect: lazy,
    retryStrategy: (times) => Math.min(times * 300, 5_000),
  });
  attachSafeErrorHandler(client, role);
  trackedClients.add(client);
  return client;
}

/**
 * Returns a shared non-blocking command Redis client (connecting lazily).
 * Safe on Redis outage: never throws unhandled events.
 */
export async function getRedisCommandClient(): Promise<Redis | null> {
  if (!env.REDIS_URL) return null;
  if (!sharedCommandClient) {
    sharedCommandClient = createRedisClient('command', true);
  }
  if (
    sharedCommandClient.status === 'wait' ||
    sharedCommandClient.status === 'end' ||
    sharedCommandClient.status === 'close'
  ) {
    if (!sharedConnectPromise) {
      sharedConnectPromise = sharedCommandClient
        .connect()
        .catch(() => {})
        .finally(() => {
          sharedConnectPromise = null;
        });
    }
    await sharedConnectPromise;
  } else if (sharedConnectPromise) {
    await sharedConnectPromise;
  }
  return sharedCommandClient.status === 'ready' || sharedCommandClient.status === 'connect'
    ? sharedCommandClient
    : null;
}

export async function getRedisHealth(): Promise<RedisHealthStatus> {
  if (!env.REDIS_URL) {
    return { configured: false, connected: false, status: 'unconfigured' };
  }
  const start = Date.now();
  try {
    const client = await getRedisCommandClient();
    if (!client) {
      return {
        configured: true,
        connected: false,
        status: sharedCommandClient?.status ?? 'disconnected',
        error: 'Redis client not ready',
      };
    }
    const pong = await client.ping();
    return {
      configured: true,
      connected: pong === 'PONG',
      status: client.status,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      status: sharedCommandClient?.status ?? 'error',
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Redis health check failed',
    };
  }
}

export async function closeRedisConnections(): Promise<void> {
  const clients = Array.from(trackedClients);
  trackedClients.clear();
  sharedCommandClient = null;
  sharedConnectPromise = null;
  await Promise.all(
    clients.map(async (c) => {
      try {
        c.disconnect(false);
      } catch {
        // ignore close errors
      }
    })
  );
}
