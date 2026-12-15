import type { RequestHandler } from 'express';
import { logger } from '../lib/logger.js';

/** 记录请求结果；健康检查成功只记 debug，避免轮询日志淹没真实请求。 */
export const requestLogger: RequestHandler = (req, res, next) => {
  const startedAt = Date.now();
  const path = req.originalUrl.split('?')[0] ?? req.originalUrl;

  res.on('finish', () => {
    const context = {
      requestId: req.requestId,
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
    };

    if (path.startsWith('/api/v1/health') && res.statusCode < 400) {
      logger.debug('http_request', context);
      return;
    }

    logger.info('http_request', context);
  });

  next();
};
