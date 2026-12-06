import { v7 as uuidv7 } from 'uuid';
import type { Transcript, TranscriptSegment } from '../generated/prisma/client.js';
import type { DbClient } from '../db/client.js';

export interface CreateTranscriptSegmentData {
  id?: string;
  seqNo: number;
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number | null;
}

export interface CreateTranscriptData {
  id?: string;
  recordingId: string;
  fullText: string;
  language: string;
  asrProvider: string;
  asrModel?: string | null;
  segments: CreateTranscriptSegmentData[];
}

export type TranscriptWithSegments = Transcript & { segments: TranscriptSegment[] };

export function createTranscriptRepository(db: DbClient) {
  return {
    /** 全文与分段一次性嵌套写入，SQLite 下由单条语句保证原子性。 */
    createWithSegments(data: CreateTranscriptData): Promise<TranscriptWithSegments> {
      return db.transcript.create({
        data: {
          id: data.id ?? uuidv7(),
          recordingId: data.recordingId,
          fullText: data.fullText,
          language: data.language,
          asrProvider: data.asrProvider,
          asrModel: data.asrModel ?? null,
          segments: {
            create: data.segments.map((segment, index) => ({
              id: segment.id ?? uuidv7(),
              seqNo: segment.seqNo ?? index,
              startMs: segment.startMs,
              endMs: segment.endMs,
              text: segment.text,
              confidence: segment.confidence ?? null,
            })),
          },
        },
        include: { segments: { orderBy: { seqNo: 'asc' } } },
      });
    },

    findByRecordingId(recordingId: string): Promise<TranscriptWithSegments | null> {
      return db.transcript.findUnique({
        where: { recordingId },
        include: { segments: { orderBy: { seqNo: 'asc' } } },
      });
    },

    async deleteByRecordingId(recordingId: string): Promise<number> {
      const result = await db.transcript.deleteMany({ where: { recordingId } });
      return result.count;
    },
  };
}

export type TranscriptRepository = ReturnType<typeof createTranscriptRepository>;
