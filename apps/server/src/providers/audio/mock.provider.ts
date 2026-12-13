import type {
  AudioProcessInput,
  AudioProcessOptions,
  AudioProcessResult,
  AudioProcessor,
} from './types.js';

const MOCK_PROCESS_OPTIONS: AudioProcessOptions = {
  format: 'wav',
  sampleRate: 16_000,
  channels: 1,
  denoise: true,
  segmentSeconds: 0,
};

/**
 * 开发/测试默认 provider：不做任何转码，直接把原文件当作唯一片段返回。
 * 路径与 MIME 保持调用方传入的原值，便于断言「预处理未发生时行为不变」。
 */
export function createMockAudioProcessor(): AudioProcessor {
  return {
    name: 'mock',
    options: MOCK_PROCESS_OPTIONS,
    async process(input: AudioProcessInput): Promise<AudioProcessResult> {
      return {
        chunks: [
          {
            startMs: 0,
            durationMs: 0,
            filePath: input.sourcePath,
            mimeType: 'audio/mpeg',
            sizeBytes: 0,
          },
        ],
        sourceDurationMs: null,
        totalBytes: 0,
      };
    },
  };
}