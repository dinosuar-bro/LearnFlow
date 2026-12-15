import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider, AsrTranscribeInput } from '../providers/asr/index.js';
import type { AudioChunk } from '../providers/audio/index.js';
import { createTranscriptRepository } from '../repositories/transcript.repository.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);

/** 三段式假预处理：把一次转写拆成 3 个切片，用于验证偏移合并与临时目录清理。 */
const CHUNKS: AudioChunk[] = [
  { startMs: 0, durationMs: 10_000, filePath: 'C:/tmp/seg0.wav', mimeType: 'audio/wav', sizeBytes: 10 },
  { startMs: 10_000, durationMs: 10_000, filePath: 'C:/tmp/seg1.wav', mimeType: 'audio/wav', sizeBytes: 10 },
  { startMs: 20_000, durationMs: 5_000, filePath: 'C:/tmp/seg2.wav', mimeType: 'audio/wav', sizeBytes: 10 },
];

let context: ApiTestContext;
let receivedInputs: AsrTranscribeInput[] = [];
let processedSources: string[] = [];
let processCalls = 0;
let outputDirs: string[] = [];

const provider: AsrProvider = {
  name: 'fake',
  model: 'fake-v1',
  // 每个切片返回一段 0~1s 的文本，合并后应体现切片偏移。
  transcribe: async (input) => {
    receivedInputs.push(input);
    const index = receivedInputs.length - 1;
    return {
      text: `第 ${index + 1} 段`,
      language: 'zh-CN',
      segments: [{ startMs: 0, endMs: 1_000, text: `第 ${index + 1} 段`, confidence: null }],
    };
  },
};

const audioProcessor = {
  name: 'fake-ffmpeg',
  options: {
    format: 'wav' as const,
    sampleRate: 16_000,
    channels: 1,
    denoise: true,
    segmentSeconds: 10,
  },
  process: async (input: { sourcePath: string; outputDir: string }) => {
    processCalls += 1;
    processedSources.push(input.sourcePath);
    outputDirs.push(input.outputDir);
    return { chunks: CHUNKS, sourceDurationMs: 25_000, totalBytes: 30 };
  },
};

function upload(title = '预处理接入测试') {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' });
}

beforeEach(async () => {
  if (!context) {
    context = await createApiTestContext({
      asrProvider: provider,
      audioProcessor,
    });
  }
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
  receivedInputs = [];
  processedSources = [];
  processCalls = 0;
  outputDirs = [];
});

afterAll(async () => {
  await context?.close();
});

describe('转写链路接入音频预处理', () => {
  it('先预处理再按切片转写，分段偏移对齐原始时间轴', async () => {
    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    expect(processCalls).toBe(1);
    expect(receivedInputs).toHaveLength(3);
    // 预处理作用于落盘的原始文件，而不是切片。
    expect(processedSources[0]).toContain(id);
    // 每个切片带自己的 MIME，供 ASR 拼 multipart。
    expect(receivedInputs.map((input) => input.mimeType)).toEqual([
      'audio/wav',
      'audio/wav',
      'audio/wav',
    ]);

    const transcript = await createTranscriptRepository(context.db).findByRecordingId(id);
    expect(transcript?.segments.map((segment) => segment.startMs)).toEqual([
      0, 10_000, 20_000,
    ]);
    expect(transcript?.fullText).toBe('第 1 段\n第 2 段\n第 3 段');
  }, 120_000);

  it('任务结束后清理预处理临时目录', async () => {
    const response = await upload('临时目录清理').expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const workDir = join(context.uploadDir, 'tmp', `preprocess-${id}`);
    // 目录可能被复用于重试，但成功后必须不存在。
    await expect(access(workDir)).rejects.toThrow();
  }, 120_000);

  it('预处理器失败时录音进入 failed，不写转写', async () => {
    const original = audioProcessor.process;
    audioProcessor.process = async () => {
      throw Object.assign(new Error('ffmpeg 转码失败'), {
        name: 'AudioProcessorError',
        kind: 'unsupported',
        retryable: false,
      });
    };

    try {
      const response = await upload('预处理失败').expect(201);
      const id = response.body.data.id as string;
      await context.waitForIdle();

      // 非 AudioProcessorError 实例时按未知错误兜底，仍应标记 failed 而不是卡在 transcribing。
      const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
      expect(detail.body.data.status).toBe('failed');
      const transcript = await createTranscriptRepository(context.db).findByRecordingId(id);
      expect(transcript).toBeNull();
    } finally {
      audioProcessor.process = original;
    }
  }, 120_000);
});