import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { createFlashcardsRouter } from './flashcards.routes.js';
import { createHealthRouter } from './health.routes.js';
import { createKnowledgePointsRouter } from './knowledge-points.routes.js';
import { createRecordingsRouter } from './recordings.routes.js';
import { createTodosRouter } from './todos.routes.js';

export interface ApiRouterOptions {
  getDb: () => Promise<DbClient>;
  uploadDir: string;
  maxUploadBytes: number;
  enqueueTranscription: (recordingId: string) => void;
  enqueueExtraction: (recordingId: string) => void;
}

/** `/api/v1` 下的路由注册入口；功能分支只在这里追加一行。 */
export function createApiRouter(options: ApiRouterOptions): Router {
  const router = Router();

  router.use('/health', createHealthRouter({ getDb: options.getDb }));
  router.use('/recordings', createRecordingsRouter(options));
  router.use('/todos', createTodosRouter({ getDb: options.getDb }));
  router.use('/knowledge-points', createKnowledgePointsRouter({ getDb: options.getDb }));
  router.use('/flashcards', createFlashcardsRouter({ getDb: options.getDb }));

  return router;
}