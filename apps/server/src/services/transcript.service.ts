import type { TranscriptDto, TranscriptSegmentDto } from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import { AppError } from '../lib/app-error.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import {
  createTranscriptRepository,
  type TranscriptWithSegments,
} from '../repositories/transcript.repository.js';

export function toTranscriptDto(transcript: TranscriptWithSegments): TranscriptDto {
  const segments: TranscriptSegmentDto[] = transcript.segments.map((segment) => ({
    id: segment.id,
    transcriptId: segment.transcriptId,
    seqNo: segment.seqNo,
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
    confidence: segment.confidence,
  }));

  return {
    id: transcript.id,
    recordingId: transcript.recordingId,
    fullText: transcript.fullText,
    language: transcript.language,
    asrProvider: transcript.asrProvider,
    asrModel: transcript.asrModel,
    segments,
    createdAt: transcript.createdAt.toISOString(),
    updatedAt: transcript.updatedAt.toISOString(),
  };
}

/** 读取录音转写；录音不存在与尚未生成转写都返回 404，由前端按录音状态区分提示。 */
export async function getTranscript(db: DbClient, recordingId: string): Promise<TranscriptDto> {
  const recording = await createRecordingRepository(db).findById(recordingId);
  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }

  const transcript = await createTranscriptRepository(db).findByRecordingId(recordingId);
  if (!transcript) {
    throw new AppError('NOT_FOUND', '转写尚未生成，请稍后再试');
  }

  return toTranscriptDto(transcript);
}