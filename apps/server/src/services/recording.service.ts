import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { v7 as uuidv7 } from 'uuid';
import {
  DEFAULT_LANGUAGE,
  FAILED_STAGES,
  TEXT_LIMITS,
  type FailedStage,
  type PaginationMeta,
  type RecordingDto,
  type RecordingStatus,
} from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import type { Recording } from '../generated/prisma/client.js';
import { AppError } from '../lib/app-error.js';
import { getAudioExtension, sanitizeOriginalFilename } from '../lib/file-type.js';
import type { ParsedRecordingListQuery } from '../lib/pagination.js';
import { logger, toLogError } from '../lib/logger.js';
import { createKnowledgePointRepository } from '../repositories/knowledge-point.repository.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import type { MultipartFile } from '../lib/multipart.js';
import { isProcessingStatus } from './recording-state.js';
import { deleteRecordingDirectory } from './storage.service.js';

export interface CreateRecordingInput {
  fields: Record<string, string>;
  file: MultipartFile;
}

export interface RecordingListPage {
  items: RecordingDto[];
  meta: PaginationMeta;
}

export function toRecordingDto(recording: Recording): RecordingDto {
  return {
    id: recording.id,
    title: recording.title,
    originalFilename: recording.originalFilename,
    fileSizeBytes: recording.fileSizeBytes,
    mimeType: recording.mimeType,
    durationMs: recording.durationMs,
    language: recording.language,
    status: recording.status as RecordingStatus,
    failedStage: (recording.failedStage as FailedStage | null) ?? null,
    errorCode: recording.errorCode,
    errorMessage: recording.errorMessage,
    retryCount: recording.retryCount,
    createdAt: recording.createdAt.toISOString(),
    updatedAt: recording.updatedAt.toISOString(),
  };
}

function readTitle(fields: Record<string, string>): string {
  const title = (fields.title ?? '').trim();
  if (!title) {
    throw new AppError('VALIDATION_ERROR', '标题不能为空', {
      details: [{ field: 'title', message: '标题不能为空' }],
    });
  }
  if (title.length > TEXT_LIMITS.recordingTitle) {
    throw new AppError(
      'VALIDATION_ERROR',
      `标题不能超过 ${TEXT_LIMITS.recordingTitle} 个字符`,
      { details: [{ field: 'title', message: '标题超长' }] },
    );
  }
  return title;
}

function readLanguage(fields: Record<string, string>): string {
  const language = (fields.language ?? '').trim() || DEFAULT_LANGUAGE;
  if (language.length > 20 || !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language)) {
    throw new AppError('VALIDATION_ERROR', '语言格式不合法，例如 zh-CN', {
      details: [{ field: 'language', message: '语言格式不合法' }],
    });
  }
  return language;
}

/**
 * 临时文件已在中间件写完；这里先原子移动到正式目录，再写数据库。
 * 数据库写入失败时删除已移动的文件，保证不会留下没有记录的孤儿音频。
 */
export async function createRecordingFromUpload(
  db: DbClient,
  uploadDir: string,
  input: CreateRecordingInput,
): Promise<RecordingDto> {
  const title = readTitle(input.fields);
  const language = readLanguage(input.fields);

  const originalFilename = sanitizeOriginalFilename(input.file.filename);
  if (!originalFilename) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '文件名不能为空');
  }

  const extension = getAudioExtension(originalFilename);
  if (!extension) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '不支持的音频格式');
  }

  if (input.file.sizeBytes <= 0) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '音频文件不能为空');
  }

  const id = uuidv7();
  const relativePath = `recordings/${id}/original.${extension}`;
  const finalDirectory = path.join(uploadDir, 'recordings', id);
  const finalPath = path.join(finalDirectory, `original.${extension}`);

  await mkdir(finalDirectory, { recursive: true });

  try {
    await rename(input.file.tempPath, finalPath);

    const recording = await createRecordingRepository(db).create({
      id,
      title,
      originalFilename,
      filePath: relativePath,
      fileSizeBytes: input.file.sizeBytes,
      mimeType: input.file.mimeType,
      durationMs: 0,
      language,
      status: 'uploaded',
    });

    logger.info('recording_created', {
      recordingId: recording.id,
      fileSizeBytes: recording.fileSizeBytes,
      mimeType: recording.mimeType,
    });

    return toRecordingDto(recording);
  } catch (error) {
    await rm(finalDirectory, { recursive: true, force: true }).catch((cleanupError: unknown) => {
      logger.error('recording_upload_cleanup_failed', {
        recordingId: id,
        error: toLogError(cleanupError),
      });
    });
    throw error;
  }
}

export async function listRecordings(
  db: DbClient,
  query: ParsedRecordingListQuery,
): Promise<RecordingListPage> {
  const repository = createRecordingRepository(db);

  if (query.cursor) {
    const cursorExists = await repository.findById(query.cursor);
    if (!cursorExists) {
      throw new AppError('VALIDATION_ERROR', '分页游标无效', {
        details: [{ field: 'cursor', message: '记录不存在' }],
      });
    }
  }

  const result = await repository.list(query);
  return {
    items: result.items.map(toRecordingDto),
    meta: { nextCursor: result.nextCursor, hasMore: result.hasMore },
  };
}

export async function getRecording(db: DbClient, id: string): Promise<RecordingDto> {
  const recording = await createRecordingRepository(db).findById(id);
  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }
  return toRecordingDto(recording);
}

export async function getRecordingModel(db: DbClient, id: string): Promise<Recording> {
  const recording = await createRecordingRepository(db).findById(id);
  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }
  return recording;
}

export async function deleteRecording(
  db: DbClient,
  uploadDir: string,
  id: string,
): Promise<void> {
  const repository = createRecordingRepository(db);
  const recording = await repository.findById(id);

  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }

  await repository.deleteById(id);
  await deleteRecordingDirectory(uploadDir, id);

  logger.info('recording_deleted', { recordingId: id });
}

export interface RetryRecordingResult {
  recording: RecordingDto;
  /** 实际重试的阶段，路由据此决定投递转写还是结构化任务。 */
  stage: FailedStage;
}

/** POST /recordings/:id/retry 的可选请求体：不传 stage 时按 failed_stage 自动选择。 */
export function parseRetryStageRequest(body: unknown): FailedStage | undefined {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', '请求体必须是 JSON 对象');
  }

  const record = body as Record<string, unknown>;
  const raw = record.stage;
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string' || !(FAILED_STAGES as readonly string[]).includes(raw)) {
    throw new AppError('VALIDATION_ERROR', '重试阶段不合法', {
      details: [{ field: 'stage', message: `允许值：${FAILED_STAGES.join(', ')}` }],
    });
  }
  return raw as FailedStage;
}

/**
 * 读取「确认覆盖手动编辑」标志。
 * 重新整理会用 LLM 结果整体替换知识点，用户手改过的内容会丢失，必须显式确认。
 */
export function parseForceOverwrite(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return false;
  }
  return (body as Record<string, unknown>).force === true;
}

/**
 * 按失败阶段手动重试：仅 failed 状态可重试，自动选择 transcribing / structuring。
 * 条件更新 failed → 目标状态抢占任务，保证并发点击只有一个请求成功。
 */
export async function retryRecording(
  db: DbClient,
  id: string,
  requestedStage?: FailedStage,
  options: { forceOverwrite?: boolean } = {},
): Promise<RetryRecordingResult> {
  const repository = createRecordingRepository(db);
  const recording = await repository.findById(id);

  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }

  const status = recording.status as RecordingStatus;
  if (status !== 'failed') {
    throw new AppError(
      'CONFLICT',
      isProcessingStatus(status) ? '任务正在处理中，请稍候' : '当前状态无需重试',
    );
  }

  const failedStage = recording.failedStage as FailedStage | null;
  if (!failedStage || !(FAILED_STAGES as readonly string[]).includes(failedStage)) {
    throw new AppError('CONFLICT', '失败阶段缺失，无法重试');
  }
  if (requestedStage && requestedStage !== failedStage) {
    throw new AppError('CONFLICT', `当前失败阶段为 ${failedStage}，不能按 ${requestedStage} 重试`);
  }

  // 重新整理会整体替换知识点；用户手改过的内容需要显式确认才允许覆盖。
  if (failedStage === 'structuring' && !options.forceOverwrite) {
    const editedCount = await createKnowledgePointRepository(db).countManuallyEdited(id);
    if (editedCount > 0) {
      throw new AppError(
        'CONFLICT',
        `有 ${editedCount} 条知识点已被手动修改，重新整理会用 AI 结果覆盖这些修改`,
        {
          details: [
            {
              field: 'force',
              message: '确认覆盖请提交 { "force": true }',
            },
          ],
        },
      );
    }
  }

  const claimed = await repository.transitionStatus(id, ['failed'], {
    status: failedStage,
    failedStage: null,
    errorCode: null,
    errorMessage: null,
    retryCount: 0,
  });
  if (!claimed) {
    throw new AppError('CONFLICT', '重试任务已被其他请求领取');
  }

  const updated = await repository.findById(id);
  if (!updated) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }

  logger.info('recording_retry_requested', { recordingId: id, stage: failedStage });
  return { recording: toRecordingDto(updated), stage: failedStage };
}