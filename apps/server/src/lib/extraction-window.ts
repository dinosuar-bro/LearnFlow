import { EXTRACTION_LIMITS } from '@learnflow/shared';
import type {
  ExtractedFlashcard,
  ExtractedKnowledgePoint,
  ExtractedTodo,
  ExtractionResult,
} from './schema/extraction.js';

/**
 * 长转写切窗与多窗口结果合并。
 *
 * 切窗按字符数 + 分段数双上限，相邻窗口保留少量重叠分段，避免一个知识点被切断；
 * 重叠会带来重复输出，合并时按归一化标题/卡片正面去重，保留首次出现的条目与顺序。
 */

export interface ExtractionSegment {
  id: string;
  seqNo: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface ExtractionWindow {
  /** 1 起始，便于写进提示词与日志。 */
  index: number;
  total: number;
  segments: ExtractionSegment[];
  charCount: number;
}

export interface ExtractionWindowOptions {
  maxCharacters?: number;
  maxSegments?: number;
  overlapSegments?: number;
}

function readPositive(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) || value < 1 ? fallback : Math.floor(value);
}

function readOverlap(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) || value < 0 ? fallback : Math.floor(value);
}

/**
 * 按顺序切分转写分段。单个分段超过字符上限时独占一个窗口，保证每次循环都前进。
 */
export function buildExtractionWindows(
  segments: readonly ExtractionSegment[],
  options: ExtractionWindowOptions = {},
): ExtractionWindow[] {
  if (segments.length === 0) {
    return [];
  }

  const maxCharacters = readPositive(
    options.maxCharacters,
    EXTRACTION_LIMITS.windowMaxCharacters,
  );
  const maxSegments = readPositive(options.maxSegments, EXTRACTION_LIMITS.windowMaxSegments);
  const overlapSegments = readOverlap(
    options.overlapSegments,
    EXTRACTION_LIMITS.windowOverlapSegments,
  );

  const chunks: ExtractionSegment[][] = [];
  let start = 0;

  while (start < segments.length) {
    let end = start;
    let charCount = 0;

    while (end < segments.length && end - start < maxSegments) {
      const next = segments[end];
      if (!next) {
        break;
      }
      if (end > start && charCount + next.text.length > maxCharacters) {
        break;
      }
      charCount += next.text.length;
      end += 1;
    }

    chunks.push(segments.slice(start, end));

    if (end >= segments.length) {
      break;
    }
    // 至少前进一个分段，避免重叠段数大于窗口长度时死循环。
    start = Math.max(start + 1, end - overlapSegments);
  }

  return chunks.map((chunk, index) => ({
    index: index + 1,
    total: chunks.length,
    segments: chunk,
    charCount: chunk.reduce((sum, segment) => sum + segment.text.length, 0),
  }));
}

/** 归一化去重键：全半角、大小写、空白与标点差异不影响重复判断。 */
export function normalizeDedupeKey(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function addUnique<T>(target: T[], seen: Set<string>, key: string, item: T): void {
  if (key) {
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
  }
  target.push(item);
}

/** 合并各窗口结果：知识点按标题、待办按标题、卡片按正面去重，保留首次出现顺序。 */
export function mergeExtractionResults(results: readonly ExtractionResult[]): ExtractionResult {
  const knowledgePoints: ExtractedKnowledgePoint[] = [];
  const todos: ExtractedTodo[] = [];
  const flashcards: ExtractedFlashcard[] = [];
  const seenKnowledgePoints = new Set<string>();
  const seenTodos = new Set<string>();
  const seenFlashcards = new Set<string>();

  for (const result of results) {
    for (const item of result.knowledgePoints) {
      addUnique(knowledgePoints, seenKnowledgePoints, normalizeDedupeKey(item.title), item);
    }
    for (const item of result.todos) {
      addUnique(todos, seenTodos, normalizeDedupeKey(item.title), item);
    }
    for (const item of result.flashcards) {
      addUnique(flashcards, seenFlashcards, normalizeDedupeKey(item.front), item);
    }
  }

  return { knowledgePoints, todos, flashcards };
}