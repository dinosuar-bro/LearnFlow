import { describe, expect, it } from 'vitest';
import { MOCK_LLM_EXTRACTION, createMockLlmProvider } from '../mock.provider.js';

interface MutableExtraction {
  knowledgePoints: Array<{ title: string; content: string; sourceSegmentId: string | null }>;
  todos: Array<{ title: string }>;
  flashcards: Array<{ front: string; back: string }>;
}

describe('createMockLlmProvider', () => {
  it('返回稳定的三类固定结果', async () => {
    const provider = createMockLlmProvider();
    expect(provider.name).toBe('mock');
    expect(provider.model).toBe('mock-llm-v1');

    const result = (await provider.completeJson({
      systemPrompt: '系统提示',
      userPrompt: '转写内容',
    })) as MutableExtraction;

    expect(result.knowledgePoints).toHaveLength(3);
    expect(result.todos).toHaveLength(2);
    expect(result.flashcards).toHaveLength(3);
    expect(result.knowledgePoints[0]?.title).toBe('线性表与链表的复杂度差异');
    expect(result.todos[0]?.title).toBe('实现单链表并支持插入与遍历');
    expect(result.flashcards[0]?.front).toBe('链表头部插入的时间复杂度是多少？');
  });

  it('不伪造来源 ID', async () => {
    const provider = createMockLlmProvider();
    const result = (await provider.completeJson({
      systemPrompt: '',
      userPrompt: '',
    })) as MutableExtraction;

    for (const item of result.knowledgePoints) {
      expect(item.sourceSegmentId).toBeNull();
    }
  });

  it('每次返回副本，调用方修改不影响后续结果', async () => {
    const provider = createMockLlmProvider();
    const first = (await provider.completeJson({
      systemPrompt: '',
      userPrompt: '',
    })) as MutableExtraction;

    const firstPoint = first.knowledgePoints[0];
    if (!firstPoint) {
      throw new Error('夹具缺少知识点');
    }
    firstPoint.title = '被调用方改掉';
    first.todos.length = 0;

    const second = (await provider.completeJson({
      systemPrompt: '',
      userPrompt: '',
    })) as MutableExtraction;

    expect(second.knowledgePoints[0]?.title).toBe(MOCK_LLM_EXTRACTION.knowledgePoints[0].title);
    expect(second.todos).toHaveLength(2);
  });
});