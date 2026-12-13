import {
  REVIEW_RATINGS,
  REVIEW_STATES,
  TEXT_LIMITS,
  TODO_STATUSES,
  type FlashcardDto,
  type KnowledgePointDto,
  type ReviewRating,
  type ReviewState,
  type TodoDto,
  type TodoStatus,
} from '@learnflow/shared';
import type { DbClient } from '../db/client.js';
import type {
  Flashcard as FlashcardEntity,
  KnowledgePoint as KnowledgePointEntity,
  Todo as TodoEntity,
} from '../generated/prisma/client.js';
import { AppError } from '../lib/app-error.js';
import { createFlashcardRepository } from '../repositories/flashcard.repository.js';
import {
  createKnowledgePointRepository,
  type UpdateKnowledgePointData,
} from '../repositories/knowledge-point.repository.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import { createTodoRepository } from '../repositories/todo.repository.js';

/**
 * 学习内容读取与最小交互。
 *
 * 列表按录音校验存在性后返回空数组（处理中/无内容不是错误）；更新与自评只允许
 * 白名单枚举值，非法值统一 400，资源不存在统一 404。
 */

export function toKnowledgePointDto(item: KnowledgePointEntity): KnowledgePointDto {
  return {
    id: item.id,
    recordingId: item.recordingId,
    sourceSegmentId: item.sourceSegmentId,
    title: item.title,
    content: item.content,
    sortOrder: item.sortOrder,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export function toTodoDto(item: TodoEntity): TodoDto {
  return {
    id: item.id,
    recordingId: item.recordingId,
    sourceKnowledgePointId: item.sourceKnowledgePointId,
    title: item.title,
    detail: item.detail,
    dueAt: item.dueAt?.toISOString() ?? null,
    status: item.status as TodoStatus,
    completedAt: item.completedAt?.toISOString() ?? null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export function toFlashcardDto(item: FlashcardEntity): FlashcardDto {
  return {
    id: item.id,
    recordingId: item.recordingId,
    sourceKnowledgePointId: item.sourceKnowledgePointId,
    front: item.front,
    back: item.back,
    reviewState: item.reviewState as ReviewState,
    reviewCount: item.reviewCount,
    lastReviewedAt: item.lastReviewedAt?.toISOString() ?? null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

function firstValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
}

async function assertRecordingExists(db: DbClient, recordingId: string): Promise<void> {
  const recording = await createRecordingRepository(db).findById(recordingId);
  if (!recording) {
    throw new AppError('NOT_FOUND', '录音不存在或已被删除');
  }
}

export async function listKnowledgePoints(
  db: DbClient,
  recordingId: string,
): Promise<KnowledgePointDto[]> {
  await assertRecordingExists(db, recordingId);
  const items = await createKnowledgePointRepository(db).findByRecordingId(recordingId);
  return items.map(toKnowledgePointDto);
}

/**
 * PATCH /knowledge-points/:id 的请求体校验。
 *
 * 只接受 title / content 两个可选字段：至少提供一项，空值与纯空白拒绝，超长按共享上限拒绝；
 * 未出现的字段保持原值，显式 null 视为非法而不是删除，避免误清空。
 */
export function parseUpdateKnowledgePointRequest(body: unknown): UpdateKnowledgePointData {
  const record = asObject(body);
  const keys = Object.keys(record);
  const allowed: readonly string[] = ['title', 'content'];

  if (keys.length === 0) {
    throw new AppError('VALIDATION_ERROR', '请至少提交标题或内容', {
      details: [{ field: 'title', message: '请求体不能为空' }],
    });
  }

  const unknownKey = keys.find((key) => !allowed.includes(key));
  if (unknownKey) {
    throw new AppError('VALIDATION_ERROR', `不支持的字段：${unknownKey}`, {
      details: [{ field: unknownKey, message: '只允许修改 title 与 content' }],
    });
  }

  const data: UpdateKnowledgePointData = {};

  for (const field of allowed) {
    if (!(field in record)) {
      continue;
    }
    const raw = record[field];
    const limit =
      field === 'title' ? TEXT_LIMITS.knowledgePointTitle : TEXT_LIMITS.knowledgePointContent;

    if (typeof raw !== 'string') {
      throw new AppError('VALIDATION_ERROR', `${field === 'title' ? '标题' : '内容'}必须是字符串`, {
        details: [{ field, message: '类型不合法' }],
      });
    }
    if (raw.trim().length === 0) {
      throw new AppError('VALIDATION_ERROR', `${field === 'title' ? '标题' : '内容'}不能为空`, {
        details: [{ field, message: '不能为空或只有空白字符' }],
      });
    }
    if (raw.length > limit) {
      throw new AppError(
        'VALIDATION_ERROR',
        `${field === 'title' ? '标题' : '内容'}不能超过 ${limit} 个字符`,
        { details: [{ field, message: `当前 ${raw.length} 个字符` }] },
      );
    }

    if (field === 'title') {
      data.title = raw.trim();
    } else {
      data.content = raw;
    }
  }

  return data;
}

export async function updateKnowledgePoint(
  db: DbClient,
  id: string,
  data: UpdateKnowledgePointData,
): Promise<KnowledgePointDto> {
  const repository = createKnowledgePointRepository(db);
  const existing = await repository.findById(id);
  if (!existing) {
    throw new AppError('NOT_FOUND', '知识点不存在或已被删除');
  }
  return toKnowledgePointDto(await repository.update(id, data));
}

export function parseTodoStatusQuery(query: Record<string, unknown>): TodoStatus | undefined {
  const raw = firstValue(query.status)?.trim();
  if (raw === undefined) {
    return undefined;
  }
  if (!(TODO_STATUSES as readonly string[]).includes(raw)) {
    throw new AppError('VALIDATION_ERROR', '不支持的待办状态筛选值', {
      details: [{ field: 'status', message: `允许值：${TODO_STATUSES.join(', ')}` }],
    });
  }
  return raw as TodoStatus;
}

export async function listTodos(
  db: DbClient,
  recordingId: string,
  status?: TodoStatus,
): Promise<TodoDto[]> {
  await assertRecordingExists(db, recordingId);
  const items = await createTodoRepository(db).findByRecordingId(recordingId, status);
  return items.map(toTodoDto);
}

export function parseReviewStateQuery(query: Record<string, unknown>): ReviewState | undefined {
  const raw = firstValue(query.reviewState)?.trim();
  if (raw === undefined) {
    return undefined;
  }
  if (!(REVIEW_STATES as readonly string[]).includes(raw)) {
    throw new AppError('VALIDATION_ERROR', '不支持的卡片状态筛选值', {
      details: [{ field: 'reviewState', message: `允许值：${REVIEW_STATES.join(', ')}` }],
    });
  }
  return raw as ReviewState;
}

export async function listFlashcards(
  db: DbClient,
  recordingId: string,
  reviewState?: ReviewState,
): Promise<FlashcardDto[]> {
  await assertRecordingExists(db, recordingId);
  const items = await createFlashcardRepository(db).findByRecordingId(recordingId, reviewState);
  return items.map(toFlashcardDto);
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', '请求体必须是 JSON 对象');
  }
  return value as Record<string, unknown>;
}

/** PATCH /todos/:id 的请求体校验；只接受 pending / completed。 */
export function parseUpdateTodoRequest(body: unknown): TodoStatus {
  const record = asObject(body);
  const status = record.status;
  if (typeof status !== 'string' || !(TODO_STATUSES as readonly string[]).includes(status)) {
    throw new AppError('VALIDATION_ERROR', '待办状态不合法', {
      details: [{ field: 'status', message: `允许值：${TODO_STATUSES.join(', ')}` }],
    });
  }
  return status as TodoStatus;
}

export async function updateTodoStatus(
  db: DbClient,
  id: string,
  status: TodoStatus,
): Promise<TodoDto> {
  const repository = createTodoRepository(db);
  const existing = await repository.findById(id);
  if (!existing) {
    throw new AppError('NOT_FOUND', '待办不存在或已被删除');
  }
  if (existing.status === status) {
    return toTodoDto(existing);
  }
  return toTodoDto(await repository.setStatus(id, status));
}

/** POST /flashcards/:id/reviews 的请求体校验；`new` 由系统初始化，不允许用户提交。 */
export function parseReviewFlashcardRequest(body: unknown): ReviewRating {
  const record = asObject(body);
  const rating = record.rating;
  if (typeof rating !== 'string' || !(REVIEW_RATINGS as readonly string[]).includes(rating)) {
    throw new AppError('VALIDATION_ERROR', '卡片自评结果不合法', {
      details: [{ field: 'rating', message: `允许值：${REVIEW_RATINGS.join(', ')}` }],
    });
  }
  return rating as ReviewRating;
}

export async function reviewFlashcard(
  db: DbClient,
  id: string,
  rating: ReviewRating,
): Promise<FlashcardDto> {
  const repository = createFlashcardRepository(db);
  const existing = await repository.findById(id);
  if (!existing) {
    throw new AppError('NOT_FOUND', '复习卡片不存在或已被删除');
  }
  return toFlashcardDto(await repository.recordReview(id, rating));
}