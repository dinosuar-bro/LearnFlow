import { Router } from 'express';
import type { ApiSuccess, HealthDto } from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import { logger, toLogError } from '../lib/logger.js';

export interface HealthRouterOptions {
  /** 传入时额外做一次数据库探测；不传只返回进程存活。 */
  getDb?: () => Promise<DbClient>;
  /** 未配置真实 provider 时前端据此显示演示模式提示；每次请求实时求值。 */
  providers?: () => HealthDto['providers'];
}

const PROBE_TIMEOUT_MS = 2_000;

/**
 * 健康检查：进程存活返回 200，数据库探测失败返回 503。
 * 只返回状态与耗时，不暴露连接串、表结构或版本号。
 */
export function createHealthRouter(options: HealthRouterOptions = {}): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get('/', async (_req, res) => {
    const providers = options.providers?.();
    const base: HealthDto = {
      status: 'ok' as const,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      ...(providers ? { providers } : {}),
    };

    if (!options.getDb) {
      const body: ApiSuccess<HealthDto> = { data: base };
      res.status(200).json(body);
      return;
    }

    try {
      const db = await options.getDb();
      await Promise.race([
        db.$queryRaw`SELECT 1`,
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error('database probe timeout')), PROBE_TIMEOUT_MS);
        }),
      ]);
      const body: ApiSuccess<HealthDto> = { data: { ...base, db: 'ok' } };
      res.status(200).json(body);
    } catch (error) {
      logger.error('health_db_probe_failed', { error: toLogError(error) });
      const body: ApiSuccess<HealthDto> = { data: { ...base, db: 'error' } };
      res.status(503).json(body);
    }
  });

  return router;
}
