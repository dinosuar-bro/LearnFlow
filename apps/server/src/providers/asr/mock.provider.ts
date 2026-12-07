import type {
  AsrProvider,
  AsrSegmentResult,
  AsrTranscribeInput,
  AsrTranscription,
} from './types.js';

/**
 * 固定夹具：覆盖“开场 → 回顾 → 结论 → 作业”四段，便于 UI 与定位播放联调。
 * 时间戳采用毫秒，与 TranscriptSegment 契约一致。
 */
export const MOCK_ASR_SEGMENTS: readonly AsrSegmentResult[] = Object.freeze([
  {
    startMs: 0,
    endMs: 4_200,
    text: '同学们好，今天我们讲数据结构与算法。',
    confidence: 0.98,
  },
  {
    startMs: 4_200,
    endMs: 11_300,
    text: '首先回顾一下线性表和链表的时间复杂度差异。',
    confidence: 0.97,
  },
  {
    startMs: 11_300,
    endMs: 19_200,
    text: '链表在头部插入是 O(1)，但随机访问是 O(n)。',
    confidence: 0.96,
  },
  {
    startMs: 19_200,
    endMs: 26_400,
    text: '作业：实现一个单链表，并完成反转与环检测。',
    confidence: 0.95,
  },
] satisfies readonly AsrSegmentResult[]);

function joinSegments(segments: readonly AsrSegmentResult[]): string {
  return segments.map((segment) => segment.text).join('\n');
}

/**
 * 开发/测试默认 provider：无网络、无延迟、结果稳定。
 * 返回副本，避免调用方修改共享夹具后影响后续测试。
 */
export function createMockAsrProvider(): AsrProvider {
  return {
    name: 'mock',
    model: 'mock-asr-v1',
    async transcribe(input: AsrTranscribeInput): Promise<AsrTranscription> {
      const segments = MOCK_ASR_SEGMENTS.map((segment) => ({ ...segment }));
      return {
        text: joinSegments(segments),
        language: input.language || 'zh-CN',
        segments,
      };
    },
  };
}
