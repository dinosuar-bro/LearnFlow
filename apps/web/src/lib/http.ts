import type { ApiSuccess, ErrorCode, PaginationMeta } from '@learnflow/shared';
import { isApiErrorBody } from '@learnflow/shared';

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/+$/, '');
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

export interface ApiResult<T> {
  data: T;
  meta?: PaginationMeta;
}

function parsePayload(text: string): unknown {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toApiError(payload: unknown, status: number): ApiError {
  if (isApiErrorBody(payload)) {
    return new ApiError(payload.error.code, payload.error.message, {
      status,
      details: payload.error.details,
    });
  }
  return new ApiError('INTERNAL_ERROR', '服务器返回了无法识别的响应', { status });
}

/**
 * 统一请求封装：返回 `{ data, meta? }`，错误转换为 ApiError。
 * 页面不重复写 try/catch 提示，由调用方或全局反馈统一处理。
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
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
      signal: init.signal ?? controller.signal,
    });

    if (response.status === 204) {
      return { data: undefined as T };
    }

    const payload = parsePayload(await response.text());

    if (!response.ok) {
      throw toApiError(payload, response.status);
    }

    if (typeof payload !== 'object' || payload === null || !('data' in payload)) {
      throw new ApiError('INTERNAL_ERROR', '服务器响应格式不正确', {
        status: response.status,
      });
    }

    const success = payload as ApiSuccess<T>;
    return {
      data: success.data,
      ...(success.meta ? { meta: success.meta } : {}),
    };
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

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const result = await request<T>(path, init);
  return result.data;
}

export async function apiRequestWithMeta<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  return request<T>(path, init);
}

export interface UploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * 上传走 XHR 以获得进度与取消能力；超大文件不使用 fetch 的超时，
 * 失败体仍然是统一的 `{ error: { code, message } }`。
 */
export function uploadFormData<T>(
  path: string,
  formData: FormData,
  options: UploadOptions = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}${path}`);
    xhr.responseType = 'text';

    const onAbort = () => xhr.abort();

    if (options.signal) {
      if (options.signal.aborted) {
        reject(new DOMException('上传已取消', 'AbortError'));
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) {
        return;
      }
      options.onProgress?.(Math.round((event.loaded / event.total) * 100));
    };

    xhr.onload = () => {
      options.signal?.removeEventListener('abort', onAbort);
      const payload = parsePayload(xhr.responseText);

      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof payload === 'object' && payload !== null && 'data' in payload) {
          resolve((payload as ApiSuccess<T>).data);
          return;
        }
        reject(new ApiError('INTERNAL_ERROR', '服务器响应格式不正确', { status: xhr.status }));
        return;
      }

      reject(toApiError(payload, xhr.status));
    };

    xhr.onerror = () => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError('INTERNAL_ERROR', '无法连接服务器，请确认后端已启动'));
    };

    xhr.onabort = () => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('上传已取消', 'AbortError'));
    };

    xhr.send(formData);
  });
}