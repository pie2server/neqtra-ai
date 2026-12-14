import type { Redis } from 'ioredis';
import { setDistributedRateLimiter } from '@neqtra/integrations';
import { getRedisCommandClient } from './redis.js';
import { logger } from './logger.js';

const LUA_FIXED_WINDOW = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
return { current, pttl }
`;

export interface DistributedRateCheckResult {
  allowed: boolean;
  current: number;
  limit: number;
  retryAfterMs: number;
  backend: 'redis' | 'fallback';
}

/**
 * Checks/increments a Redis atomic sliding/fixed window counter for a provider.
 * Safe when Redis is offline: throws so caller's local fallback or caller decision handles it cleanly.
 */
export async function checkDistributedProviderRateLimit(
  client: Redis,
  provider: string,
  maxPerWindow: number,
  windowMs: number,
  keyPrefix = 'neqtra:ratelimit'
): Promise<DistributedRateCheckResult> {
  const key = `${keyPrefix}:${provider.toUpperCase()}`;
  const raw = (await client.eval(LUA_FIXED_WINDOW, 1, key, String(windowMs))) as [number, number];
  const current = Number(raw?.[0] ?? 1);
  const pttl = Math.max(0, Number(raw?.[1] ?? windowMs));
  return {
    allowed: current <= maxPerWindow,
    current,
    limit: maxPerWindow,
    retryAfterMs: current > maxPerWindow ? Math.max(50, pttl) : 0,
    backend: 'redis',
  };
}

let registered = false;

/**
 * Registers the Redis-backed rate limiter into @neqtra/integrations resilientFetch().
 */
export function registerDistributedRateLimiter(keyPrefix = 'neqtra:ratelimit'): void {
  if (registered) return;
  registered = true;

  setDistributedRateLimiter(async (provider, maxPerWindow, windowMs) => {
    const client = await getRedisCommandClient();
    if (!client) {
      throw new Error('Redis unavailable for distributed rate limit');
    }

    const res = await checkDistributedProviderRateLimit(
      client,
      provider,
      maxPerWindow,
      windowMs,
      keyPrefix
    );

    if (!res.allowed) {
      logger.warn(
        { provider, current: res.current, limit: res.limit, retryAfterMs: res.retryAfterMs },
        'Distributed provider rate limit hit; throttling outbound request'
      );
      await new Promise((resolve) => setTimeout(resolve, Math.min(res.retryAfterMs, 2_000)));
    }
  });
}
