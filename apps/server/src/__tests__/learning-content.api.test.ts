import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AsrProviderError,
  type AsrProvider,
  type AsrTranscription,
} from '../providers/asr/index.js';
import {
  MOCK_LLM_EXTRACTION,
  type LlmProvider,
} from '../providers/llm/index.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);
const MISSING_ID = '01a25001-0000-7000-8000-000000000000';

const FIXTURE: AsrTranscription = {
  text: '第一段内容\n第二段内容',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_500, text: '第一段内容', confidence: 0.9 },
    { startMs: 1_500, endMs: 3_200, text: '第二段内容', confidence: null },
  ],
};

let context: ApiTestContext;
let asrHandler: AsrProvider['transcribe'] = async () => FIXTURE;
let llmHandler: LlmProvider['completeJson'] = async () => structuredClone(MOCK_LLM_EXTRACTION);

const asrProvider: AsrProvider = {
  name: 'fake-asr',
  model: 'fake-asr-v1',
  transcribe: (input) => asrHandler(input),
};

const llmProvider: LlmProvider = {
  name: 'fake-llm',
  model: 'fake-llm-v1',
  completeJson: (input) => llmHandler(input),
};

function upload(title = '学习内容 API 测试') {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' });
}

async function createReadyRecording(title?: string): Promise<string> {
  const response = await upload(title).expect(201);
  const id = response.body.data.id as string;
  await context.waitForIdle();
  const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  expect(detail.body.data.status).toBe('ready');
  return id;
}

async function getList(path: string): Promise<unknown[]> {
  const response = await request(context.app).get(path).expect(200);
  return response.body.data as unknown[];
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

describe('学习内容嵌套读取', () => {
  it('ready 录音返回三类内容，字段为 camelCase 且不暴露内部路径', async () => {
    const id = await createReadyRecording();

    const knowledgePoints = (await getList(
      `/api/v1/recordings/${id}/knowledge-points`,
    )) as Array<Record<string, unknown>>;
    expect(knowledgePoints).toHaveLength(MOCK_LLM_EXTRACTION.knowledgePoints.length);
    expect(knowledgePoints[0]).toMatchObject({
      recordingId: id,
      title: MOCK_LLM_EXTRACTION.knowledgePoints[0].title,
      sortOrder: 0,
    });
    expect(knowledgePoints[0]?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const todos = (await getList(`/api/v1/recordings/${id}/todos`)) as Array<
      Record<string, unknown>
    >;
    expect(todos).toHaveLength(MOCK_LLM_EXTRACTION.todos.length);
    expect(todos[0]).toMatchObject({
      recordingId: id,
      title: MOCK_LLM_EXTRACTION.todos[0].title,
      status: 'pending',
      completedAt: null,
    });

    const flashcards = (await getList(`/api/v1/recordings/${id}/flashcards`)) as Array<
      Record<string, unknown>
    >;
    expect(flashcards).toHaveLength(MOCK_LLM_EXTRACTION.flashcards.length);
    expect(flashcards[0]).toMatchObject({
      recordingId: id,
      front: MOCK_LLM_EXTRACTION.flashcards[0].front,
      reviewState: 'new',
      reviewCount: 0,
      lastReviewedAt: null,
    });

    const serialized = JSON.stringify({ knowledgePoints, todos, flashcards });
    expect(serialized).not.toContain('filePath');
    expect(serialized).not.toContain('fullText');
  });

  it('录音存在但尚无内容时返回空数组', async () => {
    const id = 'content-empty-recording';
    await context.db.recording.create({
      data: {
        id,
        title: '还没有内容',
        originalFilename: 'pending.mp3',
        filePath: `recordings/${id}/original.mp3`,
        fileSizeBytes: 10,
        mimeType: 'audio/mpeg',
        durationMs: 0,
        language: 'zh-CN',
        status: 'uploaded',
      },
    });

    expect(await getList(`/api/v1/recordings/${id}/knowledge-points`)).toEqual([]);
    expect(await getList(`/api/v1/recordings/${id}/todos`)).toEqual([]);
    expect(await getList(`/api/v1/recordings/${id}/flashcards`)).toEqual([]);
  });

  it('录音不存在时三个列表都返回 404', async () => {
    for (const path of ['knowledge-points', 'todos', 'flashcards']) {
      const response = await request(context.app)
        .get(`/api/v1/recordings/${MISSING_ID}/${path}`)
        .expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('非法筛选值返回 400，合法筛选值生效', async () => {
    const id = await createReadyRecording();

    await request(context.app).get(`/api/v1/recordings/${id}/todos?status=done`).expect(400);
    await request(context.app)
      .get(`/api/v1/recordings/${id}/flashcards?reviewState=mastered`)
      .expect(400);

    expect(await getList(`/api/v1/recordings/${id}/todos?status=pending`)).toHaveLength(
      MOCK_LLM_EXTRACTION.todos.length,
    );
    expect(await getList(`/api/v1/recordings/${id}/flashcards?reviewState=new`)).toHaveLength(
      MOCK_LLM_EXTRACTION.flashcards.length,
    );
  });
});

describe('PATCH /api/v1/todos/:id', () => {
  it('勾选后 completedAt 落库，筛选与重复提交保持幂等', async () => {
    const recordingId = await createReadyRecording();
    const todos = (await getList(`/api/v1/recordings/${recordingId}/todos`)) as Array<{
      id: string;
    }>;
    const todoId = todos[0]?.id;
    if (!todoId) {
      throw new Error('缺少待办夹具');
    }

    const completed = await request(context.app)
      .patch(`/api/v1/todos/${todoId}`)
      .send({ status: 'completed' })
      .expect(200);
    expect(completed.body.data.status).toBe('completed');
    expect(completed.body.data.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const repeat = await request(context.app)
      .patch(`/api/v1/todos/${todoId}`)
      .send({ status: 'completed' })
      .expect(200);
    expect(repeat.body.data.completedAt).toBe(completed.body.data.completedAt);

    expect(await getList(`/api/v1/recordings/${recordingId}/todos?status=completed`)).toHaveLength(
      1,
    );
    expect(await getList(`/api/v1/recordings/${recordingId}/todos?status=pending`)).toHaveLength(
      MOCK_LLM_EXTRACTION.todos.length - 1,
    );

    const pendingAgain = await request(context.app)
      .patch(`/api/v1/todos/${todoId}`)
      .send({ status: 'pending' })
      .expect(200);
    expect(pendingAgain.body.data.status).toBe('pending');
    expect(pendingAgain.body.data.completedAt).toBeNull();
  });

  it('非法状态、缺失字段与不存在的待办分别返回 400/404', async () => {
    const recordingId = await createReadyRecording();
    const todos = (await getList(`/api/v1/recordings/${recordingId}/todos`)) as Array<{
      id: string;
    }>;
    const todoId = todos[0]?.id;
    if (!todoId) {
      throw new Error('缺少待办夹具');
    }

    await request(context.app)
      .patch(`/api/v1/todos/${todoId}`)
      .send({ status: 'done' })
      .expect(400);
    await request(context.app).patch(`/api/v1/todos/${todoId}`).send({}).expect(400);
    await request(context.app)
      .patch(`/api/v1/todos/${MISSING_ID}`)
      .send({ status: 'completed' })
      .expect(404);
  });
});

describe('PATCH /api/v1/knowledge-points/:id', () => {
  async function firstKnowledgePointId(recordingId: string): Promise<string> {
    const items = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
    }>;
    const id = items[0]?.id;
    if (!id) {
      throw new Error('缺少知识点夹具');
    }
    return id;
  }

  it('编辑标题与内容后列表与详情保持新值，标题首尾空白被裁剪', async () => {
    const recordingId = await createReadyRecording();
    const id = await firstKnowledgePointId(recordingId);

    const updated = await request(context.app)
      .patch(`/api/v1/knowledge-points/${id}`)
      .send({ title: '  新标题  ', content: '新内容第一行\n第二行' })
      .expect(200);

    expect(updated.body.data.id).toBe(id);
    expect(updated.body.data.title).toBe('新标题');
    expect(updated.body.data.content).toBe('新内容第一行\n第二行');

    const list = (await getList(
      `/api/v1/recordings/${recordingId}/knowledge-points`,
    )) as Array<{ id: string; title: string; content: string }>;
    const persisted = list.find((item) => item.id === id);
    expect(persisted?.title).toBe('新标题');
    expect(persisted?.content).toBe('新内容第一行\n第二行');
  });

  it('只提交一个字段时另一字段保持不变', async () => {
    const recordingId = await createReadyRecording();
    const id = await firstKnowledgePointId(recordingId);
    const before = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
      content: string;
    }>;
    const originalContent = before.find((item) => item.id === id)?.content;

    const updated = await request(context.app)
      .patch(`/api/v1/knowledge-points/${id}`)
      .send({ title: '仅改标题' })
      .expect(200);

    expect(updated.body.data.title).toBe('仅改标题');
    expect(updated.body.data.content).toBe(originalContent);
  });

  it('空值、纯空白、超长、空请求体与未知字段返回 400', async () => {
    const recordingId = await createReadyRecording();
    const id = await firstKnowledgePointId(recordingId);
    const patch = (body: unknown) =>
      request(context.app).patch(`/api/v1/knowledge-points/${id}`).send(body as object);

    await patch({}).expect(400);
    await patch({ title: '' }).expect(400);
    await patch({ title: '   ' }).expect(400);
    await patch({ content: '' }).expect(400);
    await patch({ title: null }).expect(400);
    await patch({ title: 'x'.repeat(201) }).expect(400);
    await patch({ content: 'x'.repeat(5001) }).expect(400);
    await patch({ sortOrder: 3 }).expect(400);

    const unchanged = (await getList(
      `/api/v1/recordings/${recordingId}/knowledge-points`,
    )) as Array<{ id: string; title: string }>;
    expect(unchanged.find((item) => item.id === id)?.title).toBe(
      MOCK_LLM_EXTRACTION.knowledgePoints[0]?.title,
    );
  });

  it('边界长度可保存，知识点不存在返回 404', async () => {
    const recordingId = await createReadyRecording();
    const id = await firstKnowledgePointId(recordingId);

    await request(context.app)
      .patch(`/api/v1/knowledge-points/${id}`)
      .send({ title: 'x'.repeat(200), content: 'y'.repeat(5000) })
      .expect(200);

    const missing = await request(context.app)
      .patch(`/api/v1/knowledge-points/${MISSING_ID}`)
      .send({ title: '不存在' })
      .expect(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });
});

describe('PATCH /api/v1/knowledge-points/:id/reorder', () => {
  type Item = { id: string; title: string; sortOrder: number };

  async function listItems(recordingId: string): Promise<Item[]> {
    return (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Item[];
  }

  it('上移与下移改变顺序并持久化，首末位边界保持幂等', async () => {
    const recordingId = await createReadyRecording();
    const before = await listItems(recordingId);
    const first = before[0];
    const second = before[1];
    if (!first || !second) throw new Error('缺少知识点夹具');

    const moved = await request(context.app)
      .patch(`/api/v1/knowledge-points/${second.id}/reorder`)
      .send({ direction: 'up' })
      .expect(200);
    const afterUp = moved.body.data as Item[];
    expect(afterUp[0]?.id).toBe(second.id);
    expect(afterUp[1]?.id).toBe(first.id);

    const persisted = await listItems(recordingId);
    expect(persisted.map((item) => item.id)).toEqual(afterUp.map((item) => item.id));
    expect(persisted.map((item) => item.sortOrder)).toEqual(persisted.map((_, index) => index));

    // 再下移回原位
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${second.id}/reorder`)
      .send({ direction: 'down' })
      .expect(200);
    expect((await listItems(recordingId)).map((item) => item.id)).toEqual(
      before.map((item) => item.id),
    );
  });

  it('第一条上移与最后一条下移不改变顺序', async () => {
    const recordingId = await createReadyRecording();
    const before = await listItems(recordingId);
    const first = before[0];
    const last = before[before.length - 1];
    if (!first || !last) throw new Error('缺少知识点夹具');

    const top = await request(context.app)
      .patch(`/api/v1/knowledge-points/${first.id}/reorder`)
      .send({ direction: 'up' })
      .expect(200);
    expect((top.body.data as Item[]).map((item) => item.id)).toEqual(before.map((i) => i.id));

    const bottom = await request(context.app)
      .patch(`/api/v1/knowledge-points/${last.id}/reorder`)
      .send({ direction: 'down' })
      .expect(200);
    expect((bottom.body.data as Item[]).map((item) => item.id)).toEqual(before.map((i) => i.id));
  });

  it('非法方向返回 400，知识点不存在返回 404', async () => {
    const recordingId = await createReadyRecording();
    const items = await listItems(recordingId);
    const id = items[0]?.id;
    if (!id) throw new Error('缺少知识点夹具');

    await request(context.app)
      .patch(`/api/v1/knowledge-points/${id}/reorder`)
      .send({ direction: 'left' })
      .expect(400);
    await request(context.app).patch(`/api/v1/knowledge-points/${id}/reorder`).send({}).expect(400);
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${MISSING_ID}/reorder`)
      .send({ direction: 'up' })
      .expect(404);
  });
});

describe('知识点并发冲突（乐观锁）', () => {
  it('expectedUpdatedAt 落后于当前值返回 409，且不覆盖已保存内容', async () => {
    const recordingId = await createReadyRecording();
    const items = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
      updatedAt: string;
    }>;
    const target = items[0];
    if (!target) throw new Error('缺少知识点夹具');

    const originalUpdatedAt = target.updatedAt;
    await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ title: '先保存的标题' })
      .expect(200);

    // 第二个标签页仍拿着旧版本号提交
    const conflict = await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ title: '后保存的标题', expectedUpdatedAt: originalUpdatedAt })
      .expect(409);
    expect(conflict.body.error.code).toBe('CONFLICT');

    const latest = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
      title: string;
    }>;
    expect(latest.find((item) => item.id === target.id)?.title).toBe('先保存的标题');
  });

  it('带上最新 updatedAt 可以正常保存；非法时间格式返回 400', async () => {
    const recordingId = await createReadyRecording();
    const items = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
      updatedAt: string;
    }>;
    const target = items[0];
    if (!target) throw new Error('缺少知识点夹具');

    await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ title: '第二次保存', expectedUpdatedAt: target.updatedAt })
      .expect(200);

    await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ title: '第三次', expectedUpdatedAt: 'not-a-date' })
      .expect(400);
  });

  it('编辑后记录 manuallyEditedAt', async () => {
    const recordingId = await createReadyRecording();
    const items = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
      manuallyEditedAt: string | null;
    }>;
    const target = items[0];
    if (!target) throw new Error('缺少知识点夹具');
    expect(target.manuallyEditedAt).toBeNull();

    const updated = await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ content: '手动改过的内容' })
      .expect(200);
    expect(updated.body.data.manuallyEditedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('POST /api/v1/recordings/:id/retry 覆盖保护', () => {
  it('存在手动编辑的知识点时结构化重试 409，force=true 后允许', async () => {
    const recordingId = await createReadyRecording();
    const items = (await getList(`/api/v1/recordings/${recordingId}/knowledge-points`)) as Array<{
      id: string;
    }>;
    const target = items[0];
    if (!target) throw new Error('缺少知识点夹具');

    await request(context.app)
      .patch(`/api/v1/knowledge-points/${target.id}`)
      .send({ title: '手动修改' })
      .expect(200);

    // 构造结构化失败状态
    await context.db.recording.update({
      where: { id: recordingId },
      data: { status: 'failed', failedStage: 'structuring', errorCode: 'LLM_FAILED' },
    });

    const blocked = await request(context.app)
      .post(`/api/v1/recordings/${recordingId}/retry`)
      .send({ stage: 'structuring' })
      .expect(409);
    expect(blocked.body.error.message).toContain('手动修改');

    const forced = await request(context.app)
      .post(`/api/v1/recordings/${recordingId}/retry`)
      .send({ stage: 'structuring', force: true })
      .expect(202);
    expect(forced.body.data.status).toBe('structuring');

    await context.waitForIdle();
    const detail = await request(context.app)
      .get(`/api/v1/recordings/${recordingId}`)
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
  });
});

describe('POST /api/v1/flashcards/:id/reviews', () => {
  it('自评递增 reviewCount 并更新状态与最近复习时间', async () => {
    const recordingId = await createReadyRecording();
    const flashcards = (await getList(
      `/api/v1/recordings/${recordingId}/flashcards`,
    )) as Array<{ id: string }>;
    const cardId = flashcards[0]?.id;
    if (!cardId) {
      throw new Error('缺少卡片夹具');
    }

    const first = await request(context.app)
      .post(`/api/v1/flashcards/${cardId}/reviews`)
      .send({ rating: 'known' })
      .expect(200);
    expect(first.body.data).toMatchObject({ reviewState: 'known', reviewCount: 1 });
    expect(first.body.data.lastReviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const second = await request(context.app)
      .post(`/api/v1/flashcards/${cardId}/reviews`)
      .send({ rating: 'fuzzy' })
      .expect(200);
    expect(second.body.data).toMatchObject({ reviewState: 'fuzzy', reviewCount: 2 });

    expect(
      await getList(`/api/v1/recordings/${recordingId}/flashcards?reviewState=fuzzy`),
    ).toHaveLength(1);
  });

  it('非法自评、`new` 与不存在的卡片分别返回 400/404', async () => {
    const recordingId = await createReadyRecording();
    const flashcards = (await getList(
      `/api/v1/recordings/${recordingId}/flashcards`,
    )) as Array<{ id: string }>;
    const cardId = flashcards[0]?.id;
    if (!cardId) {
      throw new Error('缺少卡片夹具');
    }

    await request(context.app)
      .post(`/api/v1/flashcards/${cardId}/reviews`)
      .send({ rating: 'new' })
      .expect(400);
    await request(context.app)
      .post(`/api/v1/flashcards/${cardId}/reviews`)
      .send({ rating: 'unknown' })
      .expect(200);
    await request(context.app)
      .post(`/api/v1/flashcards/${cardId}/reviews`)
      .send({})
      .expect(400);
    await request(context.app)
      .post(`/api/v1/flashcards/${MISSING_ID}/reviews`)
      .send({ rating: 'known' })
      .expect(404);
  });
});

describe('POST /api/v1/recordings/:id/retry 结构化阶段', () => {
  async function createStructuringFailedRecording(): Promise<string> {
    llmHandler = async () => ({
      knowledgePoints: [],
      todos: [],
      // 缺少 flashcards，触发 Schema 校验失败。
    });
    const response = await upload('结构化重试测试').expect(201);
    const id = response.body.data.id as string;
    await context.waitForIdle();
    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
      errorCode: 'LLM_FAILED',
    });
    return id;
  }

  it('结构化失败后按阶段重试成功并写入三类内容', async () => {
    const id = await createStructuringFailedRecording();
    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);

    const retry = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(202);
    expect(retry.body.data).toMatchObject({
      status: 'structuring',
      failedStage: null,
      errorCode: null,
      retryCount: 0,
    });

    await context.waitForIdle();
    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data.status).toBe('ready');
    expect(
      await getList(`/api/v1/recordings/${id}/knowledge-points`),
    ).toHaveLength(MOCK_LLM_EXTRACTION.knowledgePoints.length);
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });

  it('不传 stage 时按 failed_stage 自动选择；阶段不匹配返回 409', async () => {
    const id = await createStructuringFailedRecording();
    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);

    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'transcribing' })
      .expect(409);

    const retry = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({})
      .expect(202);
    expect(retry.body.data.status).toBe('structuring');

    await context.waitForIdle();
    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data.status).toBe('ready');
  });

  it('非法阶段值返回 400，非 failed 状态返回 409', async () => {
    const failedId = await createStructuringFailedRecording();
    await request(context.app)
      .post(`/api/v1/recordings/${failedId}/retry`)
      .send({ stage: 'ready' })
      .expect(400);

    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
    const readyId = await createReadyRecording('已完成录音');
    await request(context.app)
      .post(`/api/v1/recordings/${readyId}/retry`)
      .send({})
      .expect(409);
  });

  it('转写阶段失败仍按 transcribing 重试，完成后继续进入 ready', async () => {
    asrHandler = async () => {
      throw new AsrProviderError('不可重试', { kind: 'client', retryable: false });
    };
    const created = await upload('转写重试测试').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();
    const failed = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(failed.body.data).toMatchObject({
      status: 'failed',
      failedStage: 'transcribing',
      errorCode: 'ASR_FAILED',
    });

    await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({ stage: 'structuring' })
      .expect(409);

    asrHandler = async () => FIXTURE;
    const retry = await request(context.app)
      .post(`/api/v1/recordings/${id}/retry`)
      .send({})
      .expect(202);
    expect(retry.body.data.status).toBe('transcribing');

    await context.waitForIdle();
    const detail = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
    expect(detail.body.data.status).toBe('ready');
  });
});