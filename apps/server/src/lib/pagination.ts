import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  RECORDING_STATUSES,
  type RecordingStatus,
} from '@learnflow/shared';
import { AppError } from './app-error.js';

function firstValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
}

function parseLimit(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_PAGE_SIZE;
  }

  if (!/^\d+$/.test(raw)) {
    throw new AppError('VALIDATION_ERROR', `limit 必须是 1～${MAX_PAGE_SIZE} 的整数`, {
      details: [{ field: 'limit', message: '不是合法整数' }],
    });
  }

  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new AppError('VALIDATION_ERROR', `limit 必须是 1～${MAX_PAGE_SIZE} 的整数`, {
      details: [{ field: 'limit', message: '超出允许范围' }],
    });
  }
  return limit;
}

function parseStatus(raw: string | undefined): RecordingStatus | undefined {
  if (raw === undefined) {
    return undefined;
  }

  if (!(RECORDING_STATUSES as readonly string[]).includes(raw)) {
    throw new AppError('VALIDATION_ERROR', '不支持的录音状态筛选值', {
      details: [{ field: 'status', message: `允许值：${RECORDING_STATUSES.join(', ')}` }],
    });
  }
  return raw as RecordingStatus;
}

export interface ParsedRecordingListQuery {
  cursor?: string;
  limit: number;
  status?: RecordingStatus;
}

/** 解析列表查询参数；非法值直接抛出统一 400，不把原始 query 交给 Prisma。 */
export function parseRecordingListQuery(query: Record<string, unknown>): ParsedRecordingListQuery {
  const cursor = firstValue(query.cursor)?.trim();
  if (cursor !== undefined && (cursor.length === 0 || cursor.length > 128)) {
    throw new AppError('VALIDATION_ERROR', '分页游标不合法', {
      details: [{ field: 'cursor', message: '长度必须在 1～128 之间' }],
    });
  }

  const status = parseStatus(firstValue(query.status));
  return {
    limit: parseLimit(firstValue(query.limit)),
    ...(cursor ? { cursor } : {}),
    ...(status ? { status } : {}),
  };
}