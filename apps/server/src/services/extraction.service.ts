import {
  EXTRACTION_LIMITS,
  TEXT_LIMITS,
  type ErrorCode,
  type RecordingStatus,
} from '@learnflow/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../lib/app-error.js';
import {
  buildExtractionWindows,
  mergeExtractionResults,
  type ExtractionSegment,
} from '../lib/extraction-window.js';
import {
  isPlainTextReply,
  parseExtractionResult,
  type ExtractedFlashcard,
  type ExtractionResult,
} from '../lib/schema/extraction.js';
import { logger, toLogError } from '../lib/logger.js';
import { LlmProviderError, type LlmProvider } from '../providers/llm/index.js';
import { createFlashcardRepository } from '../repositories/flashcard.repository.js';
import { createKnowledgePointRepository } from '../repositories/knowledge-point.repository.js';
import { createRecordingRepository } from '../repositories/recording.repository.js';
import { createTodoRepository } from '../repositories/todo.repository.js';
import { createTranscriptRepository } from '../repositories/transcript.repository.js';
import { buildExtractionPrompt } from './prompts/extract-v1.js';

export type ExtractionOutcome = 'ready' | 'failed' | 'skipped';

export interface ExtractionServiceOptions {
  getDb: () => Promise<PrismaClient>;
  provider: LlmProvider;
}

export interface ExtractionService {
  structureRecording(recordingId: string): Promise<ExtractionOutcome>;
}

type RecordingRepository = ReturnType<typeof createRecordingRepository>;

/** 纯文本降级时每张卡片的背面字数上限：卡片背面本就短，原文按段切断即可。 */
const PLAIN_TEXT_SEGMENTS_PER_CARD = 2;

interface FailureInfo {
  code: ErrorCode;
  message: string;
}

function describeFailure(error: unknown): FailureInfo {
  if (error instanceof LlmProviderError) {
    switch (error.kind) {
      case 'timeout':
        return { code: 'LLM_FAILED', message: '内容整理超时，请稍后重试' };
      case 'rate_limited':
        return { code: 'LLM_FAILED', message: '内容整理服务繁忙，请稍后重试' };
      case 'invalid_response':
        return { code: 'LLM_FAILED', message: '内容整理返回内容不合法，请重试' };
      default:
        return { code: 'LLM_FAILED', message: '内容整理失败，请稍后重试' };
    }
  }

  // Schema 校验会带具体字段路径；保留给用户与日志，不包含模型正文。
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }

  return { code: 'PROCESSING_FAILED', message: '内容整理失败，请稍后重试' };
}

function truncateMessage(message: string): string {
  return message.length > TEXT_LIMITS.recordingErrorMessage
    ? `${message.slice(0, TEXT_LIMITS.recordingErrorMessage - 1)}…`
    : message;
}

/**
 * 模型没有按约定回 JSON、只回了一整段文字时的兜底。
 *
 * 这不算失败：用户至少能拿到整理后的正文，而不是一条「内容整理失败」。
 * 知识点按窗口分段压成一条「课堂要点」，卡片按分段对半切，待办留空（没法从自由文本可靠识别）。
 * 文本取自转写原文而不是模型回复，保证与录音对得上、也不会把模型闲聊写进学习资料。
 */
function plainTextFallbackResult(
  segments: ExtractionSegment[],
  recordingTitle: string,
): ExtractionResult {
  const body = segments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join('\n');
  if (!body) {
    return { knowledgePoints: [], todos: [], flashcards: [] };
  }

  const maxContent = TEXT_LIMITS.knowledgePointContent;
  const content = body.length > maxContent ? `${body.slice(0, maxContent - 1)}…` : body;

  const flashcards: ExtractedFlashcard[] = [];
  for (
    let index = 0;
    index < segments.length && flashcards.length < EXTRACTION_LIMITS.flashcardsPerWindow;
    index += PLAIN_TEXT_SEGMENTS_PER_CARD
  ) {
    const pair = segments.slice(index, index + PLAIN_TEXT_SEGMENTS_PER_CARD);
    const first = pair[0];
    if (!first) {
      continue;
    }
    const back = pair
      .map((segment) => segment.text.trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, TEXT_LIMITS.flashcardBack);
    if (!back) {
      continue;
    }
    flashcards.push({
      front: first.text.trim().slice(0, TEXT_LIMITS.flashcardFront),
      back,
      sourceKnowledgePointId: null,
    });
  }

  return {
    knowledgePoints: [
      {
        title: recordingTitle.slice(0, TEXT_LIMITS.knowledgePointTitle),
        content,
        sourceSegmentId: null,
      },
    ],
    todos: [],
    flashcards,
  };
}

/**
 * 来源 ID 归属校验：
 * - 知识点来源分段必须属于当前转写，否则置空并告警，不阻断整批；
 * - 待办/卡片的来源知识点 ID 在本次抽取中无法获得（知识点尚未入库），统一置空。
 */
function sanitizeSourceIds(
  result: ExtractionResult,
  recordingId: string,
  validSegmentIds: ReadonlySet<string>,
): ExtractionResult {
  let invalidSegmentCount = 0;
  let clearedKnowledgePointCount = 0;

  const knowledgePoints = result.knowledgePoints.map((item) => {
    if (item.sourceSegmentId && !validSegmentIds.has(item.sourceSegmentId)) {
      invalidSegmentCount += 1;
      return { ...item, sourceSegmentId: null };
    }
    return item;
  });

  const todos = result.todos.map((item) => {
    if (item.sourceKnowledgePointId) {
      clearedKnowledgePointCount += 1;
      return { ...item, sourceKnowledgePointId: null };
    }
    return item;
  });

  const flashcards = result.flashcards.map((item) => {
    if (item.sourceKnowledgePointId) {
      clearedKnowledgePointCount += 1;
      return { ...item, sourceKnowledgePointId: null };
    }
    return item;
  });

  if (invalidSegmentCount > 0 || clearedKnowledgePointCount > 0) {
    logger.warn('extraction_source_ids_cleared', {
      recordingId,
      invalidSegmentCount,
      clearedKnowledgePointCount,
    });
  }

  return { knowledgePoints, todos, flashcards };
}

/**
 * 三类内容与录音状态在同一事务提交：先清空旧内容（手动重试覆盖），再写入新内容，
 * 最后 structuring → ready；任一步失败整体回滚，不产生半成品，转写保持可阅读。
 */
async function persistExtraction(
  db: PrismaClient,
  recordingId: string,
  result: ExtractionResult,
): Promise<{ knowledgePoints: number; todos: number; flashcards: number }> {
  return db.$transaction(async (tx) => {
    const knowledgePoints = createKnowledgePointRepository(tx);
    const todos = createTodoRepository(tx);
    const flashcards = createFlashcardRepository(tx);

    await todos.deleteByRecordingId(recordingId);
    await flashcards.deleteByRecordingId(recordingId);
    await knowledgePoints.deleteByRecordingId(recordingId);

    const knowledgePointCount = await knowledgePoints.createMany(
      recordingId,
      result.knowledgePoints.map((item, index) => ({
        title: item.title,
        content: item.content,
        sourceSegmentId: item.sourceSegmentId,
        sortOrder: index,
      })),
    );
    const todoCount = await todos.createMany(
      recordingId,
      result.todos.map((item) => ({
        title: item.title,
        detail: item.detail,
        sourceKnowledgePointId: item.sourceKnowledgePointId,
      })),
    );
    const flashcardCount = await flashcards.createMany(
      recordingId,
      result.flashcards.map((item) => ({
        front: item.front,
        back: item.back,
        sourceKnowledgePointId: item.sourceKnowledgePointId,
      })),
    );

    const advanced = await createRecordingRepository(tx).transitionStatus(recordingId, ['structuring'], {
      status: 'ready',
      failedStage: null,
      errorCode: null,
      errorMessage: null,
    });
    if (!advanced) {
      throw new AppError('CONFLICT', '录音状态已变化，取消写入结构化内容');
    }

    return {
      knowledgePoints: knowledgePointCount,
      todos: todoCount,
      flashcards: flashcardCount,
    };
  });
}

async function markFailed(options: {
  repository: RecordingRepository;
  recordingId: string;
  error: unknown;
  startedAt: number;
}): Promise<void> {
  const failure = describeFailure(options.error);
  const marked = await options.repository
    .transitionStatus(options.recordingId, ['structuring'], {
      status: 'failed',
      failedStage: 'structuring',
      errorCode: failure.code,
      errorMessage: truncateMessage(failure.message),
    })
    .catch((markError: unknown) => {
      logger.error('extraction_failure_not_recorded', {
        recordingId: options.recordingId,
        error: toLogError(markError),
      });
      return false;
    });

  logger.error('extraction_failed', {
    recordingId: options.recordingId,
    stage: 'structuring',
    durationMs: Date.now() - options.startedAt,
    errorCode: failure.code,
    marked,
    error: toLogError(options.error),
  });
}

/**
 * 结构化任务执行体：claim → 读转写 → 逐窗调用 LLM → Schema 校验/来源校验/合并去重
 * → 事务写入三类内容并推进 ready。
 *
 * 窗口内任何一次失败都不写库；不自动重试，失败后由用户按 failed_stage=structuring 手动重试。
 */
export function createExtractionService(options: ExtractionServiceOptions): ExtractionService {
  return {
    async structureRecording(recordingId: string): Promise<ExtractionOutcome> {
      const startedAt = Date.now();
      let db: PrismaClient | null = null;
      let repository: RecordingRepository | null = null;

      try {
        db = await options.getDb();
        repository = createRecordingRepository(db);
        const recording = await repository.findById(recordingId);

        if (!recording) {
          logger.warn('extraction_skipped', { recordingId, reason: 'recording_not_found' });
          return 'skipped';
        }

        const status = recording.status as RecordingStatus;
        const isStructurable =
          status === 'transcribed' ||
          (status === 'failed' && recording.failedStage === 'structuring');

        if (status === 'structuring') {
          // 手动重试接口已完成 failed → structuring 的条件迁移，这里直接执行。
        } else if (isStructurable) {
          const claimed = await repository.transitionStatus(recordingId, [status], {
            status: 'structuring',
            failedStage: null,
            errorCode: null,
            errorMessage: null,
            ...(status === 'failed' ? { retryCount: 0 } : {}),
          });
          if (!claimed) {
            logger.info('extraction_skipped', { recordingId, reason: 'claim_lost' });
            return 'skipped';
          }
        } else {
          logger.info('extraction_skipped', {
            recordingId,
            reason: 'status_not_structurable',
            status,
          });
          return 'skipped';
        }

        const transcript = await createTranscriptRepository(db).findByRecordingId(recordingId);
        if (!transcript) {
          throw new AppError('PROCESSING_FAILED', '转写内容不存在，无法整理学习内容');
        }

        const segments: ExtractionSegment[] = transcript.segments.map((segment) => ({
          id: segment.id,
          seqNo: segment.seqNo,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
        }));
        const windows = buildExtractionWindows(segments);

        logger.info('extraction_started', {
          recordingId,
          provider: options.provider.name,
          windowCount: windows.length,
          segmentCount: segments.length,
        });

        const results: ExtractionResult[] = [];
        let plainTextWindows = 0;
        for (const window of windows) {
          const prompt = buildExtractionPrompt({
            recordingTitle: recording.title,
            language: transcript.language,
            windowIndex: window.index,
            windowTotal: window.total,
            windowSegments: window.segments,
          });
          const payload = await options.provider.completeJson({
            systemPrompt: prompt.system,
            userPrompt: prompt.user,
          });
          if (isPlainTextReply(payload)) {
            plainTextWindows += 1;
            results.push(plainTextFallbackResult(window.segments, recording.title));
            continue;
          }
          results.push(parseExtractionResult(payload));
        }
        if (plainTextWindows > 0) {
          logger.warn('extraction_plain_text_fallback', {
            recordingId,
            provider: options.provider.name,
            model: options.provider.model,
            plainTextWindows,
            windowCount: windows.length,
          });
        }

        const merged = mergeExtractionResults(results);
        const validSegmentIds = new Set(segments.map((segment) => segment.id));
        const result = sanitizeSourceIds(merged, recordingId, validSegmentIds);

        const counts = await persistExtraction(db, recordingId, result);

        logger.info('extraction_succeeded', {
          recordingId,
          durationMs: Date.now() - startedAt,
          windowCount: windows.length,
          ...counts,
        });
        return 'ready';
      } catch (error) {
        if (db && repository) {
          await markFailed({ repository, recordingId, error, startedAt });
          return 'failed';
        }

        logger.error('extraction_failed_before_claim', {
          recordingId,
          durationMs: Date.now() - startedAt,
          error: toLogError(error),
        });
        return 'skipped';
      }
    },
  };
}
