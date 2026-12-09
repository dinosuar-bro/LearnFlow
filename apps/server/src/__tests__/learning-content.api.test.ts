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