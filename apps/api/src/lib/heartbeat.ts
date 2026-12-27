import { prisma } from '@neqtra/database';
import { dograhAdapter } from '../modules/dialer/dograh.adapter.js';
import { logger } from './logger.js';
import { getRedisHealth } from './redis.js';

/**
 * Tells an outside service (HEARTBEAT_URL, as healthchecks.io uses it) that the background jobs run.
 * It has to be outside: a server that is down can't report itself. Silence there raises the alarm.
 */
export async function reportHealth(): Promise<void> {
  const url = process.env.HEARTBEAT_URL?.trim().replace(/\/+$/, '');
  if (!url) return;
  try {
    const problems: string[] = [];
    if (!(await getRedisHealth()).connected) problems.push('Redis is not reachable.');
    if (
      (await prisma.receptionist.count({ where: { enabled: true } })) > 0 &&
      !(await dograhAdapter.verifyConnection()).connected
    ) {
      problems.push('The voice server is not reachable, so inbound calls may not be answered.');
    }
    const res = await fetch(problems.length ? `${url}/fail` : url, {
      method: 'POST',
      body: problems.join('\n'),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`answered ${res.status}`);
  } catch (err) {
    logger.error({ error: (err as Error).message?.slice(0, 200) }, 'heartbeat.failed');
  }
}
