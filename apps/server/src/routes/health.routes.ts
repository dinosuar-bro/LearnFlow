import { Router } from 'express';
import type { ApiSuccess, HealthDto } from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import { logger, toLogError } from '../lib/logger.js';

export interface HealthRouterOptions {
  /** 传入时额外做一次数据库探测；不传只返回进程存活。 */
  getDb?: () => Promise<DbClient>;
  /** 当前可实际调用的 provider 模式；每次请求实时求值，不触发实例创建。 */
  providers?: () => HealthDto['providers'];
  /** 各环节真实接口模式是否仅使用默认演示配置，与已接入的真实服务区分。 */
  isDemoDefault?: (kind: 'asr' | 'llm') => boolean;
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
    const demoDefaults = options.isDemoDefault
      ? { asr: options.isDemoDefault('asr'), llm: options.isDemoDefault('llm') }
      : undefined;
    const base: HealthDto = {
      status: 'ok' as const,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      ...(providers ? { providers } : {}),
      ...(demoDefaults ? { demoDefaults } : {}),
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
