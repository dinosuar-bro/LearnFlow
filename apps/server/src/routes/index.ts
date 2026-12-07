import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { createHealthRouter } from './health.routes.js';
import { createRecordingsRouter } from './recordings.routes.js';

export interface ApiRouterOptions {
  getDb: () => Promise<DbClient>;
  uploadDir: string;
  maxUploadBytes: number;
  enqueueTranscription: (recordingId: string) => void;
}

/** `/api/v1` 下的路由注册入口；功能分支只在这里追加一行。 */
export function createApiRouter(options: ApiRouterOptions): Router {
  const router = Router();

  router.use('/health', createHealthRouter());
  router.use('/recordings', createRecordingsRouter(options));

  return router;
}