import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 生成 seed 演示用的占位音频（8 kHz / 8-bit 单声道静音 WAV）。
 *
 * 为什么生成而不是提交音频文件：仓库不存二进制素材（ADR 0001 / 计划书 P6「不提交音频文件」），
 * 而演示详情页的播放器需要真实可 Range 的文件，否则 seed 录音点播放就是 404。
 * 选 8 kHz / 8-bit 是为了体积可控（约 8 KB/秒），WAV 头也最容易被浏览器解码。
 */

export interface DemoAudioOptions {
  /** 音频时长，必须与 seed 中最后一段 `endMs` 对齐，播放器进度条才不会超出实际文件。 */
  durationMs: number;
  sampleRate?: number;
}

const WAV_HEADER_BYTES = 44;

export function createSilentWavBuffer({
  durationMs,
  sampleRate = 8_000,
}: DemoAudioOptions): Buffer {
  if (!Number.isInteger(durationMs) || durationMs <= 0) {
    throw new Error('演示音频时长必须是正整数毫秒');
  }

  const dataSize = Math.round((durationMs / 1000) * sampleRate);
  const buffer = Buffer.alloc(WAV_HEADER_BYTES + dataSize, 0);
  buffer.write('RIFF', 0, 'latin1');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'latin1');
  buffer.write('fmt ', 12, 'latin1');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // 单声道
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate, 28); // 8-bit 单声道：byteRate == sampleRate
  buffer.writeUInt16LE(1, 32); // blockAlign
  buffer.writeUInt16LE(8, 34); // bitsPerSample
  buffer.write('data', 36, 'latin1');
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

/**
 * 幂等写出演示音频：文件已存在且大小一致时跳过，避免每次 seed 都重写磁盘。
 * 返回相对 `uploadDir` 的路径与字节数，由调用方写入 `Recording.filePath` / `fileSizeBytes`。
 */
export async function ensureDemoAudioFile(
  uploadDir: string,
  relativePath: string,
  options: DemoAudioOptions,
): Promise<{ relativePath: string; sizeBytes: number }> {
  const audio = createSilentWavBuffer(options);
  const absolutePath = path.resolve(uploadDir, relativePath);

  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, audio);

  return { relativePath: relativePath.replaceAll('\\', '/'), sizeBytes: audio.length };
}
