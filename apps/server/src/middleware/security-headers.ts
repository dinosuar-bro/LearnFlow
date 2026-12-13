import type { RequestHandler } from 'express';

/**
 * 最小安全响应头（不引入 helmet 依赖）。
 *
 * API 只返回 JSON 与音频流，不需要被嵌入 iframe，也不应让浏览器猜测内容类型：
 * - nosniff 阻止把 JSON 当脚本执行；
 * - DENY 阻止点击劫持；
 * - no-referrer 避免把带 id 的 URL 通过 Referer 泄漏给第三方。
 */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
};