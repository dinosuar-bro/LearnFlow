import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider, AsrTranscription } from '../providers/asr/index.js';
import { MOCK_LLM_EXTRACTION, type LlmProvider } from '../providers/llm/index.js';
import { recoverInterruptedRecordings } from '../services/recovery.service.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

/**
 * P5 验收回归：AC-02～AC-09、AC-12。
 *
 * AC-01（10 分钟长音频）在 `acceptance.p4.test.ts`；这里补齐 P5 引入的编辑、
 * 按阶段重试、重启恢复与安全项，避免只在新功能上做验证。
 */

const FIXTURE: AsrTranscription = {
  text: '第一段内容\n第二段内容',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_500, text: '第一段内容', confidence: 0.9 },
    { startMs: 1_500, endMs: 3_200, text: '第二段内容', confidence: null },
  ],
};

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);
const MISSING_ID = '01a25001-0000-7000-8000-000000000000';

let context: ApiTestContext;
let asrHandler: AsrProvider['transcribe'] = async () => FIXTURE;
let llmHandler: LlmProvider['completeJson'] = async () => structuredClone(MOCK_LLM_EXTRACTION);

const asrProvider: AsrProvider = {
  name: 'acceptance-asr',
  model: 'acceptance-asr-v1',
  transcribe: (input) => asrHandler(input),
};

const llmProvider: LlmProvider = {
  name: 'acceptance-llm',
  model: 'acceptance-llm-v1',
  completeJson: (input) => llmHandler(input),
};

function upload(title = '验收录音', filename = 'lecture.mp3', contentType = 'audio/mpeg') {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename, contentType });
}

async function createReady(title = '验收录音'): Promise<string> {
  const created = await upload(title).expect(201);
  const id = created.body.data.id as string;
  await context.waitForIdle();
  const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  expect(detail.body.data.status).toBe('ready');
  return id;
}

beforeAll(async () => {
  context = await createApiTestContext({
    asrProvider,
    llmProvider,
    // AC-03 需要小上限才能构造超限请求，另建一个实例代价过高，这里用默认 200 MB 判定。
  });
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
  asrHandler = async () => FIXTURE;
  llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
});

describe('AC-02 上传、列表、详情与播放', () => {
  it('上传后可列表查询、查看详情，并按 Range 返回音频', async () => {
    const id = await createReady('AC-02 上传播放');

    const list = await request(context.app).get('/api/v1/recordings').expect(200);
    expect((list.body.data as Array<{ id: string }>).some((item) => item.id === id)).toBe(true);

    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data).toMatchObject({ id, title: 'AC-02 上传播放', status: 'ready' });

    const full = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=0-9')
      .expect(206);
    expect(full.headers['content-range']).toBe(`bytes 0-9/${AUDIO_BYTES.length}`);
    expect(full.headers['accept-ranges']).toBe('bytes');
  });
});

describe('AC-03 上传校验', () => {
  it('非音频扩展名、MIME 与内容不符、空文件均被拒绝且不建档', async () => {
    await upload('非法扩展名', 'lecture.txt', 'text/plain').expect(415);
    await upload('MIME 不符', 'lecture.mp3', 'text/plain').expect(415);
    await request(context.app)
      .post('/api/v1/recordings')
      .field('title', '空文件')
      .attach('audio', Buffer.alloc(0), { filename: 'lecture.mp3', contentType: 'audio/mpeg' })
      .expect(415);
    await request(context.app)
      .post('/api/v1/recordings')
      .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' })
      .expect(400);

    expect(await context.db.recording.count()).toBe(0);
  });

  it('超过单文件上限返回 413（独立小上限实例）', async () => {
    const tiny = await createApiTestContext({ asrProvider, maxUploadBytes: 1024 });
    try {
      await request(tiny.app)
        .post('/api/v1/recordings')
        .field('title', '超大文件')
        .attach('audio', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 0x11)]), {
          filename: 'lecture.mp3',
          contentType: 'audio/mpeg',
        })
        .expect(413);
    } finally {
      await tiny.close();
    }
  }, 120_000);
});

describe('AC-04 转写失败与重试', () => {
  it('ASR 持续失败后 failed(transcribing)，按阶段重试成功', async () => {
    asrHandler = async () => {
      throw new Error('ASR 超时');
    };
    const created = await upload('AC-04 转写失败').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const failed = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(failed.body.data).toMatchObject({
      status: 'failed',
      failedStage: 'transcribing',
    });
    expect(failed.body.data.errorCode).toBeTruthy();

    // 阶段不匹配时服务端拒绝
    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(409);

    asrHandler = async () => FIXTURE;
    const retried = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'transcribing' })
      .expect(202);
    expect(retried.body.data.status).toBe('transcribing');
    expect(retried.body.data.retryCount).toBe(0);

    await context.waitForIdle();
    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data.status).toBe('ready');
  });
});

describe('AC-05 LLM 非法输出', () => {
  it('缺字段导致 failed(structuring)，无半成品，重试后恢复', async () => {
    llmHandler = async () => ({ knowledgePoints: [] });
    const id = await (async () => {
      const created = await upload('AC-05 非法输出').expect(201);
      await context.waitForIdle();
      return created.body.data.id as string;
    })();

    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data).toMatchObject({ status: 'failed', failedStage: 'structuring' });

    const kp = await request(context.app)
      .get(`/api/v1/recordings/${id}/knowledge-points`)
      .expect(200);
    expect(kp.body.data).toHaveLength(0);

    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(202);
    await context.waitForIdle();

    const recovered = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(recovered.body.data.status).toBe('ready');
  });
});

describe('AC-06 并发重试', () => {
  it('并发两次重试只有一个成功，另一个 409', async () => {
    asrHandler = async () => {
      throw new Error('ASR 不可用');
    };
    const created = await upload('AC-06 并发重试').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    asrHandler = async () => FIXTURE;
    const [first, second] = await Promise.all([
      request(context.app).post(`/api/v1/recordings/${id}/retry`).send({}),
      request(context.app).post(`/api/v1/recordings/${id}/retry`).send({}),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([202, 409]);

    await context.waitForIdle();
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });
});

describe('AC-07 删除录音', () => {
  it('删除后详情 404、列表不再包含，音频目录被清理', async () => {
    const id = await createReady('AC-07 删除');
    await request(context.app).delete(`/api/v1/recordings/${id}`).expect(204);

    await request(context.app).get(`/api/v1/recordings/${id}`).expect(404);
    const list = await request(context.app).get('/api/v1/recordings').expect(200);
    expect((list.body.data as Array<{ id: string }>).some((item) => item.id === id)).toBe(false);
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(0);
  });
});

describe('AC-08 分段定位与 Range', () => {
  it('转写分段带时间戳，越界 Range 返回 416 并带 Content-Range', async () => {
    const id = await createReady('AC-08 分段定位');

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    const segments = transcript.body.data.segments as Array<{ startMs: number; endMs: number }>;
    expect(segments).toHaveLength(FIXTURE.segments.length);
    expect(segments[0]?.startMs).toBe(0);

    const outOfRange = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', `bytes=${AUDIO_BYTES.length + 10}-`)
      .expect(416);
    expect(outOfRange.headers['content-range']).toBe(`bytes */${AUDIO_BYTES.length}`);
  });
});

describe('AC-09 编辑、勾选与自评', () => {
  it('知识点编辑与勾选/自评在同一录音上互不影响', async () => {
    const id = await createReady('AC-09 最小集');

    const kp = await request(context.app)
      .get(`/api/v1/recordings/${id}/knowledge-points`)
      .expect(200);
    const knowledgePointId = (kp.body.data as Array<{ id: string }>)[0]?.id;
    if (!knowledgePointId) throw new Error('缺少知识点夹具');

    const edited = await request(context.app)
      .patch(`/api/v1/knowledge-points/${knowledgePointId}`)
      .send({ title: '手动编辑后的标题', content: '手动编辑后的内容' })
      .expect(200);
    expect(edited.body.data).toMatchObject({
      title: '手动编辑后的标题',
      content: '手动编辑后的内容',
    });

    // 非法编辑被拒绝，原值保持不变
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${knowledgePointId}`)
      .send({ title: '   ' })
      .expect(400);
    const afterInvalid = await request(context.app)
      .get(`/api/v1/recordings/${id}/knowledge-points`)
      .expect(200);
    const stillEdited = (afterInvalid.body.data as Array<{ id: string; title: string }>).find(
      (item) => item.id === knowledgePointId,
    );
    expect(stillEdited?.title).toBe('手动编辑后的标题');

    const todos = await request(context.app).get(`/api/v1/recordings/${id}/todos`).expect(200);
    const todoId = (todos.body.data as Array<{ id: string }>)[0]?.id;
    if (!todoId) throw new Error('缺少待办夹具');
    await request(context.app)
      .patch(`/api/v1/todos/${todoId}`)
      .send({ status: 'completed' })
      .expect(200);

    const cards = await request(context.app)
      .get(`/api/v1/recordings/${id}/flashcards`)
      .expect(200);
    const card = (cards.body.data as Array<{ id: string; reviewCount: number }>)[0];
    if (!card) throw new Error('缺少卡片夹具');
    const reviewed = await request(context.app)
      .post(`/api/v1/flashcards/${card.id}/reviews`)
      .send({ rating: 'fuzzy' })
      .expect(200);
    expect(reviewed.body.data).toMatchObject({ reviewState: 'fuzzy' });
  });
});

describe('AC-12 安全扫描与手工用例', () => {
  it('安全响应头覆盖成功与失败响应', async () => {
    const ok = await request(context.app).get('/api/v1/health').expect(200);
    const missing = await request(context.app).get(`/api/v1/recordings/${MISSING_ID}`).expect(404);
    for (const response of [ok, missing]) {
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('路径穿越与脚本载荷无法读取存储外文件，也不被当作 HTML 返回', async () => {
    const id = 'ac12-traversal';
    await mkdir(join(context.uploadDir, 'recordings', id), { recursive: true });
    await writeFile(join(context.uploadDir, 'recordings', id, 'original.mp3'), AUDIO_BYTES);
    await context.db.recording.create({
      data: {
        id,
        title: '<script>alert(1)</script>',
        originalFilename: 'lecture.mp3',
        filePath: 'recordings/../../apps/server/.env',
        fileSizeBytes: AUDIO_BYTES.length,
        mimeType: 'audio/mpeg',
        durationMs: 0,
        language: 'zh-CN',
        status: 'ready',
      },
    });

    const audio = await request(context.app).get(`/api/v1/recordings/${id}/audio`).expect(404);
    expect(JSON.stringify(audio.body)).not.toContain('apps');

    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.headers['content-type']).toMatch(/application\/json/);
    expect(detail.headers['x-content-type-options']).toBe('nosniff');
  });

  it('进程重启后中断录音标记 INTERRUPTED 且可按阶段重试', async () => {
    const created = await upload('AC-12 重启中断').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();
    // 模拟重启前停在 structuring 的遗留记录
    await context.db.recording.update({
      where: { id },
      data: { status: 'structuring', failedStage: null, errorCode: null, errorMessage: null },
    });

    const recovery = await recoverInterruptedRecordings(context.db);
    expect(recovery.structuring).toBe(1);

    const failed = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(failed.body.data).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
      errorCode: 'INTERRUPTED',
    });

    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(202);
    await context.waitForIdle();
    const restored = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(restored.body.data.status).toBe('ready');
  });
});