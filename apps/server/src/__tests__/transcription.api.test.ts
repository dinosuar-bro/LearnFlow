import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AsrProviderError,
  type AsrProvider,
  type AsrTranscription,
} from '../providers/asr/index.js';
import { createTranscriptRepository } from '../repositories/transcript.repository.js';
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
    expect(detail.body.data.status).toBe('ready');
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

    try {
      expect(context.transcriptionQueue.getStats().running).toBe(1);
      await vi.waitFor(
        () => {
          expect(calls).toBe(1);
        },
        { timeout: 5_000, interval: 25 },
      );
    } finally {
      // 断言失败也必须释放门闩，否则后续用例的 beforeEach 会卡在 waitForIdle，
      // 被 Vitest 默认 10s hookTimeout 逐个判失败，掩盖真正的首个失败。
      release();
    }

    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
  });

  it('不可重试错误直接标记 failed，不写转写', async () => {
    handler = async () => {
      throw new AsrProviderError('请求不合法', { kind: 'client', retryable: false, status: 400 });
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
    expect(calls).toBe(1);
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
    expect(detail.body.data.status).toBe('ready');
    expect(await context.db.transcript.count()).toBe(1);
  });
});

describe('自动重试', () => {
  it('两次可重试错误后成功，retryCount 落库', async () => {
    handler = async () => {
      if (calls < 3) {
        throw new AsrProviderError('网络抖动', { kind: 'network', retryable: true });
      }
      return FIXTURE;
    };

    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
    expect(detail.body.data.retryCount).toBe(2);
    expect(calls).toBe(3);
    expect(await context.db.transcript.count()).toBe(1);
    expect(await context.db.transcriptSegment.count()).toBe(2);
  });

  it('重试 3 次仍失败后进入 failed', async () => {
    handler = async () => {
      throw new AsrProviderError('持续超时', { kind: 'timeout', retryable: true });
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
    expect(detail.body.data.retryCount).toBe(3);
    expect(calls).toBe(4);
    expect(await context.db.transcript.count()).toBe(0);
  });

  it('AC-04：ASR 502 自动重试 3 次后进入 failed', async () => {
    handler = async () => {
      throw new AsrProviderError('上游 502', { kind: 'server', retryable: true, status: 502 });
    };

    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('failed');
    expect(detail.body.data.retryCount).toBe(3);
    expect(calls).toBe(4);
  });

  it('分段不合法的结果不写库，直接 failed', async () => {
    handler = async () => ({
      ...FIXTURE,
      segments: [{ startMs: 1_000, endMs: 500, text: '倒序分段', confidence: null }],
    });

    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('failed');
    expect(detail.body.data.errorCode).toBe('PROCESSING_FAILED');
    expect(detail.body.data.errorMessage).toContain('结束时间必须大于开始时间');
    expect(calls).toBe(1);
    expect(await context.db.transcript.count()).toBe(0);
  });
});

describe('POST /api/v1/recordings/:id/retry', () => {
  async function createFailedRecording(): Promise<string> {
    handler = async () => {
      throw new AsrProviderError('不可重试', { kind: 'client', retryable: false });
    };
    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();
    expect(calls).toBe(1);
    return id;
  }

  it('失败后可手动重试成功并重置 retryCount', async () => {
    const id = await createFailedRecording();
    handler = async () => FIXTURE;

    const retry = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .expect(202);
    expect(retry.body.data.status).toBe('transcribing');
    expect(retry.body.data.retryCount).toBe(0);
    expect(retry.body.data.errorCode).toBeNull();

    await context.waitForIdle();
    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
    expect(detail.body.data.retryCount).toBe(0);
    expect(calls).toBe(2);
    expect(await context.db.transcript.count()).toBe(1);
  });

  it('自动重试耗尽后手动重试会重置 retryCount', async () => {
    handler = async () => {
      throw new AsrProviderError('持续超时', { kind: 'timeout', retryable: true });
    };
    const created = await upload().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();
    expect(calls).toBe(4);
    const failed = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(failed.body.data.retryCount).toBe(3);

    handler = async () => FIXTURE;
    await request(context.app).post(`/api/v1/recordings/${id}/retry`).expect(202);
    await context.waitForIdle();

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
    expect(detail.body.data.retryCount).toBe(0);
    expect(calls).toBe(5);
  });

  it('手动重试覆盖旧转写，只保留一套分段', async () => {
    const id = await createFailedRecording();
    await createTranscriptRepository(context.db).createWithSegments({
      recordingId: id,
      fullText: '旧转写',
      language: 'zh-CN',
      asrProvider: 'old',
      segments: [{ seqNo: 0, startMs: 0, endMs: 500, text: '旧分段' }],
    });
    handler = async () => FIXTURE;

    await request(context.app).post(`/api/v1/recordings/${id}/retry`).expect(202);
    await context.waitForIdle();

    const transcript = await context.db.transcript.findUnique({
      where: { recordingId: id },
      include: { segments: true },
    });
    expect(await context.db.transcript.count()).toBe(1);
    expect(transcript?.fullText).toBe(FIXTURE.text);
    expect(transcript?.asrProvider).toBe('fake');
    expect(transcript?.segments).toHaveLength(2);
  });

  it('并发两次重试只执行一次，另一个返回 409', async () => {
    const id = await createFailedRecording();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    handler = async () => {
      await gate;
      return FIXTURE;
    };

    const responses = await Promise.all([
      request(context.app).post(`/api/v1/recordings/${id}/retry`),
      request(context.app).post(`/api/v1/recordings/${id}/retry`),
    ]);
    try {
      expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);
    } finally {
      release();
    }

    await context.waitForIdle();
    expect(calls).toBe(2);
    expect(await context.db.transcript.count()).toBe(1);
    const detail = await request(context.app)
      .get(`/api/v1/recordings/${id}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
  });

  it('非 failed 状态返回 409，录音不存在返回 404', async () => {
    const response = await upload().expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();

    const conflict = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .expect(409);
    expect(conflict.body.error.code).toBe('CONFLICT');

    const missing = await request(context.app)
      .post('/api/v1/recordings/01a25001-0000-7000-8000-000000000000/retry')
      .expect(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });
});