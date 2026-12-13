import type { LlmProvider } from './types.js';

/**
 * 固定夹具：覆盖知识点、待办、卡片三类输出，字段与 `extract-v1` Schema 对齐。
 * source ID 留空，避免 mock 伪造不属于当前转写的分段/知识点。
 */
export const MOCK_LLM_EXTRACTION = {
  knowledgePoints: [
    {
      title: '线性表与链表的复杂度差异',
      content:
        '线性表支持按下标随机访问，时间复杂度 O(1)；链表在头部插入只需修改指针，时间复杂度 O(1)，但随机访问必须从头遍历，复杂度 O(n)。',
      sourceSegmentId: null,
    },
    {
      title: '单链表的结构与遍历',
      content:
        '每个节点保存数据与指向下一节点的指针，只能从表头顺序遍历；插入和删除需要先找到前驱节点。',
      sourceSegmentId: null,
    },
    {
      title: '反转链表与环检测',
      content:
        '反转链表用三个指针迭代修改 next 指向；环检测用快慢指针，慢指针走一步、快指针走两步，相遇则存在环。',
      sourceSegmentId: null,
    },
  ],
  todos: [
    {
      title: '实现单链表并支持插入与遍历',
      detail: '使用 TypeScript 完成节点定义、头部插入、尾部插入与遍历，并补充测试用例。',
      sourceKnowledgePointId: null,
    },
    {
      title: '复习链表反转与环检测',
      detail: '手写三指针反转与快慢指针环检测，并说明各自的时间复杂度。',
      sourceKnowledgePointId: null,
    },
  ],
  flashcards: [
    {
      front: '链表头部插入的时间复杂度是多少？',
      back: 'O(1)。只需修改头指针和新节点的 next，不需要移动其他元素。',
      sourceKnowledgePointId: null,
    },
    {
      front: '链表随机访问为什么是 O(n)？',
      back: '链表不能按下标直接定位，必须从头节点依次遍历到目标位置。',
      sourceKnowledgePointId: null,
    },
    {
      front: '如何检测单链表中的环？',
      back: '使用快慢指针：慢指针每次走一步，快指针每次走两步，若两者相遇则存在环。',
      sourceKnowledgePointId: null,
    },
  ],
} as const;

/**
 * 开发/测试默认 provider：无网络、无延迟、结果稳定。
 * 返回深拷贝，避免调用方修改共享夹具后影响后续测试。
 */
export function createMockLlmProvider(): LlmProvider {
  return {
    name: 'mock',
    model: 'mock-llm-v1',
    async completeJson(): Promise<unknown> {
      return structuredClone(MOCK_LLM_EXTRACTION);
    },
  };
}