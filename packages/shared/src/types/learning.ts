import type { ReviewRating, ReviewState, TodoStatus } from '../constants.js';
import type { IsoDateTime } from './api.js';

export interface KnowledgePointDto {
  id: string;
  recordingId: string;
  sourceSegmentId: string | null;
  title: string;
  content: string;
  sortOrder: number;
  /** 用户最后一次手动编辑的时间；重新整理覆盖前据此提示确认。 */
  manuallyEditedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface TodoDto {
  id: string;
  recordingId: string;
  sourceKnowledgePointId: string | null;
  title: string;
  detail: string | null;
  dueAt: IsoDateTime | null;
  status: TodoStatus;
  completedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface FlashcardDto {
  id: string;
  recordingId: string;
  sourceKnowledgePointId: string | null;
  front: string;
  back: string;
  reviewState: ReviewState;
  reviewCount: number;
  lastReviewedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface UpdateKnowledgePointRequest {
  title?: string;
  content?: string;
  /** 乐观锁：客户端读到的 updatedAt；服务端发现已变化时返回 409。 */
  expectedUpdatedAt?: IsoDateTime;
}

/** PATCH /knowledge-points/:id/reorder 的请求体。 */
export interface ReorderKnowledgePointRequest {
  direction: 'up' | 'down';
}

export interface UpdateTodoRequest {
  status?: TodoStatus;
}

export interface ReviewFlashcardRequest {
  rating: ReviewRating;
}
