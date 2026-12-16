import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { realtimeBus } from './lib/realtime.js';
import { closeRedisConnections } from './lib/redis.js';
import { registerDistributedRateLimiter } from './lib/redis-rate-limit.js';
import { startDurableWorker, stopDurableWorker } from './workers/scheduler.js';
import { startMailboxAutoSync, stopMailboxAutoSync } from './modules/integrations/sync.service.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV },
    `Neqtra AI API listening on http://localhost:${env.PORT} (Docs: /api/docs)`
  );
  registerDistributedRateLimiter();
  void realtimeBus.initRedisPubSub();
  if (env.NODE_ENV !== 'test') {
    void startDurableWorker();
    startMailboxAutoSync();
  }
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Graceful shutdown initiated');
  await stopMailboxAutoSync();
  await stopDurableWorker();
  await realtimeBus.shutdown();
  await closeRedisConnections();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
