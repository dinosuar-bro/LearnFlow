import type { KnowledgePointDto, UpdateKnowledgePointRequest } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchKnowledgePoints(recordingId: string): Promise<KnowledgePointDto[]> {
  return apiRequest<KnowledgePointDto[]>(
    `/recordings/${encodeURIComponent(recordingId)}/knowledge-points`,
  );
}

export function updateKnowledgePoint(
  id: string,
  payload: UpdateKnowledgePointRequest,
): Promise<KnowledgePointDto> {
  return apiRequest<KnowledgePointDto>(`/knowledge-points/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}