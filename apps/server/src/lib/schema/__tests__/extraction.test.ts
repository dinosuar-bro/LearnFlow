import { describe, expect, it } from 'vitest';
import { EXTRACTION_LIMITS, TEXT_LIMITS } from '@learnflow/shared';
import { AppError } from '../../app-error.js';
import { parseExtractionResult } from '../extraction.js';

function validPayload() {
  return {
    knowledgePoints: [
      {
        title: '  链表的复杂度  ',
        content: '  链表头部插入 O(1)，随机访问 O(n)。  ',
        sourceSegmentId: '  seg-1  ',
      },
    ],
    todos: [
      {
        title: '  实现单链表  ',
        detail: '   ',
        sourceKnowledgePointId: 'kp-1',
      },
    ],
    flashcards: [
      {
        front: '  链表随机访问的复杂度？  ',
        back: '  O(n)  ',
      },
    ],
  };
}

function expectInvalid(payload: unknown, message?: string): void {
  try {
    parseExtractionResult(payload);
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('LLM_FAILED');
    if (message) {
      expect((error as Error).message).toContain(message);
    }
    return;
  }
  throw new Error('预期校验失败，但解析成功');
}

describe('parseExtractionResult', () => {
  it('接受合法响应并去首尾空白、归一化空来源 ID', () => {
    const result = parseExtractionResult(validPayload());

    expect(result.knowledgePoints).toEqual([
      {
        title: '链表的复杂度',
        content: '链表头部插入 O(1)，随机访问 O(n)。',
        sourceSegmentId: 'seg-1',
      },
    ]);
    expect(result.todos).toEqual([
      {
        title: '实现单链表',
        detail: null,
        sourceKnowledgePointId: 'kp-1',
      },
    ]);
    expect(result.flashcards).toEqual([
      {
        front: '链表随机访问的复杂度？',
        back: 'O(n)',
        sourceKnowledgePointId: null,
      },
    ]);
  });

  it('允许空数组与缺省来源 ID', () => {
    expect(
      parseExtractionResult({
        knowledgePoints: [{ title: '标题', content: '内容' }],
        todos: [],
        flashcards: [],
      }),
    ).toEqual({
      knowledgePoints: [{ title: '标题', content: '内容', sourceSegmentId: null }],
      todos: [],
      flashcards: [],
    });
  });

  it('根节点不是对象或缺少三类数组时失败', () => {
    expectInvalid(null);
    expectInvalid([]);
    expectInvalid('json');
    expectInvalid({ todos: [], flashcards: [] }, 'knowledgePoints');
    expectInvalid({ knowledgePoints: [], flashcards: [] }, 'todos');
    expectInvalid({ knowledgePoints: [], todos: [] }, 'flashcards');
    expectInvalid({ knowledgePoints: {}, todos: [], flashcards: [] }, '必须是数组');
  });

  it('数组超上限时整批失败', () => {
    const knowledgePoint = { title: '标题', content: '内容' };
    expectInvalid(
      {
        knowledgePoints: Array.from(
          { length: EXTRACTION_LIMITS.knowledgePointsPerWindow + 1 },
          () => knowledgePoint,
        ),
        todos: [],
        flashcards: [],
      },
      'knowledgePoints',
    );
    expectInvalid(
      {
        knowledgePoints: [],
        todos: Array.from({ length: EXTRACTION_LIMITS.todosPerWindow + 1 }, () => ({
          title: '待办',
        })),
        flashcards: [],
      },
      'todos',
    );
    expectInvalid(
      {
        knowledgePoints: [],
        todos: [],
        flashcards: Array.from({ length: EXTRACTION_LIMITS.flashcardsPerWindow + 1 }, () => ({
          front: '正面',
          back: '背面',
        })),
      },
      'flashcards',
    );
  });

  it('条目不合法时整批失败', () => {
    expectInvalid(
      {
        knowledgePoints: ['not-an-object'],
        todos: [],
        flashcards: [],
      },
      'knowledgePoints[0]',
    );

    expectInvalid(
      {
        knowledgePoints: [{ content: '内容' }],
        todos: [],
        flashcards: [],
      },
      'title 必须是字符串',
    );

    expectInvalid(
      {
        knowledgePoints: [{ title: '   ', content: '内容' }],
        todos: [],
        flashcards: [],
      },
      'title 不能为空',
    );

    expectInvalid(
      {
        knowledgePoints: [
          {
            title: 'a'.repeat(TEXT_LIMITS.knowledgePointTitle + 1),
            content: '内容',
          },
        ],
        todos: [],
        flashcards: [],
      },
      '超过',
    );

    expectInvalid(
      {
        knowledgePoints: [{ title: '标题', content: 'a'.repeat(TEXT_LIMITS.knowledgePointContent + 1) }],
        todos: [],
        flashcards: [],
      },
      'content',
    );

    expectInvalid(
      {
        knowledgePoints: [],
        todos: [{ title: '待办', detail: 'a'.repeat(TEXT_LIMITS.todoDetail + 1) }],
        flashcards: [],
      },
      'detail',
    );

    expectInvalid(
      {
        knowledgePoints: [],
        todos: [],
        flashcards: [{ front: '正面', back: 'a'.repeat(TEXT_LIMITS.flashcardBack + 1) }],
      },
      'back',
    );

    expectInvalid(
      {
        knowledgePoints: [{ title: '标题', content: '内容', sourceSegmentId: 42 }],
        todos: [],
        flashcards: [],
      },
      'sourceSegmentId 必须是字符串或 null',
    );

    expectInvalid(
      {
        knowledgePoints: [
          {
            title: '标题',
            content: '内容',
            sourceSegmentId: 'a'.repeat(EXTRACTION_LIMITS.sourceIdLength + 1),
          },
        ],
        todos: [],
        flashcards: [],
      },
      'sourceSegmentId',
    );
  });
});