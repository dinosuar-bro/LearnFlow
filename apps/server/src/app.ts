import express from 'express';
import type { Express } from 'express';
import { MAX_AUDIO_BYTES } from '@learnflow/shared';
import { env } from './config/env.js';
import type { DbClient } from './db/client.js';
import { cors } from './middleware/cors.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requestLogger } from './middleware/request-logger.js';
import { createApiRouter } from './routes/index.js';

export interface AppOptions {
  /** 测试注入独立数据库；不传时首次访问业务接口才建立进程级连接。 */
  db?: DbClient;
  uploadDir?: string;
  maxUploadBytes?: number;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');

  const getDb = async (): Promise<DbClient> => {
    if (options.db) {
      return options.db;
    }
    const { prisma } = await import('./db/prisma.js');
    return prisma;
  };

  app.use(requestId);
  app.use(cors);
  app.use(requestLogger);
  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api/v1',
    createApiRouter({
      getDb,
      uploadDir: options.uploadDir ?? env.uploadDir,
      maxUploadBytes: options.maxUploadBytes ?? MAX_AUDIO_BYTES,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}