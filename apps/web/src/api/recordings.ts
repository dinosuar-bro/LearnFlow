import type {
  FailedStage,
  PaginationMeta,
  RecordingDto,
  RecordingStatus,
} from '@learnflow/shared';
import {
  API_BASE_URL,
  apiRequest,
  apiRequestWithMeta,
  uploadFormData,
  type UploadOptions,
} from '../lib/http';

export interface RecordingListParams {
  status?: RecordingStatus;
  cursor?: string;
  limit?: number;
}

export interface RecordingListResult {
  items: RecordingDto[];
  meta: PaginationMeta;
}

export function fetchRecordings(params: RecordingListParams = {}): Promise<RecordingListResult> {
  const search = new URLSearchParams();
  if (params.status) {
    search.set('status', params.status);
  }
  if (params.cursor) {
    search.set('cursor', params.cursor);
  }
  if (params.limit) {
    search.set('limit', String(params.limit));
  }

  const query = search.toString();
  return apiRequestWithMeta<RecordingDto[]>(`/recordings${query ? `?${query}` : ''}`).then(
    (result) => ({
      items: result.data,
      meta: result.meta ?? { nextCursor: null, hasMore: false },
    }),
  );
}

export function fetchRecording(id: string): Promise<RecordingDto> {
  return apiRequest<RecordingDto>(`/recordings/${encodeURIComponent(id)}`);
}

export function deleteRecording(id: string): Promise<void> {
  return apiRequest<void>(`/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/**
 * 重新投递转写/结构化任务；服务端把 failed 抢占为对应阶段后返回 202。
 * 传入 stage 时按指定阶段重试，不传由服务端按 failed_stage 决定；
 * 知识点被手动编辑过时结构化为重试会 409，需要 force=true 确认覆盖。
 */
export function retryTranscription(
  id: string,
  stage?: FailedStage,
  force = false,
): Promise<RecordingDto> {
  return apiRequest<RecordingDto>(`/recordings/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    ...(stage || force
      ? { body: JSON.stringify({ ...(stage ? { stage } : {}), ...(force ? { force } : {}) }) }
      : {}),
  });
}

export interface UploadRecordingInput extends UploadOptions {
  file: File;
  title: string;
  language: string;
}

export function uploadRecording(input: UploadRecordingInput): Promise<RecordingDto> {
  const formData = new FormData();
  formData.append('title', input.title);
  formData.append('language', input.language);
  formData.append('audio', input.file, input.file.name);

  return uploadFormData<RecordingDto>('/recordings', formData, {
    onProgress: input.onProgress,
    signal: input.signal,
  });
}

export function recordingAudioUrl(id: string): string {
  return `${API_BASE_URL}/recordings/${encodeURIComponent(id)}/audio`;
}