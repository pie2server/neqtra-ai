import { logger } from './lib/logger.js';
import { closeRedisConnections } from './lib/redis.js';
import { realtimeBus } from './lib/realtime.js';
import { registerDistributedRateLimiter } from './lib/redis-rate-limit.js';
import { createBullMQWorkers, runWorkerRecoveryTick } from './workers/scheduler.js';
import { closeBullMQQueues } from './workers/queues.js';

const workerId = process.env.WORKER_ID || `worker-${process.pid}`;

async function main() {
  registerDistributedRateLimiter();
  await realtimeBus.initRedisPubSub();

  const pool = createBullMQWorkers({ workerId, concurrency: 5 });
  await Promise.all([pool.workflowWorker.waitUntilReady(), pool.sequenceWorker.waitUntilReady()]);

  // Run one initial recovery sweep against PostgreSQL on worker startup
  const startupSummary = await runWorkerRecoveryTick().catch(() => null);
  logger.info({ workerId, startupSummary }, 'Standalone Neqtra BullMQ worker online');

  const shutdown = async (signal: string) => {
    logger.info({ workerId, signal }, 'Standalone worker shutting down gracefully');
    await pool.close();
    await closeBullMQQueues();
    await realtimeBus.shutdown();
    await closeRedisConnections();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main().catch((err) => {
  logger.error({ err }, 'Fatal standalone worker startup error');
  process.exit(1);
});
