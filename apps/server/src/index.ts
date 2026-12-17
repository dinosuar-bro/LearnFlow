import { bootstrapRuntime, createAppRuntime } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { logger, toLogError } from './lib/logger.js';
import { recoverInterruptedRecordings } from './services/recovery.service.js';

const runtime = createAppRuntime();

// 先载入网页保存的模型配置，再启动监听：首个请求就能看到正确的 provider 模式。
await bootstrapRuntime(runtime);

/**
 * 启动前恢复：把上次进程遗留的 transcribing/structuring 标记为 INTERRUPTED。
 * 不自动重跑，交给用户在失败横幅上按阶段重试，避免重启瞬间批量调用外部服务。
 */
try {
  const recovery = await recoverInterruptedRecordings(prisma);
  if (recovery.total > 0) {
    logger.info('recovery_completed', {
      transcribing: recovery.transcribing,
      structuring: recovery.structuring,
      total: recovery.total,
    });
  }
} catch (error) {
  logger.error('recovery_failed', { error: toLogError(error) });
  process.exit(1);
}

const server = runtime.app.listen(env.port, env.host, () => {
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
