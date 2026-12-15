import { describe, expect, it } from 'vitest';
import { createMockAudioProcessor } from '../mock.provider.js';
import { createAudioProcessor } from '../index.js';

const baseProcess = {
  format: 'wav' as const,
  sampleRate: 16_000,
  channels: 1,
  denoise: true,
  segmentSeconds: 300,
};

describe('音频预处理器工厂', () => {
  it('AUDIO_PROVIDER=none 时返回 null，调用方跳过预处理', () => {
    expect(createAudioProcessor({ provider: 'none' })).toBeNull();
  });

  it('local-ffmpeg 返回带自身配置的处理器', () => {
    const processor = createAudioProcessor({
      provider: 'local-ffmpeg',
      executablePath: 'C:/ffmpeg/ffmpeg.exe',
      timeoutMs: 30_000,
      ...baseProcess,
    });

    expect(processor?.name).toBe('local-ffmpeg');
    expect(processor?.options).toEqual(baseProcess);
  });

  it('缺少可执行文件路径时立即报错', () => {
    expect(() =>
      createAudioProcessor({
        provider: 'local-ffmpeg',
        executablePath: '   ',
        timeoutMs: 30_000,
        ...baseProcess,
      }),
    ).toThrow(/可执行文件路径/);
  });

  it('拒绝非法采样率与声道数', () => {
    expect(() =>
      createAudioProcessor({
        provider: 'local-ffmpeg',
        executablePath: 'ffmpeg',
        timeoutMs: 30_000,
        ...baseProcess,
        sampleRate: 4_000,
      }),
    ).toThrow(/AUDIO_SAMPLE_RATE/);

    expect(() =>
      createAudioProcessor({
        provider: 'local-ffmpeg',
        executablePath: 'ffmpeg',
        timeoutMs: 30_000,
        ...baseProcess,
        channels: 3,
      }),
    ).toThrow(/AUDIO_CHANNELS/);
  });
});

describe('mock 音频预处理器', () => {
  it('原样返回源文件作为唯一片段', async () => {
    const processor = createMockAudioProcessor();
    const result = await processor.process({
      sourcePath: 'C:/storage/recordings/abc/audio.mp3',
      outputDir: 'C:/storage/tmp/work',
    });

    expect(result.chunks).toHaveLength(1);
    expect(result.chunks[0]!.startMs).toBe(0);
    expect(result.chunks[0]!.filePath).toBe('C:/storage/recordings/abc/audio.mp3');
  });
});