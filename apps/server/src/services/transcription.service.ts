import {
  MAX_AUTO_RETRY_COUNT,
  TEXT_LIMITS,
  type ErrorCode,
  type RecordingStatus,
} from '@learnflow/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';
import {
  AsrProviderError,
  type AsrProvider,
  type AsrSegmentResult,
  type AsrTranscription,
} from '../providers/asr/index.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import { createTranscriptRepository } from '../repositories/transcript.repository.js';
import { canTransition } from './recording-state.js';
import { statAudioFile } from './storage.service.js';

/** 与计划书一致：首次失败后最多再自动重试 3 次，退避 2s/8s/20s。 */
export const DEFAULT_RETRY_DELAYS_MS = [2_000, 8_000, 20_000] as const;

export type TranscriptionOutcome = 'transcribed' | 'failed' | 'skipped';

export interface TranscriptionServiceOptions {
  getDb: () => Promise<PrismaClient>;
  uploadDir: string;
  provider: AsrProvider;
  /** 测试可注入 0；长度必须等于 MAX_AUTO_RETRY_COUNT。 */
  retryDelaysMs?: readonly number[];
}

export interface TranscriptionService {
  transcribeRecording(recordingId: string): Promise<TranscriptionOutcome>;
}

type RecordingRepository = ReturnType<typeof createRecordingRepository>;

interface FailureInfo {
  code: ErrorCode;
  message: string;
}

function normalizeRetryDelays(value: readonly number[] | undefined): readonly number[] {
  const delays = value ?? DEFAULT_RETRY_DELAYS_MS;
  if (
    delays.length !== MAX_AUTO_RETRY_COUNT ||
    delays.some((delay) => !Number.isInteger(delay) || delay < 0)
  ) {
    throw new Error(`retryDelaysMs 必须是 ${MAX_AUTO_RETRY_COUNT} 个非负整数`);
  }
  return delays;
}

function isRetryable(error: unknown): boolean {
  return error instanceof AsrProviderError && error.retryable;
}

function describeFailure(error: unknown): FailureInfo {
  if (error instanceof AsrProviderError) {
    switch (error.kind) {
      case 'timeout':
        return { code: 'ASR_FAILED', message: '转写超时，请稍后重试' };
      case 'rate_limited':
        return { code: 'ASR_FAILED', message: '转写服务繁忙，请稍后重试' };
      case 'file_unreadable':
        return { code: 'PROCESSING_FAILED', message: '音频文件不可读，无法转写' };
      default:
        return { code: 'ASR_FAILED', message: '转写失败，请稍后重试' };
    }
  }

  if (error instanceof AppError) {
    return { code: 'PROCESSING_FAILED', message: error.message };
  }

  return { code: 'PROCESSING_FAILED', message: '转写失败，请稍后重试' };
}

function truncateMessage(message: string): string {
  return message.length > TEXT_LIMITS.recordingErrorMessage
    ? `${message.slice(0, TEXT_LIMITS.recordingErrorMessage - 1)}…`
    : message;
}

/**
 * 转写分段强校验：非空、时间合法、按时间单调、文本非空且不超长。
 * seq_no 由写入时按数组下标生成，因此这里校验数组顺序即等价于 seq_no 单调唯一。
 */
export function validateSegments(segments: readonly AsrSegmentResult[]): void {
  if (segments.length === 0) {
    throw new AppError('PROCESSING_FAILED', '转写结果缺少分段');
  }

  let previousStartMs = -1;
  for (const [index, segment] of segments.entries()) {
    const position = index + 1;
    if (
      !Number.isInteger(segment.startMs) ||
      !Number.isInteger(segment.endMs) ||
      segment.startMs < 0
    ) {
      throw new AppError('PROCESSING_FAILED', `第 ${position} 段开始时间不合法`);
    }
    if (segment.endMs <= segment.startMs) {
      throw new AppError('PROCESSING_FAILED', `第 ${position} 段结束时间必须大于开始时间`);
    }
    if (segment.startMs < previousStartMs) {
      throw new AppError('PROCESSING_FAILED', `第 ${position} 段开始时间必须单调递增`);
    }
    if (typeof segment.text !== 'string' || !segment.text.trim()) {
      throw new AppError('PROCESSING_FAILED', `第 ${position} 段文本不能为空`);
    }
    if (segment.text.length > TEXT_LIMITS.segmentText) {
      throw new AppError(
        'PROCESSING_FAILED',
        `第 ${position} 段文本超过 ${TEXT_LIMITS.segmentText} 个字符`,
      );
    }
    previousStartMs = segment.startMs;
  }
}

async function markFailed(options: {
  repository: RecordingRepository;
  recordingId: string;
  retryCount: number;
  error: unknown;
  startedAt: number;
}): Promise<void> {
  const failure = describeFailure(options.error);
  const marked = await options.repository
    .transitionStatus(options.recordingId, ['transcribing'], {
      status: 'failed',
      failedStage: 'transcribing',
      errorCode: failure.code,
      errorMessage: truncateMessage(failure.message),
      retryCount: options.retryCount,
    })
    .catch((markError: unknown) => {
      logger.error('transcription_failure_not_recorded', {
        recordingId: options.recordingId,
        error: toLogError(markError),
      });
      return false;
    });

  logger.error('transcription_failed', {
    recordingId: options.recordingId,
    durationMs: Date.now() - options.startedAt,
    retryCount: options.retryCount,
    errorCode: failure.code,
    marked,
    error: toLogError(options.error),
  });
}

/**
 * 转写与状态推进放在同一事务：先删除旧转写（手动重试覆盖），再写入新转写，
 * 最后 transcribing → transcribed；任一步失败整体回滚，不落半成品。
 */
async function persistTranscription(
  db: PrismaClient,
  provider: AsrProvider,
  recordingId: string,
  result: AsrTranscription,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const transcripts = createTranscriptRepository(tx);
    await transcripts.deleteByRecordingId(recordingId);
    await transcripts.createWithSegments({
      recordingId,
      fullText: result.text,
      language: result.language,
      asrProvider: provider.name,
      asrModel: provider.model,
      segments: result.segments.map((segment, index) => ({
        seqNo: index,
        startMs: segment.startMs,
        endMs: segment.endMs,
        text: segment.text,
        confidence: segment.confidence,
      })),
    });

    const advanced = await createRecordingRepository(tx).transitionStatus(
      recordingId,
      ['transcribing'],
      { status: 'transcribed' },
    );
    if (!advanced) {
      throw new AppError('CONFLICT', '录音状态已变化，取消写入转写');
    }
  });
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

/**
 * 转写任务执行体：claim → 调 ASR → 校验 → 事务写入 → 推进状态。
 *
 * 可重试错误按 2s/8s/20s 自动重试，retryCount 落库；超过上限或不可重试时进入 failed，
 * 之后只能通过 `POST /recordings/:id/retry` 手动重试（会重置 retryCount）。
 */
export function createTranscriptionService(
  options: TranscriptionServiceOptions,
): TranscriptionService {
  const retryDelays = normalizeRetryDelays(options.retryDelaysMs);

  return {
    async transcribeRecording(recordingId: string): Promise<TranscriptionOutcome> {
      const startedAt = Date.now();
      let db: PrismaClient | null = null;
      let repository: RecordingRepository | null = null;
      let ownsTask = false;
      let retryCount = 0;

      try {
        db = await options.getDb();
        repository = createRecordingRepository(db);
        const recording = await repository.findById(recordingId);

        if (!recording) {
          logger.warn('transcription_skipped', {
            recordingId,
            reason: 'recording_not_found',
          });
          return 'skipped';
        }

        const status = recording.status as RecordingStatus;

        if (status === 'uploaded' || status === 'failed') {
          if (status === 'failed' && recording.failedStage !== 'transcribing') {
            logger.info('transcription_skipped', {
              recordingId,
              reason: 'unsupported_failed_stage',
              failedStage: recording.failedStage,
            });
            return 'skipped';
          }
          if (!canTransition(status, 'transcribing')) {
            logger.info('transcription_skipped', {
              recordingId,
              reason: 'status_not_claimable',
              status,
            });
            return 'skipped';
          }

          const claimedNow = await repository.transitionStatus(recordingId, [status], {
            status: 'transcribing',
            failedStage: null,
            errorCode: null,
            errorMessage: null,
            ...(status === 'failed' ? { retryCount: 0 } : {}),
          });
          if (!claimedNow) {
            logger.info('transcription_skipped', {
              recordingId,
              reason: 'claim_lost',
            });
            return 'skipped';
          }

          ownsTask = true;
          retryCount = 0;
        } else if (status === 'transcribing') {
          // 手动重试接口已经完成 failed → transcribing 的条件迁移，这里直接执行。
          ownsTask = true;
          retryCount = recording.retryCount;
        } else {
          logger.info('transcription_skipped', {
            recordingId,
            reason: 'status_not_transcribing',
            status,
          });
          return 'skipped';
        }

        logger.info('transcription_started', {
          recordingId,
          provider: options.provider.name,
          retryCount,
        });

        const file = await statAudioFile(options.uploadDir, recording.filePath);

        for (;;) {
          try {
            const result = await options.provider.transcribe({
              filePath: file.absolutePath,
              language: recording.language,
              mimeType: recording.mimeType,
              filename: recording.originalFilename,
            });
            validateSegments(result.segments);
            await persistTranscription(db, options.provider, recordingId, result);

            logger.info('transcription_succeeded', {
              recordingId,
              durationMs: Date.now() - startedAt,
              segmentCount: result.segments.length,
              retryCount,
            });
            return 'transcribed';
          } catch (error) {
            if (!isRetryable(error) || retryCount >= MAX_AUTO_RETRY_COUNT) {
              await markFailed({ repository, recordingId, retryCount, error, startedAt });
              return 'failed';
            }

            retryCount += 1;
            const delayMs = retryDelays[retryCount - 1] ?? 0;
            const scheduled = await repository.transitionStatus(recordingId, ['transcribing'], {
              status: 'transcribing',
              retryCount,
            });
            if (!scheduled) {
              logger.warn('transcription_retry_abandoned', {
                recordingId,
                retryCount,
                reason: 'status_changed',
              });
              return 'skipped';
            }

            logger.warn('transcription_retry_scheduled', {
              recordingId,
              retryCount,
              delayMs,
              error: toLogError(error),
            });
            await sleep(delayMs);

            const current = await repository.findById(recordingId);
            if (!current || current.status !== 'transcribing') {
              logger.warn('transcription_retry_abandoned', {
                recordingId,
                retryCount,
                reason: 'recording_missing_or_status_changed',
              });
              return 'skipped';
            }
          }
        }
      } catch (error) {
        if (ownsTask && db && repository) {
          await markFailed({ repository, recordingId, retryCount, error, startedAt });
          return 'failed';
        }

        logger.error('transcription_failed_before_claim', {
          recordingId,
          durationMs: Date.now() - startedAt,
          error: toLogError(error),
        });
        return 'skipped';
      }
    },
  };
}