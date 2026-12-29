import { Router } from 'express';
import type { HealthDto } from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import { createFlashcardsRouter } from './flashcards.routes.js';
import { createHealthRouter } from './health.routes.js';
import { createKnowledgePointsRouter } from './knowledge-points.routes.js';
import { createRecordingsRouter } from './recordings.routes.js';
import { createSettingsRouter } from './settings.routes.js';
import { createTodosRouter } from './todos.routes.js';
import type { SettingsService } from '../services/settings.service.js';

export interface ApiRouterOptions {
  getDb: () => Promise<DbClient>;
  uploadDir: string;
  maxUploadBytes: number;
  enqueueTranscription: (recordingId: string) => void;
  enqueueExtraction: (recordingId: string) => void;
  /** 每次请求实时求值：网页保存配置后健康检查要立刻反映新模式。 */
  providers: () => NonNullable<HealthDto['providers']>;
  isDemoDefault?: (kind: 'asr' | 'llm') => boolean;
  settings: SettingsService;
  onSettingsChanged: () => void;
  /** 连通性测试最小间隔；测试传 0。 */
  settingsTestIntervalMs?: number;
}

/** `/api/v1` 下的路由注册入口；功能分支只在这里追加一行。 */
export function createApiRouter(options: ApiRouterOptions): Router {
  const router = Router();

  router.use('/health', createHealthRouter({
    getDb: options.getDb,
    providers: options.providers,
    ...(options.isDemoDefault ? { isDemoDefault: options.isDemoDefault } : {}),
  }));
  router.use(
    '/settings',
    createSettingsRouter({
      settings: options.settings,
      onChanged: options.onSettingsChanged,
      ...(options.settingsTestIntervalMs !== undefined
        ? { testIntervalMs: options.settingsTestIntervalMs }
        : {}),
    }),
  );
  router.use('/recordings', createRecordingsRouter(options));
  router.use('/todos', createTodosRouter({ getDb: options.getDb }));
  router.use('/knowledge-points', createKnowledgePointsRouter({ getDb: options.getDb }));
  router.use('/flashcards', createFlashcardsRouter({ getDb: options.getDb }));

  return router;
}
