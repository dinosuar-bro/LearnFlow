import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AsrProviderError,
  type AsrProvider,
  type AsrTranscription,
} from '../providers/asr/index.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);

const FIXTURE: AsrTranscription = {
  text: '第一段内容\n第二段内容',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_500, text: '第一段内容', confidence: 0.9 },
    { startMs: 1_500, endMs: 3_200, text: '第二段内容', confidence: null },
  ],
};

let context: ApiTestContext;
let calls = 0;
let handler: AsrProvider['transcribe'] = async () => FIXTURE;

const provider: AsrProvider = {
  name: 'fake',
  model: 'fake-v1',
  transcribe: async (input) => {
    calls += 1;
    return handler(input);
  },
};

function upload(title = '第 1 讲 转写测试') {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' });
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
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
  handler = async () => FIXTURE;
  calls = 0;
});

describe('上传后异步转写', () => {
  it('HTTP 返回 201 不等待转写，完成后状态与转写入库', async () => {
    const response = await upload().expect(201);
    const id = response.body.data.id as string;

    expect(response.body.data.status).toBe('uploaded');
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('transcribed');
    expect(detail.body.data.failedStage).toBeNull();
    expect(detail.body.data.errorCode).toBeNull();

    const transcript = await context.db.transcript.findUnique({
      where: { recordingId: id },
      include: { segments: { orderBy: { seqNo: 'asc' } } },
    });
    expect(transcript?.fullText).toBe(FIXTURE.text);
    expect(transcript?.language).toBe('zh-CN');
    expect(transcript?.asrProvider).toBe('fake');
    expect(transcript?.asrModel).toBe('fake-v1');
    expect(transcript?.segments).toHaveLength(2);
    expect(transcript?.segments[0]).toMatchObject({
      seqNo: 0,
      startMs: 0,
      endMs: 1_500,
      text: '第一段内容',
      confidence: 0.9,
    });
    expect(transcript?.segments[1]).toMatchObject({
      seqNo: 1,
      startMs: 1_500,
      endMs: 3_200,
      text: '第二段内容',
      confidence: null,
    });
    expect(calls).toBe(1);
  });

  it('ASR 未完成时上传接口照常返回', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    handler = async () => {
      await gate;
      return FIXTURE;
    };

    const response = await upload().expect(201);
    const id = response.body.data.id as string;

    expect(context.transcriptionQueue.getStats().running).toBe(1);
    await flush();
    expect(calls).toBe(1);

    release();
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('transcribed');
  });

  it('ASR 失败时标记 failed 并记录阶段与错误码，不写转写', async () => {
    handler = async () => {
      throw new AsrProviderError('上游 500', { kind: 'server', retryable: true, status: 500 });
    };

    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('failed');
    expect(detail.body.data.failedStage).toBe('transcribing');
    expect(detail.body.data.errorCode).toBe('ASR_FAILED');
    expect(detail.body.data.errorMessage).toBe('转写失败，请稍后重试');
    expect(detail.body.data.retryCount).toBe(0);
    expect(await context.db.transcript.count()).toBe(0);
  });

  it('同一录音重复入队只执行一次', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    handler = async () => {
      await gate;
      return FIXTURE;
    };

    const response = await upload().expect(201);
    const id = response.body.data.id as string;

    expect(context.transcriptionQueue.enqueue(id)).toBe(false);
    expect(context.transcriptionQueue.enqueue(id)).toBe(false);

    release();
    await context.waitForIdle();

    expect(calls).toBe(1);
    expect(await context.db.transcript.count()).toBe(1);
  });

  it('已完成录音再次入队会被状态机拒绝，不重复调用 ASR', async () => {
    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();
    expect(calls).toBe(1);

    expect(context.transcriptionQueue.enqueue(id)).toBe(true);
    await context.waitForIdle();

    expect(calls).toBe(1);
    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('transcribed');
    expect(await context.db.transcript.count()).toBe(1);
  });
});