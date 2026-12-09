import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider, AsrTranscription } from '../providers/asr/index.js';
import { MOCK_LLM_EXTRACTION, type LlmProvider } from '../providers/llm/index.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

/**
 * P4 验收：AC-01（长音频完整链路）、AC-05（非法 LLM 输出与重试）、
 * AC-09（待办勾选与卡片自评的最小交互部分）。
 *
 * 本机没有 mp3 编码器，AC-01 用同为流式上传路径的 10 分钟 WAV 代替，与 P2 验收口径一致。
 */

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
  name: 'acceptance-asr',
  model: 'acceptance-asr-v1',
  transcribe: (input) => asrHandler(input),
};

const llmProvider: LlmProvider = {
  name: 'acceptance-llm',
  model: 'acceptance-llm-v1',
  completeJson: (input) => llmHandler(input),
};

/** 生成指定时长的 8 kHz / 8-bit 单声道静音 WAV，用于验证长音频上传链路。 */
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

function upload(bytes: Buffer, filename: string, contentType: string, title: string) {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', bytes, { filename, contentType });
}

async function getRecording(id: string) {
  const response = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  return response.body.data as { status: string; failedStage: string | null };
}

async function getLearningContent(recordingId: string) {
  const [knowledgePoints, todos, flashcards] = await Promise.all([
    request(context.app)
      .get(`/api/v1/recordings/${recordingId}/knowledge-points`)
      .expect(200),
    request(context.app).get(`/api/v1/recordings/${recordingId}/todos`).expect(200),
    request(context.app).get(`/api/v1/recordings/${recordingId}/flashcards`).expect(200),
  ]);
  return {
    knowledgePoints: knowledgePoints.body.data as unknown[],
    todos: todos.body.data as Array<{ id: string; status: string }>,
    flashcards: flashcards.body.data as Array<{ id: string; reviewCount: number }>,
  };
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

describe('AC-01 上传并等待处理完成', () => {
  it('10 分钟 WAV 上传后异步完成转写与结构化，三类内容可用', async () => {
    const audio = createSilentWav(10 * 60);
    expect(audio.length).toBeGreaterThan(4 * 1024 * 1024);

    const created = await upload(audio, 'acceptance-10min.wav', 'audio/wav', 'AC-01 长音频');
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('uploaded');

    await context.waitForIdle();

    const id = created.body.data.id as string;
    expect(await getRecording(id)).toMatchObject({
      status: 'ready',
      failedStage: null,
    });

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(FIXTURE.segments.length);

    const content = await getLearningContent(id);
    expect(content.knowledgePoints).toHaveLength(MOCK_LLM_EXTRACTION.knowledgePoints.length);
    expect(content.todos).toHaveLength(MOCK_LLM_EXTRACTION.todos.length);
    expect(content.flashcards).toHaveLength(MOCK_LLM_EXTRACTION.flashcards.length);
  }, 60_000);
});

describe('AC-05 模拟 LLM 非法输出与结构化重试', () => {
  it('缺字段时 failed，不落半成品；修复后重试成功且转写保留', async () => {
    llmHandler = async () => ({
      knowledgePoints: [],
      // 缺少 todos/flashcards，Schema 校验整批失败。
    });

    const created = await upload(
      Buffer.from('ID3acceptance-audio'),
      'acceptance.mp3',
      'audio/mpeg',
      'AC-05 非法输出',
    ).expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    expect(await getRecording(id)).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
    });
    expect((await getLearningContent(id)).knowledgePoints).toHaveLength(0);
    expect((await getLearningContent(id)).todos).toHaveLength(0);
    expect((await getLearningContent(id)).flashcards).toHaveLength(0);

    const transcriptBefore = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    expect(transcriptBefore.body.data.segments).toHaveLength(FIXTURE.segments.length);

    llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
    await request(context.app).post(`/api/v1/recordings/${id}/retry`).send({}).expect(202);
    await context.waitForIdle();

    expect((await getRecording(id)).status).toBe('ready');
    const content = await getLearningContent(id);
    expect(content.knowledgePoints).toHaveLength(MOCK_LLM_EXTRACTION.knowledgePoints.length);
    expect(content.todos).toHaveLength(MOCK_LLM_EXTRACTION.todos.length);
    expect(content.flashcards).toHaveLength(MOCK_LLM_EXTRACTION.flashcards.length);
    expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
  });
});

describe('AC-09 待办勾选与卡片自评', () => {
  it('勾选刷新保持，自评后复习次数递增', async () => {
    const created = await upload(
      Buffer.from('ID3acceptance-audio'),
      'acceptance.mp3',
      'audio/mpeg',
      'AC-09 最小交互',
    ).expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const before = await getLearningContent(id);
    const todo = before.todos[0];
    const card = before.flashcards[0];
    if (!todo || !card) {
      throw new Error('缺少待办或卡片夹具');
    }

    const toggled = await request(context.app)
      .patch(`/api/v1/todos/${todo.id}`)
      .send({ status: 'completed' })
      .expect(200);
    expect(toggled.body.data).toMatchObject({ status: 'completed' });
    expect(toggled.body.data.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const completed = await request(context.app)
      .get(`/api/v1/recordings/${id}/todos?status=completed`)
      .expect(200);
    expect(completed.body.data).toHaveLength(1);

    const reviewed = await request(context.app)
      .post(`/api/v1/flashcards/${card.id}/reviews`)
      .send({ rating: 'known' })
      .expect(200);
    expect(reviewed.body.data).toMatchObject({
      reviewState: 'known',
      reviewCount: card.reviewCount + 1,
    });
    expect(reviewed.body.data.lastReviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const after = await getLearningContent(id);
    const refreshedCard = after.flashcards.find((item) => item.id === card.id);
    expect(refreshedCard?.reviewCount).toBe(card.reviewCount + 1);
  });
});