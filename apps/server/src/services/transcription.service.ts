import { TEXT_LIMITS, type ErrorCode, type RecordingStatus } from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';
import { AsrProviderError, type AsrProvider } from '../providers/asr/index.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import { createTranscriptRepository } from '../repositories/transcript.repository.js';
import { canTransition } from './recording-state.js';
import { statAudioFile } from './storage.service.js';

export type TranscriptionOutcome = 'transcribed' | 'failed' | 'skipped';

export interface TranscriptionServiceOptions {
  getDb: () => Promise<DbClient>;
  uploadDir: string;
  provider: AsrProvider;
}

export interface TranscriptionService {
  transcribeRecording(recordingId: string): Promise<TranscriptionOutcome>;
}

interface FailureInfo {
  code: ErrorCode;
  message: string;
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
 * 转写任务执行体：claim → 调 ASR → 写入转写 → 推进状态。
 *
 * P3-2 先保证一次成功路径与失败落库；自动重试、手动重试与分段强校验在 P3-3/P3-4 补齐。
 */
export function createTranscriptionService(
  options: TranscriptionServiceOptions,
): TranscriptionService {
  return {
    async transcribeRecording(recordingId: string): Promise<TranscriptionOutcome> {
      const startedAt = Date.now();
      let db: DbClient | null = null;
      let claimed = false;

      try {
        db = await options.getDb();
        const repository = createRecordingRepository(db);
        const recording = await repository.findById(recordingId);

        if (!recording) {
          logger.warn('transcription_skipped', {
            recordingId,
            reason: 'recording_not_found',
          });
          return 'skipped';
        }

        if (!canTransition(recording.status as RecordingStatus, 'transcribing')) {
          logger.info('transcription_skipped', {
            recordingId,
            reason: 'status_not_uploaded',
            status: recording.status,
          });
          return 'skipped';
        }

        const claimedNow = await repository.transitionStatus(recordingId, ['uploaded'], {
          status: 'transcribing',
          failedStage: null,
          errorCode: null,
          errorMessage: null,
        });
        if (!claimedNow) {
          // 另一个任务已抢到，或录音刚被删除/推进；不重复调用 ASR。
          logger.info('transcription_skipped', {
            recordingId,
            reason: 'claim_lost',
          });
          return 'skipped';
        }
        claimed = true;

        logger.info('transcription_started', {
          recordingId,
          provider: options.provider.name,
        });

        const file = await statAudioFile(options.uploadDir, recording.filePath);
        const result = await options.provider.transcribe({
          filePath: file.absolutePath,
          language: recording.language,
          mimeType: recording.mimeType,
          filename: recording.originalFilename,
        });

        if (result.segments.length === 0) {
          throw new AsrProviderError('ASR 未返回转写分段', {
            kind: 'invalid_response',
            retryable: false,
          });
        }

        await createTranscriptRepository(db).createWithSegments({
          recordingId,
          fullText: result.text,
          language: result.language,
          asrProvider: options.provider.name,
          asrModel: options.provider.model,
          segments: result.segments.map((segment, index) => ({
            seqNo: index,
            startMs: segment.startMs,
            endMs: segment.endMs,
            text: segment.text,
            confidence: segment.confidence,
          })),
        });

        const advanced = await repository.transitionStatus(recordingId, ['transcribing'], {
          status: 'transcribed',
        });
        if (!advanced) {
          logger.warn('transcription_status_not_advanced', {
            recordingId,
            targetStatus: 'transcribed',
          });
        }

        logger.info('transcription_succeeded', {
          recordingId,
          durationMs: Date.now() - startedAt,
          segmentCount: result.segments.length,
        });
        return 'transcribed';
      } catch (error) {
        const failure = describeFailure(error);
        const message = truncateMessage(failure.message);

        if (claimed && db) {
          const marked = await createRecordingRepository(db)
            .transitionStatus(recordingId, ['transcribing'], {
              status: 'failed',
              failedStage: 'transcribing',
              errorCode: failure.code,
              errorMessage: message,
            })
            .catch((markError: unknown) => {
              logger.error('transcription_failure_not_recorded', {
                recordingId,
                error: toLogError(markError),
              });
              return false;
            });

          logger.error('transcription_failed', {
            recordingId,
            durationMs: Date.now() - startedAt,
            errorCode: failure.code,
            marked,
            error: toLogError(error),
          });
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