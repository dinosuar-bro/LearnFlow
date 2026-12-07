import type { TranscriptDto } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchTranscript(recordingId: string): Promise<TranscriptDto> {
  return apiRequest<TranscriptDto>(
    `/recordings/${encodeURIComponent(recordingId)}/transcript`,
  );
}