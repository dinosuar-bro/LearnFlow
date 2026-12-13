import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFfmpegAudioProcessor, resolveBundledFfmpegPath } from '../index.js';
import type { AudioProcessOptions } from '../types.js';

/**
 * 真实 ffmpeg 集成测试：验证转码、降噪、重采样与按静音切分确实生效。
 *
 * 依赖 @ffmpeg-installer/ffmpeg 的二进制；缺失时跳过而不是失败，
 * 让「未安装依赖」与「实现有 bug」两种信号可以区分。
 */
function hasFfmpeg(): boolean {
  try {
    resolveBundledFfmpegPath();
    return true;
  } catch {
    return false;
  }
}

const available = hasFfmpeg();

const processOptions: AudioProcessOptions = {
  format: 'wav',
  sampleRate: 16_000,
  channels: 1,
  denoise: true,
  segmentSeconds: 0,
};

let workDir = '';
let sourcePath = '';

beforeAll(async () => {
  if (!available) {
    return;
  }
  workDir = await mkdtemp(join(tmpdir(), 'learnflow-audio-'));
  sourcePath = join(workDir, 'source.wav');
  const ffmpeg = resolveBundledFfmpegPath();

  // 生成 44.1 kHz 立体声、6 秒测试音：2s 正弦 + 1.5s 静音 + 2.5s 正弦。
  execFileSync(
    ffmpeg,
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2,volume=0.5',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:duration=2.5,volume=0.5',
      '-filter_complex',
      '[1]atrim=duration=1.5[sil];[0][sil][2]concat=n=3:v=0:a=1[out]',
      '-map',
      '[out]',
      '-ar',
      '44100',
      '-ac',
      '2',
      sourcePath,
    ],
    { stdio: 'pipe' },
  );
}, 60_000);

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe.skipIf(!available)('本地 FFmpeg 预处理', () => {
  it('转成 16 kHz 单声道 wav，并探测出原始时长', async () => {
    const processor = createFfmpegAudioProcessor({
      executablePath: resolveBundledFfmpegPath(),
      timeoutMs: 60_000,
      process: processOptions,
    });

    const outputDir = join(workDir, 'single');
    const result = await processor.process({ sourcePath, outputDir });

    expect(result.chunks).toHaveLength(1);
    expect(result.sourceDurationMs).toBeGreaterThan(5_900);
    expect(result.sourceDurationMs).toBeLessThan(6_200);

    const chunk = result.chunks[0]!;
    expect(chunk.startMs).toBe(0);
    expect(chunk.mimeType).toBe('audio/wav');
    // 44.1 kHz 立体声 16bit 6s ≈ 1 MB；16 kHz 单声道应明显更小。
    expect(chunk.sizeBytes).toBeGreaterThan(0);
    expect(chunk.sizeBytes).toBeLessThan(400_000);
    expect(await stat(chunk.filePath).then((info) => info.isFile())).toBe(true);
  }, 120_000);

  it('按静音切分：切点落在静音内，分段首尾相接', async () => {
    const processor = createFfmpegAudioProcessor({
      executablePath: resolveBundledFfmpegPath(),
      timeoutMs: 60_000,
      process: { ...processOptions, segmentSeconds: 3 },
    });

    const result = await processor.process({ sourcePath, outputDir: join(workDir, 'split') });

    expect(result.chunks.length).toBeGreaterThanOrEqual(2);
    const first = result.chunks[0]!;
    // 2s 处开始静音，3s 目标窗口内唯一的静音结束点应把切点拉回 2s 附近。
    expect(first.durationMs).toBeGreaterThan(1_900);
    expect(first.durationMs).toBeLessThan(3_000);

    for (let index = 1; index < result.chunks.length; index += 1) {
      const previous = result.chunks[index - 1]!;
      expect(result.chunks[index]!.startMs).toBe(previous.startMs + previous.durationMs);
    }
    for (const chunk of result.chunks) {
      expect(await stat(chunk.filePath).then((info) => info.size)).toBeGreaterThan(0);
    }
  }, 120_000);

  it('输出 mp3 时体积显著小于 wav', async () => {
    const processor = createFfmpegAudioProcessor({
      executablePath: resolveBundledFfmpegPath(),
      timeoutMs: 60_000,
      process: { ...processOptions, format: 'mp3' },
    });

    const result = await processor.process({ sourcePath, outputDir: join(workDir, 'mp3') });
    const chunk = result.chunks[0]!;
    expect(chunk.mimeType).toBe('audio/mpeg');
    // 32 kbps 6 秒约 24 KB，远小于 192 KB 的 wav。
    expect(chunk.sizeBytes).toBeLessThan(60_000);
  }, 120_000);

  it('源文件不存在时抛不可重试的 unreadable 错误', async () => {
    const processor = createFfmpegAudioProcessor({
      executablePath: resolveBundledFfmpegPath(),
      timeoutMs: 30_000,
      process: processOptions,
    });

    await expect(
      processor.process({
        sourcePath: join(workDir, 'missing.wav'),
        outputDir: join(workDir, 'missing-out'),
      }),
    ).rejects.toMatchObject({ kind: 'unreadable', retryable: false });
  }, 30_000);
});