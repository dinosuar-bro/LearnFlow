import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { logger, toLogError } from './lib/logger.js';
import { recoverInterruptedRecordings } from './services/recovery.service.js';

const app = createApp();

try {
  await recoverInterruptedRecordings(prisma);
} catch (error) {
  logger.error('recovery_failed', { error: toLogError(error) });
  process.exit(1);
}

const server = app.listen(env.port, env.host, () => {
  logger.info('server_started', {
    host: env.host,
    port: env.port,
    nodeEnv: env.nodeEnv,
  });
});

server.on('error', (error) => {
  logger.error('server_listen_failed', { error: toLogError(error) });
  process.exit(1);
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('server_stopping', { signal });

  const forceExit = setTimeout(() => {
    logger.error('server_shutdown_timeout', { signal });
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close((closeError) => {
    void (async () => {
      try {
        await prisma.$disconnect();
      } catch (error) {
        logger.error('db_disconnect_failed', { error: toLogError(error) });
      }

      if (closeError) {
        logger.error('server_close_failed', { error: toLogError(closeError) });
      }
      process.exit(closeError ? 1 : 0);
    })();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
