/**
 * 统一错误码。前端按错误码映射中文提示，后端按错误码决定 HTTP 状态。
 * 新增错误码时必须同时补齐 `ERROR_HTTP_STATUS`，契约测试会校验。
 */

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'NOT_FOUND',
  'CONFLICT',
  'RANGE_NOT_SATISFIABLE',
  'ASR_FAILED',
  'LLM_FAILED',
  'PROCESSING_FAILED',
  'INTERRUPTED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RANGE_NOT_SATISFIABLE: 416,
  ASR_FAILED: 502,
  LLM_FAILED: 502,
  PROCESSING_FAILED: 500,
  INTERRUPTED: 500,
  INTERNAL_ERROR: 500,
};

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

/** 失败响应体：`{ error: { code, message, details? } }`。 */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: ApiErrorDetail[];
  };
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
