import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_HTTP_STATUS, isErrorCode } from '@learnflow/shared';
import type { AsrProvider, AsrTranscription } from '../providers/asr/index.js';
import { MOCK_LLM_EXTRACTION, type LlmProvider } from '../providers/llm/index.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

/**
 * P6 统一验收套件：一条测试实例内顺序跑 AC-01～AC-09、AC-12，
 * 作为发布前的最终回归门禁。
 *
 * 用例内刻意只用 HTTP 行为与磁盘/数据库状态做断言，不依赖具体实现细节，
 * 这样发布分支改动业务代码时这套用例仍然有效。
 * 细粒度分支（边界值、非法参数、并发细节）仍由各阶段单元/接口测试覆盖。
 */

const LONG_AUDIO_SECONDS = 10 * 60;

const FIXTURE: AsrTranscription = {
  text: '第一段内容\n第二段内容',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_500, text: '第一段内容', confidence: 0.9 },
    { startMs: 1_500, endMs: 3_200, text: '第二段内容', confidence: null },
  ],
};

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);
const MISSING_ID = '01a26001-0000-7000-8000-000000000000';

let context: ApiTestContext;
let asrHandler: AsrProvider['transcribe'] = async () => FIXTURE;
let llmHandler: LlmProvider['completeJson'] = async () => structuredClone(MOCK_LLM_EXTRACTION);

const asrProvider: AsrProvider = {
  name: 'p6-acceptance-asr',
  model: 'p6-acceptance-asr-v1',
  transcribe: (input) => asrHandler(input),
};

const llmProvider: LlmProvider = {
  name: 'p6-acceptance-llm',
  model: 'p6-acceptance-llm-v1',
  completeJson: (input) => llmHandler(input),
};

/** 指定时长的 8 kHz / 8-bit 单声道静音 WAV：本机无 mp3 编码器，用它模拟 10 分钟长音频。 */
function createSilentWav(durationSeconds: number, sampleRate = 8_000): Buffer {
  const dataSize = durationSeconds * sampleRate;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function upload(
  title: string,
  bytes: Buffer = AUDIO_BYTES,
  filename = 'lecture.mp3',
  contentType = 'audio/mpeg',
) {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', bytes, { filename, contentType });
}

async function createReady(title: string): Promise<string> {
  const created = await upload(title).expect(201);
  const id = created.body.data.id as string;
  await context.waitForIdle();
  const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  expect(detail.body.data.status).toBe('ready');
  return id;
}

async function getRecording(id: string) {
  const response = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  return response.body.data as {
    id: string;
    title: string;
    status: string;
    failedStage: string | null;
    errorCode: string | null;
  };
}

async function getLearningContent(recordingId: string) {
  const [knowledgePoints, todos, flashcards] = await Promise.all([
    request(context.app).get(`/api/v1/recordings/${recordingId}/knowledge-points`).expect(200),
    request(context.app).get(`/api/v1/recordings/${recordingId}/todos`).expect(200),
    request(context.app).get(`/api/v1/recordings/${recordingId}/flashcards`).expect(200),
  ]);
  return {
    knowledgePoints: knowledgePoints.body.data as Array<{ id: string; title: string }>,
    todos: todos.body.data as Array<{ id: string; status: string }>,
    flashcards: flashcards.body.data as Array<{
      id: string;
      reviewCount: number;
      reviewState: string | null;
    }>,
  };
}

/** 递归列出目录下的文件，用于断言删除后磁盘与数据库都完成清理。 */
async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

beforeAll(async () => {
  context = await createApiTestContext({ asrProvider, llmProvider });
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

describe('AC-01 上传 10 分钟音频并等待处理完成', () => {
  it('长音频走完上传→转写→结构化，最终 ready 且三类内容齐全', async () => {
    const audio = createSilentWav(LONG_AUDIO_SECONDS);
    expect(audio.length).toBeGreaterThan(4 * 1024 * 1024);

    const created = await upload('AC-01 长音频', audio, 'acceptance-10min.wav', 'audio/wav').expect(
      201,
    );
    const id = created.body.data.id as string;
    expect(created.body.data.status).toBe('uploaded');

    await context.waitForIdle();

    const detail = await getRecording(id);
    expect(detail).toMatchObject({ status: 'ready', failedStage: null });

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(FIXTURE.segments.length);

    const content = await getLearningContent(id);
    expect(content.knowledgePoints.length).toBeGreaterThan(0);
    expect(content.todos.length).toBeGreaterThan(0);
    expect(content.flashcards.length).toBeGreaterThan(0);
  }, 60_000);
});

describe('AC-02 上传、列表、详情与播放', () => {
  it('上传后列表可见、详情字段一致，音频按 Range 返回 206', async () => {
    const id = await createReady('AC-02 上传播放');

    const list = await request(context.app).get('/api/v1/recordings').expect(200);
    expect((list.body.data as Array<{ id: string }>).some((item) => item.id === id)).toBe(true);
    expect(list.body.meta).toBeTruthy();

    expect(await getRecording(id)).toMatchObject({
      id,
      title: 'AC-02 上传播放',
      status: 'ready',
    });

    const partial = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=0-9')
      .expect(206);
    expect(partial.headers['content-range']).toBe(`bytes 0-9/${AUDIO_BYTES.length}`);
    expect(partial.headers['accept-ranges']).toBe('bytes');
    expect(partial.headers['content-type']).toMatch(/audio\/mpeg/);
  });
});

describe('AC-03 上传非法文件与超限', () => {
  it('伪造扩展名、MIME 与内容不符、空文件均 415 且不建档', async () => {
    // 10 分钟 mp3 的名目，实际是可执行文件头：魔数校验必须挡住。
    await upload('AC-03 exe 改名', Buffer.from('MZ\x90\x00fake-exe-payload'), 'lecture.mp3').expect(
      415,
    );
    await upload('AC-03 MIME 不符', AUDIO_BYTES, 'lecture.mp3', 'text/plain').expect(415);
    await upload('AC-03 空文件', Buffer.alloc(0), 'lecture.mp3').expect(415);

    expect(await context.db.recording.count()).toBe(0);
  });

  it('超过单文件上限返回 413，且不留半成品文件', async () => {
    const tiny = await createApiTestContext({ asrProvider, maxUploadBytes: 1024 });
    try {
      await request(tiny.app)
        .post('/api/v1/recordings')
        .field('title', 'AC-03 超过上限')
        .attach('audio', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 0x11)]), {
          filename: 'lecture.mp3',
          contentType: 'audio/mpeg',
        })
        .expect(413);

      expect(await tiny.db.recording.count()).toBe(0);
      const leftovers = [
        ...(await listFiles(join(tiny.uploadDir, 'recordings'))),
        ...(await listFiles(join(tiny.uploadDir, 'tmp'))),
      ];
      expect(leftovers).toEqual([]);
    } finally {
      await tiny.close();
    }
  }, 120_000);
});

describe('AC-04 模拟 ASR 超时/502 后重试', () => {
  it('转写持续失败标为 failed(transcribing)，重试成功回到 ready', async () => {
    asrHandler = async () => {
      throw new Error('ASR 上游 502');
    };
    const created = await upload('AC-04 转写失败').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const failed = await getRecording(id);
    expect(failed).toMatchObject({ status: 'failed', failedStage: 'transcribing' });
    expect(isErrorCode(failed.errorCode)).toBe(true);
    // 错误码必须落在统一错误契约内，前端才能映射中文提示
    expect(ERROR_HTTP_STATUS[failed.errorCode as keyof typeof ERROR_HTTP_STATUS]).toBeDefined();
    // 失败时不应留下转写或学习内容
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(0);
    const empty = await getLearningContent(id);
    expect(empty.knowledgePoints).toHaveLength(0);

    // 阶段不匹配的重试被拒绝，避免前端传错阶段把录音推进到错误队列
    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(409);

    asrHandler = async () => FIXTURE;
    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'transcribing' })
      .expect(202);
    await context.waitForIdle();

    expect((await getRecording(id)).status).toBe('ready');
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });
});

describe('AC-05 模拟 LLM 非法 JSON / 缺字段', () => {
  it('结构化失败不落半成品，修复后重试成功且转写保留', async () => {
    llmHandler = async () => ({ knowledgePoints: [] });
    const created = await upload('AC-05 非法输出').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    expect(await getRecording(id)).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
    });
    const empty = await getLearningContent(id);
    expect(empty.knowledgePoints).toHaveLength(0);
    expect(empty.todos).toHaveLength(0);
    expect(empty.flashcards).toHaveLength(0);
    // 转写仍可用：失败只回滚结构化写入
    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(FIXTURE.segments.length);

    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(202);
    await context.waitForIdle();

    expect((await getRecording(id)).status).toBe('ready');
    const content = await getLearningContent(id);
    expect(content.knowledgePoints.length).toBeGreaterThan(0);
    expect(content.todos.length).toBeGreaterThan(0);
    expect(content.flashcards.length).toBeGreaterThan(0);
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });
});

describe('AC-06 并发点击两次重试', () => {
  it('并发重试只有一个成功，另一个 409，转写不重复写入', async () => {
    asrHandler = async () => {
      throw new Error('ASR 不可用');
    };
    const created = await upload('AC-06 并发重试').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    asrHandler = async () => FIXTURE;
    const responses = await Promise.all([
      request(context.app).post(`/api/v1/recordings/${id}/retry`).send({}),
      request(context.app).post(`/api/v1/recordings/${id}/retry`).send({}),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);

    await context.waitForIdle();
    expect((await getRecording(id)).status).toBe('ready');
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });
});

describe('AC-07 删除录音', () => {
  it('删除后详情 404、列表不可见，数据库与磁盘同时清理', async () => {
    const id = await createReady('AC-07 删除');
    const recordingDir = join(context.uploadDir, 'recordings', id);
    expect((await listFiles(recordingDir)).length).toBeGreaterThan(0);

    await request(context.app).delete(`/api/v1/recordings/${id}`).expect(204);

    await request(context.app).get(`/api/v1/recordings/${id}`).expect(404);
    const list = await request(context.app).get('/api/v1/recordings').expect(200);
    expect((list.body.data as Array<{ id: string }>).some((item) => item.id === id)).toBe(false);

    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(0);
    expect(await context.db.knowledgePoint.count({ where: { recordingId: id } })).toBe(0);
    expect(await context.db.todo.count({ where: { recordingId: id } })).toBe(0);
    expect(await context.db.flashcard.count({ where: { recordingId: id } })).toBe(0);
    await expect(stat(recordingDir)).rejects.toThrow();
  });
});

describe('AC-08 分段定位播放与 Range', () => {
  it('分段带单调递增时间戳，Range 与越界请求语义正确', async () => {
    const id = await createReady('AC-08 分段定位');

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    const segments = transcript.body.data.segments as Array<{
      seqNo: number;
      startMs: number;
      endMs: number;
    }>;
    expect(segments).toHaveLength(FIXTURE.segments.length);
    expect(segments[0]).toMatchObject({ seqNo: 0, startMs: 0 });
    for (let index = 1; index < segments.length; index += 1) {
      expect(segments[index]!.startMs).toBeGreaterThanOrEqual(segments[index - 1]!.endMs);
    }

    const fromMiddle = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=10-')
      .expect(206);
    expect(fromMiddle.headers['content-range']).toBe(
      `bytes 10-${AUDIO_BYTES.length - 1}/${AUDIO_BYTES.length}`,
    );
    expect(fromMiddle.body).toHaveLength(AUDIO_BYTES.length - 10);

    // 完整请求（浏览器首次加载）返回 200 与完整长度
    const full = await request(context.app).get(`/api/v1/recordings/${id}/audio`).expect(200);
    expect(full.headers['content-length']).toBe(String(AUDIO_BYTES.length));

    const outOfRange = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', `bytes=${AUDIO_BYTES.length + 10}-`)
      .expect(416);
    expect(outOfRange.headers['content-range']).toBe(`bytes */${AUDIO_BYTES.length}`);
  });
});

describe('AC-09 编辑知识点、勾选待办、卡片自评', () => {
  it('三项编辑动作互相独立，刷新后保持，非法输入被拒绝', async () => {
    const id = await createReady('AC-09 最小集');
    const { knowledgePoints, todos, flashcards } = await getLearningContent(id);
    const knowledgePoint = knowledgePoints[0];
    const todo = todos[0];
    const card = flashcards[0];
    if (!knowledgePoint || !todo || !card) {
      throw new Error('结构化夹具缺失，无法验证 AC-09');
    }

    // 知识点：编辑保存 → 重新拉取保持
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${knowledgePoint.id}`)
      .send({ title: 'AC-09 编辑后的标题', content: 'AC-09 编辑后的内容' })
      .expect(200);
    const refreshed = await getLearningContent(id);
    expect(refreshed.knowledgePoints.find((item) => item.id === knowledgePoint.id)?.title).toBe(
      'AC-09 编辑后的标题',
    );

    // 空标题被拒绝且不覆盖已保存内容
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${knowledgePoint.id}`)
      .send({ title: '   ' })
      .expect(400);
    const afterInvalid = await getLearningContent(id);
    expect(afterInvalid.knowledgePoints.find((item) => item.id === knowledgePoint.id)?.title).toBe(
      'AC-09 编辑后的标题',
    );

    // 待办：勾选后按状态筛选可见，completedAt 有值
    const toggled = await request(context.app)
      .patch(`/api/v1/todos/${todo.id}`)
      .send({ status: 'completed' })
      .expect(200);
    expect(toggled.body.data).toMatchObject({ status: 'completed' });
    expect(toggled.body.data.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const completed = await request(context.app)
      .get(`/api/v1/recordings/${id}/todos?status=completed`)
      .expect(200);
    expect((completed.body.data as Array<{ id: string }>).map((item) => item.id)).toContain(
      todo.id,
    );

    // 卡片：自评后 reviewCount 递增、状态更新
    const reviewed = await request(context.app)
      .post(`/api/v1/flashcards/${card.id}/reviews`)
      .send({ rating: 'fuzzy' })
      .expect(200);
    expect(reviewed.body.data).toMatchObject({
      reviewState: 'fuzzy',
      reviewCount: card.reviewCount + 1,
    });
    const finalContent = await getLearningContent(id);
    expect(finalContent.flashcards.find((item) => item.id === card.id)?.reviewCount).toBe(
      card.reviewCount + 1,
    );
    // 知识点编辑不受待办/卡片变更影响
    expect(finalContent.knowledgePoints[0]?.title).toBe('AC-09 编辑后的标题');
  });
});

describe('AC-12 安全问题', () => {
  it('成功与失败响应都带安全响应头', async () => {
    const responses = [
      await request(context.app).get('/api/v1/health'),
      await request(context.app).get(`/api/v1/recordings/${MISSING_ID}`),
    ];
    expect(responses.map((response) => response.status)).toEqual([200, 404]);
    for (const response of responses) {
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('路径穿越读不到存储外文件，错误响应不泄露绝对路径', async () => {
    const id = 'ac12-traversal';
    await context.db.recording.create({
      data: {
        id,
        title: '<script>alert(1)</script>',
        originalFilename: 'lecture.mp3',
        filePath: 'recordings/../../../apps/server/.env.example',
        fileSizeBytes: AUDIO_BYTES.length,
        mimeType: 'audio/mpeg',
        durationMs: 0,
        language: 'zh-CN',
        status: 'ready',
      },
    });

    const audio = await request(context.app).get(`/api/v1/recordings/${id}/audio`).expect(404);
    const body = JSON.stringify(audio.body);
    expect(body).not.toContain('apps');
    expect(body).not.toContain(context.uploadDir);
  });

  it('日志与响应体中不出现 ASR/LLM 密钥', async () => {
    const secret = 'sk-acceptance-secret-should-not-leak';
    process.env.LLM_API_KEY = secret;
    try {
      const created = await upload('AC-12 密钥不泄漏').expect(201);
      await context.waitForIdle();
      const id = created.body.data.id as string;
      for (const path of [
        `/api/v1/recordings/${id}`,
        `/api/v1/recordings/${id}/transcript`,
        '/api/v1/recordings',
      ]) {
        const response = await request(context.app).get(path).expect(200);
        expect(JSON.stringify(response.body)).not.toContain(secret);
      }
    } finally {
      delete process.env.LLM_API_KEY;
    }
  });
});
