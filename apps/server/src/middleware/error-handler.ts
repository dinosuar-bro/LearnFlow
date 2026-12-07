import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import type { ApiErrorBody, ApiErrorDetail, ErrorCode } from '@learnflow/shared';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';

interface BodyParserError {
  type?: unknown;
  status?: unknown;
}

function bodyParserCode(error: unknown): ErrorCode | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const type = (error as BodyParserError).type;
  if (type === 'entity.parse.failed') {
    return 'VALIDATION_ERROR';
  }
  if (type === 'entity.too.large') {
    return 'PAYLOAD_TOO_LARGE';
  }
  return null;
}

function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  details?: ApiErrorDetail[],
  headers?: Record<string, string>,
): void {
  const body: ApiErrorBody = {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  };
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      res.setHeader(name, value);
    }
  }
  res.status(status).json(body);
}

/** 未匹配的接口统一返回 404，响应体与业务错误一致。 */
export const notFoundHandler: RequestHandler = (req, res) => {
  logger.warn('route_not_found', {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl.split('?')[0],
  });
  sendError(res, 404, 'NOT_FOUND', '接口不存在');
};

/** 全局错误兜底：不把异常栈、原始报文、密钥或绝对路径返回给客户端。 */
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    logger.warn('request_failed', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      code: error.code,
      status: error.status,
    });
    sendError(res, error.status, error.code, error.message, error.details, error.headers);
    return;
  }

  const parserCode = bodyParserCode(error);
  if (parserCode) {
    const message =
      parserCode === 'PAYLOAD_TOO_LARGE' ? '请求体超过大小限制' : '请求体不是合法的 JSON';
    logger.warn('request_body_invalid', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      code: parserCode,
    });
    sendError(res, parserCode === 'PAYLOAD_TOO_LARGE' ? 413 : 400, parserCode, message);
    return;
  }

  logger.error('unhandled_error', {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl.split('?')[0],
    error: toLogError(error),
  });
  sendError(res, 500, 'INTERNAL_ERROR', '服务器内部错误，请稍后重试');
};
