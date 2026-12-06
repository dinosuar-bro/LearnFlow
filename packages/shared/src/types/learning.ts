import type { ReviewRating, ReviewState, TodoStatus } from '../constants.js';
import type { IsoDateTime } from './api.js';

export interface KnowledgePointDto {
  id: string;
  recordingId: string;
  sourceSegmentId: string | null;
  title: string;
  content: string;
  sortOrder: number;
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
}

export interface UpdateTodoRequest {
  status?: TodoStatus;
}

export interface ReviewFlashcardRequest {
  rating: ReviewRating;
}
