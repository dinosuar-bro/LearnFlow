import type { IsoDateTime } from './api.js';

export interface TranscriptSegmentDto {
  id: string;
  transcriptId: string;
  seqNo: number;
  startMs: number;
  endMs: number;
  text: string;
  confidence: number | null;
}

export interface TranscriptDto {
  id: string;
  recordingId: string;
  fullText: string;
  language: string;
  asrProvider: string;
  asrModel: string | null;
  segments: TranscriptSegmentDto[];
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}
