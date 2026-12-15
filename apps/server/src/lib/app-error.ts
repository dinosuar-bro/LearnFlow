import { ERROR_HTTP_STATUS } from '@learnflow/shared';
import type { ApiErrorDetail, ErrorCode } from '@learnflow/shared';

/** 业务错误：携带统一错误码，由全局错误中间件转换为响应体。 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: ApiErrorDetail[];
  /** 需要随错误响应一起返回的协议头，例如 416 的 Content-Range。 */
  readonly headers?: Record<string, string>;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      status?: number;
      details?: ApiErrorDetail[];
      headers?: Record<string, string>;
    } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? ERROR_HTTP_STATUS[code];
    this.details = options.details;
    this.headers = options.headers;
  }
}
