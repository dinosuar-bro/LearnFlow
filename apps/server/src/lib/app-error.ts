import { ERROR_HTTP_STATUS } from '@learnflow/shared';
import type { ApiErrorDetail, ErrorCode } from '@learnflow/shared';

/** 业务错误：携带统一错误码，由全局错误中间件转换为响应体。 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: ApiErrorDetail[];

  constructor(
    code: ErrorCode,
    message: string,
    options: { status?: number; details?: ApiErrorDetail[] } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? ERROR_HTTP_STATUS[code];
    this.details = options.details;
  }
}
