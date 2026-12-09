import type { KnowledgePointDto } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchKnowledgePoints(recordingId: string): Promise<KnowledgePointDto[]> {
  return apiRequest<KnowledgePointDto[]>(
    `/recordings/${encodeURIComponent(recordingId)}/knowledge-points`,
  );
}