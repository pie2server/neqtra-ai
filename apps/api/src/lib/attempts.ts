import { AppError, sha256 } from '@neqtra/shared';
import { logger } from './logger.js';
import { getRedisCommandClient } from './redis.js';
import { checkDistributedProviderRateLimit } from './redis-rate-limit.js';

const PREFIX = 'neqtra:attempts';
const WINDOW_MS = 15 * 60 * 1000;

/** Names are hashed, so no email addresses end up in Redis. */
const nameOf = (kind: string, who: string) => `${kind}:${sha256(who)}`;

/**
 * Counts a try before it is made, so that many at once can't slip through together. Without Redis
 * it lets the try pass; the limit per network address still applies.
 */
export async function takeAttempt(kind: string, who: string, max: number, message: string): Promise<void> {
  let allowed = true;
  try {
    const client = await getRedisCommandClient();
    if (!client) throw new Error('redis unavailable');
    ({ allowed } = await checkDistributedProviderRateLimit(client, nameOf(kind, who), max, WINDOW_MS, PREFIX));
  } catch (err) {
    logger.warn({ kind, err: (err as Error).message }, 'attempts.count_failed');
  }
  if (!allowed) throw new AppError(429, 'TOO_MANY_ATTEMPTS', message);
}

export async function clearAttempts(kind: string, who: string): Promise<void> {
  const client = await getRedisCommandClient().catch(() => null);
  await client?.del(`${PREFIX}:${nameOf(kind, who).toUpperCase()}`).catch(() => undefined);
}

export const takeSignInAttempt = (email: string) =>
  takeAttempt(
    'signin',
    email.toLowerCase(),
    10,
    'Too many wrong attempts for this account. Wait 15 minutes, or reset your password.'
  );
export const clearSignInAttempts = (email: string) => clearAttempts('signin', email.toLowerCase());
