import { Router, type RequestHandler } from 'express';
import type {
  ApiSuccess,
  TestConnectionResultDto,
  ModelSettingsDto,
} from '@learnflow/shared';
import { logger } from '../lib/logger.js';
import { parseTestConnectionRequest, parseUpdateSettingsRequest } from '../services/settings-request.js';
import type { SettingsService } from '../services/settings.service.js';

export interface SettingsRouterOptions {
  settings: SettingsService;
  /** 保存成功后调用，让下一次任务拿到新配置（实现见 provider-registry）。 */
  onChanged: () => void;
  /** 连通性测试的最小间隔；测试传 0，生产用默认值。 */
  testIntervalMs?: number;
}

/**
 * 密钥接口的额外响应头：
 * - no-store：禁止任何中间层缓存，避免打码值或配置落进磁盘缓存；
 * - no-referrer/Pragma 双保险，老浏览器也能识别。
 */
const sensitiveHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
};

const TEST_INTERVAL_MS = 3_000;

/**
 * 简单的节流：连通性测试会真实扣供应商额度，
 * 连续点击不应变成对第三方服务的压测。按来源地址统计，单实例足够。
 */
function createThrottle(intervalMs: number): RequestHandler {
  const lastAt = new Map<string, number>();
  return (req, res, next) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const previous = lastAt.get(key) ?? 0;
    if (now - previous < intervalMs) {
      const retryAfter = Math.ceil((intervalMs - (now - previous)) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        error: { code: 'CONFLICT', message: `测试过于频繁，请 ${retryAfter} 秒后再试` },
      });
      return;
    }
    lastAt.set(key, now);
    next();
  };
}

export function createSettingsRouter(options: SettingsRouterOptions): Router {
  const router = Router();

  router.get('/', sensitiveHeaders, (_req, res) => {
    const body: ApiSuccess<ModelSettingsDto> = { data: options.settings.getDto() };
    res.status(200).json(body);
  });

  router.put('/', sensitiveHeaders, async (req, res) => {
    const input = parseUpdateSettingsRequest(req.body);
    const dto = await options.settings.update(input);
    options.onChanged();
    const body: ApiSuccess<ModelSettingsDto> = { data: dto };
    res.status(200).json(body);
  });

  router.delete('/', sensitiveHeaders, async (_req, res) => {
    const dto = await options.settings.clear();
    options.onChanged();
    logger.info('model_settings_reset_to_env');
    const body: ApiSuccess<ModelSettingsDto> = { data: dto };
    res.status(200).json(body);
  });

  router.post(
    '/test',
    sensitiveHeaders,
    createThrottle(options.testIntervalMs ?? TEST_INTERVAL_MS),
    async (req, res) => {
      const input = parseTestConnectionRequest(req.body);
      const result = await options.settings.test(input);
      const body: ApiSuccess<TestConnectionResultDto> = { data: result };
      res.status(200).json(body);
    },
  );

  return router;
}
