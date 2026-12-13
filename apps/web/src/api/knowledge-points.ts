import type {
  KnowledgePointDto,
  ReorderKnowledgePointRequest,
  UpdateKnowledgePointRequest,
} from '@learnflow/shared';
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

/** 上移/下移一条知识点，返回整组重排后的列表。 */
export function moveKnowledgePoint(
  id: string,
  direction: ReorderKnowledgePointRequest['direction'],
): Promise<KnowledgePointDto[]> {
  return apiRequest<KnowledgePointDto[]>(
    `/knowledge-points/${encodeURIComponent(id)}/reorder`,
    { method: 'PATCH', body: JSON.stringify({ direction }) },
  );
}