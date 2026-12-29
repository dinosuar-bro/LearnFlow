import type { ProviderKind } from './settings.js';
import { isErrorCode } from '../errors.js';
import type { ApiErrorBody } from '../errors.js';

/** ISO 8601 字符串；数据库存 UTC，接口层统一返回字符串。 */
export type IsoDateTime = string;

export interface PaginationQuery {
  /** 上一页最后一条记录的 id；首页不传。 */
  cursor?: string;
  limit?: number;
}

export interface PaginationMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiSuccess<T> {
  data: T;
  meta?: PaginationMeta;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiErrorBody;

export interface HealthDto {
  status: 'ok';
  /** 进程已运行秒数，用于确认服务是否刚重启。 */
  uptimeSeconds?: number;
  /** 数据库探测结果；未配置探测时不返回。 */
  db?: 'ok' | 'error';
  /**
   * ASR / LLM 是否为 mock。mock 返回固定示例内容，与上传的音频无关；
   * 前端据此提示「演示模式」，避免把示例转写当成真实结果。
   */
  providers?: {
    asr: 'mock' | 'real';
    llm: 'mock' | 'real';
  };
  /** 真实接口模式下是否仍使用默认演示配置，不代表已配置供应商。 */
  demoDefaults?: Record<ProviderKind, boolean>;
}

/** 前端识别失败响应时使用，避免把外部报文当成错误体。 */
export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }

  const error = (value as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const { code, message } = error as { code?: unknown; message?: unknown };
  return typeof message === 'string' && isErrorCode(code);
}
