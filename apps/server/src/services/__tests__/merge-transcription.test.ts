import { describe, expect, it } from 'vitest';
import type { AudioChunk } from '../../providers/audio/index.js';
import { mergeChunkTranscriptions } from '../transcription.service.js';

function chunk(startMs: number, durationMs = 10_000): AudioChunk {
  return {
    startMs,
    durationMs,
    filePath: `C:/tmp/segment-${startMs}.wav`,
    mimeType: 'audio/wav',
    sizeBytes: 1_024,
  };
}

describe('多切片转写合并', () => {
  it('单切片且起点为 0 时原样返回', () => {
    const transcription = {
      text: '第一段',
      language: 'zh-CN',
      segments: [{ startMs: 0, endMs: 1_000, text: '第一段', confidence: 0.9 }],
    };
    expect(mergeChunkTranscriptions([{ chunk: chunk(0), transcription }])).toBe(transcription);
  });

  it('分段偏移加上切片起点', () => {
    const merged = mergeChunkTranscriptions([
      {
        chunk: chunk(0),
        transcription: {
          text: '开场',
          language: 'zh-CN',
          segments: [{ startMs: 0, endMs: 2_000, text: '开场', confidence: null }],
        },
      },
      {
        chunk: chunk(10_000),
        transcription: {
          text: '正文',
          language: 'zh-CN',
          segments: [{ startMs: 500, endMs: 3_000, text: '正文', confidence: null }],
        },
      },
    ]);

    expect(merged.segments).toEqual([
      { startMs: 0, endMs: 2_000, text: '开场', confidence: null },
      { startMs: 10_500, endMs: 13_000, text: '正文', confidence: null },
    ]);
    expect(merged.text).toBe('开场\n正文');
    expect(merged.language).toBe('zh-CN');
  });

  it('单切片但起点非 0 时同样偏移', () => {
    const merged = mergeChunkTranscriptions([
      {
        chunk: chunk(30_000),
        transcription: {
          text: '尾段',
          language: 'zh-CN',
          segments: [{ startMs: 0, endMs: 1_000, text: '尾段', confidence: null }],
        },
      },
    ]);
    expect(merged.segments[0]!.startMs).toBe(30_000);
  });

  it('跳过空文本并保留首个非空语言', () => {
    const merged = mergeChunkTranscriptions([
      {
        chunk: chunk(0),
        transcription: { text: '   ', language: '', segments: [] },
      },
      {
        chunk: chunk(10_000),
        transcription: { text: '内容', language: 'en-US', segments: [] },
      },
    ]);
    expect(merged.text).toBe('内容');
    expect(merged.language).toBe('en-US');
  });
});