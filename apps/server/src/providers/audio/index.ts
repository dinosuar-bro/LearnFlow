import { createRequire } from 'node:module';
import { env } from '../../config/env.js';
import { createFfmpegAudioProcessor } from './ffmpeg.provider.js';
import type { AudioOutputFormat, AudioProcessor, SpawnLike } from './types.js';
import { AUDIO_OUTPUT_FORMATS } from './types.js';

const requireCjs = createRequire(import.meta.url);

export type AudioProviderName = 'none' | 'local-ffmpeg';

export type AudioProviderConfig =
  | { provider: 'none' }
  | {
      provider: 'local-ffmpeg';
      executablePath: string;
      timeoutMs: number;
      format: AudioOutputFormat;
      sampleRate: number;
      channels: number;
      denoise: boolean;
      segmentSeconds: number;
      spawnImpl?: SpawnLike;
    };

/** `AUDIO_PROVIDER=none` 时返回 null，调用方据此跳过预处理、保持原有转写行为。 */
export function createAudioProcessor(config: AudioProviderConfig): AudioProcessor | null {
  switch (config.provider) {
    case 'none':
      return null;

    case 'local-ffmpeg': {
      if (!config.executablePath.trim()) {
        throw new Error('AUDIO_PROVIDER=local-ffmpeg 时必须提供可用的 ffmpeg 可执行文件路径');
      }
      if (!AUDIO_OUTPUT_FORMATS.includes(config.format)) {
        throw new Error(`AUDIO_OUTPUT_FORMAT 必须是 ${AUDIO_OUTPUT_FORMATS.join(' / ')} 之一`);
      }
      if (!Number.isInteger(config.sampleRate) || config.sampleRate < 8_000) {
        throw new Error('AUDIO_SAMPLE_RATE 必须是 ≥ 8000 的整数');
      }
      if (!Number.isInteger(config.channels) || config.channels < 1 || config.channels > 2) {
        throw new Error('AUDIO_CHANNELS 只能是 1 或 2');
      }

      return createFfmpegAudioProcessor(
        {
          executablePath: config.executablePath,
          timeoutMs: config.timeoutMs,
          process: {
            format: config.format,
            sampleRate: config.sampleRate,
            channels: config.channels,
            denoise: config.denoise,
            segmentSeconds: config.segmentSeconds,
          },
        },
        config.spawnImpl ? { spawnImpl: config.spawnImpl } : {},
      );
    }

    default: {
      const exhaustive: never = config;
      throw new Error(`未知的 AUDIO_PROVIDER：${String(exhaustive)}`);
    }
  }
}

/**
 * 解析 npm 包自带的 ffmpeg 路径。
 *
 * `@ffmpeg-installer/ffmpeg` 是 CJS 且按平台分发二进制包，必须在启动时解析出绝对路径；
 * 包缺失时给出明确的配置指引，而不是等到第一个转写任务才报错。
 */
export function resolveBundledFfmpegPath(): string {
  if (env.ffmpegPath.trim()) {
    return env.ffmpegPath.trim();
  }

  try {
    // 该包只发布 CJS 入口，ESM 下必须经 createRequire 读取，否则打包/转译后取不到 path。
    const installer = requireCjs('@ffmpeg-installer/ffmpeg') as { path: string };
    return installer.path;
  } catch (error) {
    throw new Error(
      'AUDIO_PROVIDER=local-ffmpeg 但未找到 ffmpeg 可执行文件：' +
        '请先执行 pnpm install 安装 @ffmpeg-installer/ffmpeg，或在 .env 中设置 FFMPEG_PATH',
      { cause: error },
    );
  }
}

export function createAudioProcessorFromEnv(): AudioProcessor | null {
  if (env.audioProvider === 'none') {
    return createAudioProcessor({ provider: 'none' });
  }

  return createAudioProcessor({
    provider: 'local-ffmpeg',
    executablePath: resolveBundledFfmpegPath(),
    timeoutMs: env.audioTimeoutMs,
    format: env.audioOutputFormat,
    sampleRate: env.audioSampleRate,
    channels: env.audioChannels,
    denoise: env.audioDenoise,
    segmentSeconds: env.audioSegmentSeconds,
  });
}

export { createMockAudioProcessor } from './mock.provider.js';
export { createFfmpegAudioProcessor, parseSilenceBounds, pickCutPoint, planCuts } from './ffmpeg.provider.js';
export * from './types.js';