import { AppError } from '@neqtra/shared';
import { env } from '../config/env.js';
import { logger } from './logger.js';
import { getRedisCommandClient } from './redis.js';

/**
 * Logged-out access tokens (D5). Logout stores the token's jti in Redis until the token would have
 * expired anyway; every authenticated request and the SSE stream check it.
 *
 * Q-3 (Redis unavailable during the check) — provisional, pending your decision:
 * fail CLOSED in production (refuse with 503), fail OPEN elsewhere (allow, log a warning).
 */
export const denylistFailsClosed = () => (process.env.NODE_ENV ?? env.NODE_ENV) === 'production';

const key = (jti: string) => `auth:denied-access:${jti}`;
const sessionKey = (sid: string) => `auth:denied-session:${sid}`;

/** Ends one signed-in device now. Kept for longer than any access token lives. */
export async function denySession(sid: string): Promise<void> {
  try {
    const client = await getRedisCommandClient();
    if (!client) throw new Error('redis unavailable');
    await client.set(sessionKey(sid), '1', 'EX', 7 * 24 * 60 * 60);
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'auth.denylist_write_failed');
  }
}

/** Denies one access token until its expiry. Returns false if it could not be recorded. */
export async function denyAccessToken(jti: string, expSeconds: number | undefined): Promise<boolean> {
  const ttl = Math.max(1, Math.ceil((expSeconds ?? 0) - Date.now() / 1000));
  if (!expSeconds || ttl <= 0) return true; // already expired
  try {
    const client = await getRedisCommandClient();
    if (!client) throw new Error('redis unavailable');
    await client.set(key(jti), '1', 'EX', ttl);
    return true;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'auth.denylist_write_failed');
    return false;
  }
}

export async function isAccessTokenDenied(jti: string, sid?: string): Promise<boolean> {
  try {
    const client = await getRedisCommandClient();
    if (!client) throw new Error('redis unavailable');
    return (await client.exists(...[key(jti), ...(sid ? [sessionKey(sid)] : [])])) > 0;
  } catch (err) {
    if (denylistFailsClosed()) {
      throw new AppError(503, 'AUTH_CHECK_UNAVAILABLE', 'Sign-in checks are temporarily unavailable. Try again shortly.');
    }
    logger.warn({ err: (err as Error).message }, 'auth.denylist_check_skipped_non_production');
    return false;
  }
}
