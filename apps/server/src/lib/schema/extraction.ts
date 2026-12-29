import { EXTRACTION_LIMITS, TEXT_LIMITS } from '@learnflow/shared';
import { AppError } from '../app-error.js';

/**
 * LLM 抽取响应的领域契约。
 *
 * provider 已把模型输出解析成 JSON，但 JSON 结构仍不可信：这里逐字段校验类型、
 * 必填、长度与数量上限，任何一项不合格整批失败，由 service 标记录音 failed。
 */

export interface ExtractedKnowledgePoint {
  title: string;
  content: string;
  sourceSegmentId: string | null;
}

export interface ExtractedTodo {
  title: string;
  detail: string | null;
  sourceKnowledgePointId: string | null;
}

export interface ExtractedFlashcard {
  front: string;
  back: string;
  sourceKnowledgePointId: string | null;
}

export interface ExtractionResult {
  knowledgePoints: ExtractedKnowledgePoint[];
  todos: ExtractedTodo[];
  flashcards: ExtractedFlashcard[];
}

function invalid(message: string): AppError {
  return new AppError('LLM_FAILED', message);
}

/**
 * 判断模型是否只回了一段可读文字（而不是 JSON）。
 * 用非空字符串作为判据：对象/数组/数字都视为「结构化输出，只是结构不对」，仍走严格校验报错。
 */
export function isPlainTextReply(payload: unknown): payload is string {
  return typeof payload === 'string' && payload.trim().length > 0;
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`${path} 必须是 JSON 对象`);
  }
  return value as Record<string, unknown>;
}

function readArray(
  record: Record<string, unknown>,
  key: string,
  maxItems: number,
): unknown[] {
  const value = record[key];
  if (value === undefined) {
    throw invalid(`LLM 响应缺少 ${key} 数组`);
  }
  if (!Array.isArray(value)) {
    throw invalid(`${key} 必须是数组`);
  }
  if (value.length > maxItems) {
    throw invalid(`${key} 超过 ${maxItems} 条上限`);
  }
  return value;
}

function readText(
  record: Record<string, unknown>,
  key: string,
  path: string,
  maxLength: number,
): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw invalid(`${path}.${key} 必须是字符串`);
  }
  const text = value.trim();
  if (!text) {
    throw invalid(`${path}.${key} 不能为空`);
  }
  if (text.length > maxLength) {
    throw invalid(`${path}.${key} 超过 ${maxLength} 个字符`);
  }
  return text;
}

function readOptionalId(
  record: Record<string, unknown>,
  key: string,
  path: string,
): string | null {
  const value = record[key];
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw invalid(`${path}.${key} 必须是字符串或 null`);
  }
  const id = value.trim();
  if (!id) {
    return null;
  }
  if (id.length > EXTRACTION_LIMITS.sourceIdLength) {
    throw invalid(`${path}.${key} 超过 ${EXTRACTION_LIMITS.sourceIdLength} 个字符`);
  }
  return id;
}

function readOptionalText(
  record: Record<string, unknown>,
  key: string,
  path: string,
  maxLength: number,
): string | null {
  const value = record[key];
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw invalid(`${path}.${key} 必须是字符串或 null`);
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  if (text.length > maxLength) {
    throw invalid(`${path}.${key} 超过 ${maxLength} 个字符`);
  }
  return text;
}

function parseKnowledgePoints(root: Record<string, unknown>): ExtractedKnowledgePoint[] {
  const items = readArray(root, 'knowledgePoints', EXTRACTION_LIMITS.knowledgePointsPerWindow);

  return items.map((item, index) => {
    const path = `knowledgePoints[${index}]`;
    const record = asRecord(item, path);
    return {
      title: readText(record, 'title', path, TEXT_LIMITS.knowledgePointTitle),
      content: readText(record, 'content', path, TEXT_LIMITS.knowledgePointContent),
      sourceSegmentId: readOptionalId(record, 'sourceSegmentId', path),
    };
  });
}

function parseTodos(root: Record<string, unknown>): ExtractedTodo[] {
  const items = readArray(root, 'todos', EXTRACTION_LIMITS.todosPerWindow);

  return items.map((item, index) => {
    const path = `todos[${index}]`;
    const record = asRecord(item, path);
    return {
      title: readText(record, 'title', path, TEXT_LIMITS.todoTitle),
      detail: readOptionalText(record, 'detail', path, TEXT_LIMITS.todoDetail),
      sourceKnowledgePointId: readOptionalId(record, 'sourceKnowledgePointId', path),
    };
  });
}

function parseFlashcards(root: Record<string, unknown>): ExtractedFlashcard[] {
  const items = readArray(root, 'flashcards', EXTRACTION_LIMITS.flashcardsPerWindow);

  return items.map((item, index) => {
    const path = `flashcards[${index}]`;
    const record = asRecord(item, path);
    return {
      front: readText(record, 'front', path, TEXT_LIMITS.flashcardFront),
      back: readText(record, 'back', path, TEXT_LIMITS.flashcardBack),
      sourceKnowledgePointId: readOptionalId(record, 'sourceKnowledgePointId', path),
    };
  });
}

/**
 * 校验并规范化模型输出：去首尾空白、空来源 ID 归一为 null。
 * 三个数组都必须出现，允许为空数组；未知字段忽略。
 */
export function parseExtractionResult(payload: unknown): ExtractionResult {
  const root = asRecord(payload, 'LLM 响应');
  return {
    knowledgePoints: parseKnowledgePoints(root),
    todos: parseTodos(root),
    flashcards: parseFlashcards(root),
  };
}
