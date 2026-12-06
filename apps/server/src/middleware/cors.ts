import type { RequestHandler } from 'express';
import { env } from '../config/env.js';

/**
 * 只允许 WEB_ORIGIN 跨域访问。开发时前端走 Vite 代理，同源请求不带 Origin；
 * 直接访问 http://127.0.0.1:3000 或从其他页面发起的请求不会拿到 CORS 头。
 */
export const cors: RequestHandler = (req, res, next) => {
  const origin = req.header('origin');

  if (origin && origin === env.webOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-Request-Id');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Range, Accept-Ranges, Content-Length, X-Request-Id',
    );
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
};
