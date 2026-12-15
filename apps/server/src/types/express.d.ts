import 'express';

declare global {
  namespace Express {
    interface Request {
      /** 由 request-id 中间件写入；错误响应与日志共用同一个 ID。 */
      requestId: string;
    }
  }
}

export {};
