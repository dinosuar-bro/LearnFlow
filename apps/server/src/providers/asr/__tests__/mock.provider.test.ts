import { describe, expect, it } from 'vitest';
import { MOCK_ASR_SEGMENTS, createMockAsrProvider } from '../mock.provider.js';

describe('createMockAsrProvider', () => {
  it('返回固定四段夹具，时间戳递增且 start < end', async () => {
    const provider = createMockAsrProvider();
    const result = await provider.transcribe({
      filePath: 'unused.mp3',
      language: 'zh-CN',
    });

    expect(provider.name).toBe('mock');
    expect(provider.model).toBe('mock-asr-v1');
    expect(result.language).toBe('zh-CN');
    expect(result.segments).toEqual(MOCK_ASR_SEGMENTS);
    expect(result.text).toBe(MOCK_ASR_SEGMENTS.map((segment) => segment.text).join('\n'));

    for (const [index, segment] of result.segments.entries()) {
      expect(segment.startMs).toBeGreaterThanOrEqual(0);
      expect(segment.endMs).toBeGreaterThan(segment.startMs);
      const previous = result.segments[index - 1];
      if (previous) {
        expect(segment.startMs).toBeGreaterThanOrEqual(previous.endMs);
      }
    }
  });

  it('语言为空时回退 zh-CN', async () => {
    const result = await createMockAsrProvider().transcribe({
      filePath: 'unused.mp3',
      language: '',
    });
    expect(result.language).toBe('zh-CN');
  });

  it('每次返回副本，调用方修改不影响下一次结果', async () => {
    const provider = createMockAsrProvider();
    const first = await provider.transcribe({ filePath: 'a.mp3', language: 'zh-CN' });
    first.segments[0]!.text = '被修改';
    first.segments.pop();

    const second = await provider.transcribe({ filePath: 'b.mp3', language: 'zh-CN' });
    expect(second.segments).toEqual(MOCK_ASR_SEGMENTS);
    expect(second.segments).toHaveLength(4);
  });
});
