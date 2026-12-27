import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { startMailboxPolling } from './modules/inbox/sync.js';
import { startMeetingSync } from './modules/meetings/booking.service.js';
import { startReminders } from './modules/meetings/reminders.js';
import { realtimeBus } from './lib/realtime.js';
import { closeRedisConnections } from './lib/redis.js';
import { loadCallRules, loadServiceKeys } from './lib/platform-settings.js';
import { registerDistributedRateLimiter } from './lib/redis-rate-limit.js';
import { startDurableWorker, stopDurableWorker } from './workers/scheduler.js';

// First: everything below may need a key or a rule that an admin saved
await Promise.all([loadServiceKeys(), loadCallRules()]);

const app = createApp();
startMailboxPolling();
startMeetingSync();
startReminders();

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV },
    `Neqtra AI API listening on http://localhost:${env.PORT} (Docs: ${env.APP_URL}/docs.html)`
  );
  registerDistributedRateLimiter();
  void realtimeBus.initRedisPubSub();
  if (env.NODE_ENV !== 'test') {
    void startDurableWorker();
  }
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Graceful shutdown initiated');
  await stopDurableWorker();
  await realtimeBus.shutdown();
  await closeRedisConnections();
  server.close(() => {
    process.exit(0);
  });
  // Live-update connections never end by themselves. Requests in progress get this long to finish.
  setTimeout(() => server.closeAllConnections(), 2000).unref();
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
