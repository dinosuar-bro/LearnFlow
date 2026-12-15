import type { FailedStage, RecordingStatus } from '../constants.js';
import type { IsoDateTime, PaginationQuery } from './api.js';

/** 返回给前端的录音 DTO；不包含服务端文件路径。 */
export interface RecordingDto {
  id: string;
  title: string;
  originalFilename: string;
  fileSizeBytes: number;
  mimeType: string;
  durationMs: number;
  language: string;
  status: RecordingStatus;
  failedStage: FailedStage | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** multipart 上传时的文本字段。 */
export interface CreateRecordingRequest {
  title: string;
  language?: string;
}

export interface RecordingListQuery extends PaginationQuery {
  status?: RecordingStatus;
}

/** POST /recordings/:id/retry 的可选请求体；不传时服务端按 failed_stage 自动选择。 */
export interface RetryRecordingRequest {
  stage?: FailedStage;
  /** 知识点被手动编辑过时，重新整理需要显式确认覆盖。 */
  force?: boolean;
}
