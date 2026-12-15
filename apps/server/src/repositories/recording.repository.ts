import { v7 as uuidv7 } from 'uuid';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  type FailedStage,
  type RecordingStatus,
} from '@learnflow/shared';
import type { Recording } from '../generated/prisma/client.js';
import type { DbClient } from '../db/client.js';

export interface CreateRecordingData {
  id?: string;
  title: string;
  originalFilename: string;
  filePath: string;
  fileSizeBytes: number;
  mimeType: string;
  durationMs: number;
  language?: string;
  status?: RecordingStatus;
}

export interface ListRecordingsOptions {
  cursor?: string;
  limit?: number;
  status?: RecordingStatus;
}

export interface RecordingListResult {
  items: Recording[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface RecordingStatusUpdate {
  status: RecordingStatus;
  failedStage?: FailedStage | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  retryCount?: number;
}

/** 演示数据的音频来源修正：只改文件元信息，不动状态机与用户内容。 */
export interface RecordingAudioSourceUpdate {
  filePath: string;
  fileSizeBytes: number;
  mimeType: string;
  originalFilename: string;
  durationMs: number;
}

export function createRecordingRepository(db: DbClient) {
  return {
    create(data: CreateRecordingData): Promise<Recording> {
      return db.recording.create({
        data: {
          id: data.id ?? uuidv7(),
          title: data.title,
          originalFilename: data.originalFilename,
          filePath: data.filePath,
          fileSizeBytes: data.fileSizeBytes,
          mimeType: data.mimeType,
          durationMs: data.durationMs,
          language: data.language ?? 'zh-CN',
          status: data.status ?? 'uploaded',
        },
      });
    },

    findById(id: string): Promise<Recording | null> {
      return db.recording.findUnique({ where: { id } });
    },

    async list(options: ListRecordingsOptions = {}): Promise<RecordingListResult> {
      const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
      const rows = await db.recording.findMany({
        where: options.status ? { status: options.status } : undefined,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      });

      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      return {
        items,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
        hasMore,
      };
    },

    updateStatus(id: string, update: RecordingStatusUpdate): Promise<Recording> {
      return db.recording.update({
        where: { id },
        data: {
          status: update.status,
          ...(update.failedStage !== undefined ? { failedStage: update.failedStage } : {}),
          ...(update.errorCode !== undefined ? { errorCode: update.errorCode } : {}),
          ...(update.errorMessage !== undefined ? { errorMessage: update.errorMessage } : {}),
          ...(update.retryCount !== undefined ? { retryCount: update.retryCount } : {}),
        },
      });
    },

    /**
     * 仅当当前状态在 `from` 中时才更新，返回是否抢到迁移。
     * 用单条条件 UPDATE 实现 compare-and-set，避免两个任务同时推进同一条录音。
     */
    async transitionStatus(
      id: string,
      from: readonly RecordingStatus[],
      update: RecordingStatusUpdate,
    ): Promise<boolean> {
      const result = await db.recording.updateMany({
        where: { id, status: { in: [...from] } },
        data: {
          status: update.status,
          ...(update.failedStage !== undefined ? { failedStage: update.failedStage } : {}),
          ...(update.errorCode !== undefined ? { errorCode: update.errorCode } : {}),
          ...(update.errorMessage !== undefined ? { errorMessage: update.errorMessage } : {}),
          ...(update.retryCount !== undefined ? { retryCount: update.retryCount } : {}),
        },
      });
      return result.count > 0;
    },

    deleteById(id: string): Promise<Recording> {
      return db.recording.delete({ where: { id } });
    },

    updateAudioSource(id: string, data: RecordingAudioSourceUpdate): Promise<Recording> {
      return db.recording.update({ where: { id }, data });
    },
  };
}

export type RecordingRepository = ReturnType<typeof createRecordingRepository>;
