import { describe, expect, it } from 'vitest';
import type { ExtractionResult } from '../schema/extraction.js';
import {
  buildExtractionWindows,
  mergeExtractionResults,
  normalizeDedupeKey,
  type ExtractionSegment,
} from '../extraction-window.js';

function segment(seqNo: number, text: string): ExtractionSegment {
  return {
    id: `seg-${seqNo}`,
    seqNo,
    startMs: seqNo * 1_000,
    endMs: seqNo * 1_000 + 900,
    text,
  };
}

function ids(windows: ReturnType<typeof buildExtractionWindows>): string[][] {
  return windows.map((window) => window.segments.map((item) => item.id));
}

function emptyResult(): ExtractionResult {
  return { knowledgePoints: [], todos: [], flashcards: [] };
}

describe('buildExtractionWindows', () => {
  it('空转写返回空窗口', () => {
    expect(buildExtractionWindows([])).toEqual([]);
  });

  it('短转写只生成一个窗口并带序号与字符数', () => {
    const windows = buildExtractionWindows([
      segment(0, 'ab'),
      segment(1, 'cde'),
      segment(2, 'f'),
    ]);

    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({
      index: 1,
      total: 1,
      charCount: 6,
    });
    expect(windows[0]?.segments.map((item) => item.id)).toEqual(['seg-0', 'seg-1', 'seg-2']);
  });

  it('按字符上限切窗，相邻窗口保留重叠分段', () => {
    const windows = buildExtractionWindows(
      [segment(0, 'aaaa'), segment(1, 'bbbb'), segment(2, 'cccc'), segment(3, 'dddd')],
      { maxCharacters: 8, maxSegments: 10, overlapSegments: 1 },
    );

    expect(windows).toHaveLength(3);
    expect(ids(windows)).toEqual([
      ['seg-0', 'seg-1'],
      ['seg-1', 'seg-2'],
      ['seg-2', 'seg-3'],
    ]);
    expect(windows.map((window) => window.index)).toEqual([1, 2, 3]);
    expect(windows.every((window) => window.total === 3)).toBe(true);
  });

  it('关闭重叠时窗口不重复分段', () => {
    const windows = buildExtractionWindows(
      [segment(0, 'aaaa'), segment(1, 'bbbb'), segment(2, 'cccc'), segment(3, 'dddd')],
      { maxCharacters: 8, maxSegments: 10, overlapSegments: 0 },
    );

    expect(ids(windows)).toEqual([
      ['seg-0', 'seg-1'],
      ['seg-2', 'seg-3'],
    ]);
  });

  it('按分段数上限切窗并保证覆盖全部转写', () => {
    const segments = Array.from({ length: 5 }, (_, index) => segment(index, 'x'));
    const windows = buildExtractionWindows(segments, {
      maxCharacters: 10_000,
      maxSegments: 2,
      overlapSegments: 1,
    });

    const covered = new Set(windows.flatMap((window) => window.segments.map((item) => item.id)));
    expect(covered.size).toBe(segments.length);
    expect(windows[0]?.segments.map((item) => item.id)).toEqual(['seg-0', 'seg-1']);
    expect(windows.at(-1)?.total).toBe(windows.length);
  });

  it('单个超长分段独占窗口且循环仍能前进', () => {
    const windows = buildExtractionWindows([segment(0, 'a'.repeat(50)), segment(1, 'b')], {
      maxCharacters: 10,
      maxSegments: 10,
      overlapSegments: 2,
    });

    expect(ids(windows)).toEqual([['seg-0'], ['seg-1']]);
  });

  it('重叠段数大于窗口长度时仍至少前进一个分段', () => {
    const windows = buildExtractionWindows(
      [segment(0, 'a'), segment(1, 'b'), segment(2, 'c')],
      { maxCharacters: 1, maxSegments: 1, overlapSegments: 5 },
    );

    expect(ids(windows)).toEqual([['seg-0'], ['seg-1'], ['seg-2']]);
  });
});

describe('normalizeDedupeKey', () => {
  it('忽略全半角、大小写、空白与标点差异', () => {
    expect(normalizeDedupeKey('  ＡＢＣ 链表 ')).toBe('abc链表');
    expect(normalizeDedupeKey('链表，复杂度！')).toBe('链表复杂度');
  });
});

describe('mergeExtractionResults', () => {
  it('按标题/正面去重并保留首次出现顺序', () => {
    const first: ExtractionResult = {
      knowledgePoints: [
        { title: '链表复杂度', content: '第一条', sourceSegmentId: null },
        { title: '链表遍历', content: '第二条', sourceSegmentId: null },
      ],
      todos: [{ title: '实现单链表', detail: null, sourceKnowledgePointId: null }],
      flashcards: [{ front: '链表插入复杂度？', back: 'O(1)', sourceKnowledgePointId: null }],
    };
    const second: ExtractionResult = {
      knowledgePoints: [
        { title: ' 链表复杂度。', content: '重复标题', sourceSegmentId: null },
        { title: '环检测', content: '第三条', sourceSegmentId: null },
      ],
      todos: [
        { title: '实现 单链表', detail: '重复待办', sourceKnowledgePointId: null },
        { title: '复习链表', detail: null, sourceKnowledgePointId: null },
      ],
      flashcards: [
        { front: '链表插入复杂度', back: '重复卡片', sourceKnowledgePointId: null },
        { front: '如何检测环？', back: '快慢指针', sourceKnowledgePointId: null },
      ],
    };

    const merged = mergeExtractionResults([first, second]);

    expect(merged.knowledgePoints.map((item) => item.title)).toEqual([
      '链表复杂度',
      '链表遍历',
      '环检测',
    ]);
    expect(merged.knowledgePoints[0]?.content).toBe('第一条');
    expect(merged.todos.map((item) => item.title)).toEqual(['实现单链表', '复习链表']);
    expect(merged.flashcards.map((item) => item.front)).toEqual([
      '链表插入复杂度？',
      '如何检测环？',
    ]);
  });

  it('空结果合并为空三类', () => {
    expect(mergeExtractionResults([emptyResult(), emptyResult()])).toEqual(emptyResult());
  });

  it('纯标点标题不参与去重，避免误合并', () => {
    const merged = mergeExtractionResults([
      {
        knowledgePoints: [
          { title: '！', content: '一', sourceSegmentId: null },
          { title: '？', content: '二', sourceSegmentId: null },
        ],
        todos: [],
        flashcards: [],
      },
    ]);

    expect(merged.knowledgePoints).toHaveLength(2);
  });
});