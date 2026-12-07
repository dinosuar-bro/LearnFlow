import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider, AsrTranscription } from '../providers/asr/index.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);

const FIXTURE: AsrTranscription = {
  text: '开场\n结论',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_200, text: '开场', confidence: 0.95 },
    { startMs: 1_200, endMs: 2_500, text: '结论', confidence: null },
  ],
};

let context: ApiTestContext;

const provider: AsrProvider = {
  name: 'fake',
  model: 'fake-v1',
  transcribe: async () => FIXTURE,
};

function upload() {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', '转写读取测试')
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' });
}

beforeAll(async () => {
  context = await createApiTestContext({ asrProvider: provider });
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
});

describe('GET /api/v1/recordings/:id/transcript', () => {
  it('返回按 seqNo 排序的转写 DTO，不暴露内部路径', async () => {
    const created = await upload().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const response = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);

    expect(response.body.data).toMatchObject({
      recordingId: id,
      fullText: FIXTURE.text,
      language: 'zh-CN',
      asrProvider: 'fake',
      asrModel: 'fake-v1',
    });
    expect(response.body.data.id).toBeTruthy();
    expect(response.body.data.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(response.body.data.segments).toHaveLength(2);
    expect(response.body.data.segments[0]).toMatchObject({
      seqNo: 0,
      startMs: 0,
      endMs: 1_200,
      text: '开场',
      confidence: 0.95,
    });
    expect(response.body.data.segments[1]).toMatchObject({
      seqNo: 1,
      startMs: 1_200,
      endMs: 2_500,
      text: '结论',
      confidence: null,
    });
    expect(JSON.stringify(response.body)).not.toContain('filePath');
  });

  it('录音不存在返回 404', async () => {
    const response = await request(context.app)
      .get('/api/v1/recordings/01a25001-0000-7000-8000-000000000000/transcript')
      .expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.message).toContain('录音不存在');
  });

  it('录音存在但转写尚未生成返回 404', async () => {
    const recording = await context.db.recording.create({
      data: {
        id: 'recording-without-transcript',
        title: '还没有转写',
        originalFilename: 'pending.mp3',
        filePath: 'recordings/pending/original.mp3',
        fileSizeBytes: 10,
        mimeType: 'audio/mpeg',
        durationMs: 0,
        language: 'zh-CN',
        status: 'uploaded',
      },
    });

    const response = await request(context.app)
      .get(`/api/v1/recordings/${recording.id}/transcript`)
      .expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.message).toContain('转写尚未生成');
  });
});