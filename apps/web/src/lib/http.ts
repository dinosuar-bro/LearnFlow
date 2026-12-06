import type { ApiSuccess, ErrorCode } from '@learnflow/shared';
import { isApiErrorBody } from '@learnflow/shared';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status?: number;
  readonly details?: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    options: { status?: number; details?: unknown } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = options.status;
    this.details = options.details;
  }
}

/**
 * 统一请求封装：只返回 `{ data }` 中的资源，错误转换为 ApiError。
 * 页面不重复写 try/catch 提示，由调用方或全局反馈统一处理。
 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers = new Headers(init.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      if (isApiErrorBody(payload)) {
        throw new ApiError(payload.error.code, payload.error.message, {
          status: response.status,
          details: payload.error.details,
        });
      }
      throw new ApiError('INTERNAL_ERROR', '服务器返回了无法识别的响应', {
        status: response.status,
      });
    }

    if (typeof payload !== 'object' || payload === null || !('data' in payload)) {
      throw new ApiError('INTERNAL_ERROR', '服务器响应格式不正确', {
        status: response.status,
      });
    }

    return (payload as ApiSuccess<T>).data;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('INTERNAL_ERROR', '请求超时，请稍后重试');
    }
    throw new ApiError('INTERNAL_ERROR', '无法连接服务器，请确认后端已启动');
  } finally {
    window.clearTimeout(timeout);
  }
}
