import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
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
import {
  AudioProcessorError,
  type AudioChunk,
  type AudioProcessor,
  type AudioProcessResult,
} from '../providers/audio/index.js';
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
  /** 音频预处理器；null 表示不做预处理，直接用原始文件送 ASR。 */
  audioProcessor?: AudioProcessor | null;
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
  if (error instanceof AsrProviderError) {
    return error.retryable;
  }
  if (error instanceof AudioProcessorError) {
    return error.retryable;
  }
  return false;
}

function describeFailure(error: unknown): FailureInfo {
  if (error instanceof AudioProcessorError) {
    switch (error.kind) {
      case 'timeout':
        return { code: 'PROCESSING_FAILED', message: '音频预处理超时，请稍后重试' };
      case 'missing_binary':
        return { code: 'PROCESSING_FAILED', message: '服务端未就绪：找不到 FFmpeg，请联系管理员' };
      case 'unsupported':
        return { code: 'UNSUPPORTED_MEDIA_TYPE', message: '音频编码不受支持，无法预处理' };
      case 'unreadable':
        return { code: 'PROCESSING_FAILED', message: '音频文件不可读，无法预处理' };
      default:
        return { code: 'PROCESSING_FAILED', message: '音频预处理失败，请稍后重试' };
    }
  }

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
 *
 * 全时段占位分段（单段 startMs=0 && endMs=0）来自不支持时间戳的 ASR 供应商，
 * 此时跳过时间单调性与区间合法性校验。
 */
export function validateSegments(segments: readonly AsrSegmentResult[]): void {
  if (segments.length === 0) {
    throw new AppError('PROCESSING_FAILED', '转写结果缺少分段');
  }

  const isWholeUtterance =
    segments.length === 1 && segments[0]!.startMs === 0 && segments[0]!.endMs === 0;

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
    if (!isWholeUtterance && segment.endMs <= segment.startMs) {
      throw new AppError('PROCESSING_FAILED', `第 ${position} 段结束时间必须大于开始时间`);
    }
    if (!isWholeUtterance && segment.startMs < previousStartMs) {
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
    stage: 'transcribing',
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
 * 把多段 ASR 结果合并成一份转写。
 *
 * 分段偏移必须加上切片起点，否则播放器定位会全部落在 0 附近；
 * 合并后再次交给 `validateSegments`，因为单段合法不代表跨段拼接后仍单调。
 */
export function mergeChunkTranscriptions(
  items: readonly { chunk: AudioChunk; transcription: AsrTranscription }[],
): AsrTranscription {
  if (items.length === 1) {
    const only = items[0]!;
    return only.chunk.startMs === 0
      ? only.transcription
      : {
          text: only.transcription.text,
          language: only.transcription.language,
          segments: only.transcription.segments.map((segment) => ({
            ...segment,
            startMs: segment.startMs + only.chunk.startMs,
            endMs: segment.endMs + only.chunk.startMs,
          })),
        };
  }

  const segments: AsrSegmentResult[] = [];
  let language = '';
  for (const item of items) {
    language = language || item.transcription.language;
    for (const segment of item.transcription.segments) {
      segments.push({
        ...segment,
        startMs: segment.startMs + item.chunk.startMs,
        endMs: segment.endMs + item.chunk.startMs,
      });
    }
  }

  return {
    // 切片边界可能落在句子中间，用换行拼接并保留原顺序，不猜测句子合并规则。
    text: items
      .map((item) => item.transcription.text)
      .filter((text) => text.trim())
      .join('\n'),
    language: language || 'zh-CN',
    segments,
  };
}

/**
 * 按切片顺序调用 ASR 并合并结果。
 * 任一切片失败直接抛出，由外层决定重试：整段重来保证不会留下半份转写。
 */
async function transcribeChunks(
  provider: AsrProvider,
  chunks: readonly AudioChunk[],
  recording: { language: string; originalFilename: string },
): Promise<{ transcription: AsrTranscription; durationsMs: number[] }> {
  const results: { chunk: AudioChunk; transcription: AsrTranscription }[] = [];
  const durationsMs: number[] = [];

  for (const chunk of chunks) {
    const startedAt = Date.now();
    const transcription = await provider.transcribe({
      filePath: chunk.filePath,
      language: recording.language,
      mimeType: chunk.mimeType,
      filename: `${path.parse(recording.originalFilename).name}${path.extname(chunk.filePath)}`,
    });
    validateSegments(transcription.segments);
    durationsMs.push(Date.now() - startedAt);
    results.push({ chunk, transcription });
  }

  return { transcription: mergeChunkTranscriptions(results), durationsMs };
}

/**
 * 转写任务执行体：claim → 预处理 → 调 ASR → 校验 → 事务写入 → 推进状态。
 *
 * 可重试错误按 2s/8s/20s 自动重试，retryCount 落库；超过上限或不可重试时进入 failed，
 * 之后只能通过 `POST /recordings/:id/retry` 手动重试（会重置 retryCount）。
 */
export function createTranscriptionService(
  options: TranscriptionServiceOptions,
): TranscriptionService {
  const retryDelays = normalizeRetryDelays(options.retryDelaysMs);
  const audioProcessor = options.audioProcessor ?? null;

  /**
   * 预处理：未配置处理器时直接把原文件名包成单片段，行为与接入前完全一致。
   * `created` 告诉调用方是否需要清理该目录（预处理失败时目录可能已建好）。
   */
  const preprocess = async (
    sourcePath: string,
    workDir: string,
  ): Promise<{
    chunks: AudioChunk[];
    sourceDurationMs: number | null;
    totalBytes: number;
    created: boolean;
  }> => {
    if (!audioProcessor) {
      return {
        chunks: [{ startMs: 0, durationMs: 0, filePath: sourcePath, mimeType: '', sizeBytes: 0 }],
        sourceDurationMs: null,
        totalBytes: 0,
        created: false,
      };
    }

    await mkdir(workDir, { recursive: true });
    const result: AudioProcessResult = await audioProcessor.process({
      sourcePath,
      outputDir: workDir,
    });
    if (result.chunks.length === 0) {
      throw new AudioProcessorError('音频预处理没有产出任何片段', {
        kind: 'invalid_output',
        retryable: true,
      });
    }
    return { ...result, created: true };
  };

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
          audioProcessor: options.audioProcessor?.name ?? 'none',
          retryCount,
        });

        const file = await statAudioFile(options.uploadDir, recording.filePath);
        // 预处理产物放 tmp 子目录，任务结束（无论成功失败）统一清理，避免占满磁盘。
        const workDir = path.join(options.uploadDir, 'tmp', `preprocess-${recordingId}`);
        let workDirCreated = false;

        try {
          for (;;) {
            try {
              const processed = await preprocess(file.absolutePath, workDir);
              workDirCreated = processed.created;
              const { transcription, durationsMs } = await transcribeChunks(
                options.provider,
                processed.chunks,
                recording,
              );
              await persistTranscription(db, options.provider, recordingId, transcription);

              logger.info('transcription_succeeded', {
                recordingId,
                durationMs: Date.now() - startedAt,
                segmentCount: transcription.segments.length,
                chunkCount: processed.chunks.length,
                sourceDurationMs: processed.sourceDurationMs,
                processedBytes: processed.totalBytes,
                asrDurationsMs: durationsMs,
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
                ...(error instanceof AudioProcessorError && error.stderr
                  ? { ffmpegStderr: error.stderr }
                  : {}),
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
        } finally {
          if (workDirCreated) {
            await rm(workDir, { recursive: true, force: true }).catch((cleanupError: unknown) => {
              logger.warn('preprocess_cleanup_failed', {
                recordingId,
                error: toLogError(cleanupError),
              });
            });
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
