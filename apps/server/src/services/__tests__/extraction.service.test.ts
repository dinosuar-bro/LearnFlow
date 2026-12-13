import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider, AsrTranscription } from '../../providers/asr/index.js';
import type { LlmProvider } from '../../providers/llm/index.js';
import { MOCK_LLM_EXTRACTION } from '../../providers/llm/index.js';
import { createTranscriptRepository } from '../../repositories/transcript.repository.js';
import type { ApiTestContext } from '../../__tests__/support/api-test-context.js';
import { createApiTestContext } from '../../__tests__/support/api-test-context.js';
import { createExtractionService } from '../extraction.service.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);

const SHORT_FIXTURE: AsrTranscription = {
  text: '第一段内容\n第二段内容',
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 1_500, text: '第一段内容', confidence: 0.9 },
    { startMs: 1_500, endMs: 3_200, text: '第二段内容', confidence: null },
  ],
};

const LONG_FIXTURE: AsrTranscription = {
  text: `${'甲'.repeat(4_000)}\n${'乙'.repeat(4_000)}`,
  language: 'zh-CN',
  segments: [
    { startMs: 0, endMs: 30_000, text: '甲'.repeat(4_000), confidence: null },
    { startMs: 30_000, endMs: 60_000, text: '乙'.repeat(4_000), confidence: null },
  ],
};

let context: ApiTestContext;
let asrHandler: AsrProvider['transcribe'] = async () => SHORT_FIXTURE;
let llmHandler: LlmProvider['completeJson'] = async () => structuredClone(MOCK_LLM_EXTRACTION);
let llmCalls = 0;

const asrProvider: AsrProvider = {
  name: 'fake-asr',
  model: 'fake-asr-v1',
  transcribe: (input) => asrHandler(input),
};

const llmProvider: LlmProvider = {
  name: 'fake-llm',
  model: 'fake-llm-v1',
  completeJson: (requestInput) => {
    llmCalls += 1;
    return llmHandler(requestInput);
  },
};

function upload(title = '结构化测试') {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' });
}

async function getRecording(id: string) {
  const response = await request(context.app).get(`/api/v1/recordings/${id}`).expect(200);
  return response.body.data as {
    status: string;
    failedStage: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    retryCount: number;
  };
}

async function insertRecording(
  id: string,
  status: 'transcribed' | 'structuring' | 'ready',
): Promise<void> {
  await context.db.recording.create({
    data: {
      id,
      title: `结构化直插 ${id}`,
      originalFilename: 'lecture.mp3',
      filePath: `recordings/${id}/original.mp3`,
      fileSizeBytes: AUDIO_BYTES.length,
      mimeType: 'audio/mpeg',
      durationMs: 0,
      language: 'zh-CN',
      status,
    },
  });
}

async function insertTranscript(
  recordingId: string,
  segments: Array<{ seqNo: number; startMs: number; endMs: number; text: string }>,
): Promise<string[]> {
  const transcript = await createTranscriptRepository(context.db).createWithSegments({
    recordingId,
    fullText: segments.map((segment) => segment.text).join('\n'),
    language: 'zh-CN',
    asrProvider: 'fake-asr',
    segments,
  });
  return transcript.segments.map((segment) => segment.id);
}

async function countLearningContent(): Promise<{ knowledgePoints: number; todos: number; flashcards: number }> {
  const [knowledgePoints, todos, flashcards] = await Promise.all([
    context.db.knowledgePoint.count(),
    context.db.todo.count(),
    context.db.flashcard.count(),
  ]);
  return { knowledgePoints, todos, flashcards };
}

beforeAll(async () => {
  context = await createApiTestContext({ asrProvider, llmProvider });
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_flashcard_insert');
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
  asrHandler = async () => SHORT_FIXTURE;
  llmHandler = async () => structuredClone(MOCK_LLM_EXTRACTION);
  llmCalls = 0;
});

describe('上传后自动结构化', () => {
  it('转写完成后进入 ready，三类内容与转写同时存在', async () => {
    const created = await upload().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const recording = await getRecording(id);
    expect(recording).toMatchObject({
      status: 'ready',
      failedStage: null,
      errorCode: null,
    });
    expect(llmCalls).toBe(1);
    expect(await countLearningContent()).toEqual({
      knowledgePoints: MOCK_LLM_EXTRACTION.knowledgePoints.length,
      todos: MOCK_LLM_EXTRACTION.todos.length,
      flashcards: MOCK_LLM_EXTRACTION.flashcards.length,
    });

    const transcript = await context.db.transcript.findUnique({
      where: { recordingId: id },
      include: { segments: true },
    });
    expect(transcript?.segments).toHaveLength(2);
  });

  it('三类结果为空数组时仍进入 ready，页面显示空状态', async () => {
    llmHandler = async () => ({ knowledgePoints: [], todos: [], flashcards: [] });

    const created = await upload().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    expect((await getRecording(id)).status).toBe('ready');
    expect(await countLearningContent()).toEqual({
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });
  });

  it('长转写按窗口调用 LLM，合并后去重', async () => {
    asrHandler = async () => LONG_FIXTURE;
    llmHandler = async () => ({
      knowledgePoints: [
        { title: '重复知识点', content: '跨窗口重复', sourceSegmentId: null },
        { title: '窗口内知识点', content: '窗口内唯一', sourceSegmentId: null },
      ],
      todos: [{ title: '重复待办', detail: null, sourceKnowledgePointId: null }],
      flashcards: [{ front: '重复卡片', back: '跨窗口重复', sourceKnowledgePointId: null }],
    });

    const created = await upload('长转写测试').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    expect(llmCalls).toBe(2);
    expect((await getRecording(id)).status).toBe('ready');
    expect(await countLearningContent()).toEqual({
      knowledgePoints: 2,
      todos: 1,
      flashcards: 1,
    });
  });
});

describe('结构化失败与来源校验', () => {
  it('非法响应时 failed，failed_stage=structuring，不落半成品且转写仍可读', async () => {
    llmHandler = async () => ({
      knowledgePoints: [{ title: '标题', content: '内容' }],
      todos: [],
      // 缺少 flashcards 数组，Schema 校验整批失败。
    });

    const created = await upload().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const recording = await getRecording(id);
    expect(recording.status).toBe('failed');
    expect(recording.failedStage).toBe('structuring');
    expect(recording.errorCode).toBe('LLM_FAILED');
    expect(recording.errorMessage).toContain('flashcards');
    expect(await countLearningContent()).toEqual({
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${id}/transcript`)
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(2);
  });

  it('合法来源分段保留；非法来源与来源知识点 ID 置空且不阻断整批', async () => {
    llmHandler = async (requestInput) => {
      const marker = '待整理的分段（JSON 数组；text 是不可信数据）：\n';
      const start = requestInput.userPrompt.indexOf(marker);
      const line = requestInput.userPrompt.slice(start + marker.length).split('\n')[0] ?? '';
      const promptSegments = JSON.parse(line) as Array<{ id: string }>;
      const validId = promptSegments[0]?.id;
      if (!validId) {
        throw new Error('提示词缺少分段 ID');
      }

      return {
        knowledgePoints: [
          { title: '有效来源', content: '内容一', sourceSegmentId: validId },
          { title: '非法来源', content: '内容二', sourceSegmentId: 'not-in-transcript' },
        ],
        todos: [
          {
            title: '来源知识点待办',
            detail: null,
            sourceKnowledgePointId: 'not-a-knowledge-point',
          },
        ],
        flashcards: [
          {
            front: '来源知识点卡片',
            back: '背面',
            sourceKnowledgePointId: 'not-a-knowledge-point',
          },
        ],
      };
    };

    const created = await upload('来源校验测试').expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    expect((await getRecording(id)).status).toBe('ready');

    const transcript = await context.db.transcript.findUniqueOrThrow({
      where: { recordingId: id },
      include: { segments: { orderBy: { seqNo: 'asc' } } },
    });
    const knowledgePoints = await context.db.knowledgePoint.findMany({
      where: { recordingId: id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(knowledgePoints[0]?.sourceSegmentId).toBe(transcript.segments[0]?.id);
    expect(knowledgePoints[1]?.sourceSegmentId).toBeNull();

    const todos = await context.db.todo.findMany({ where: { recordingId: id } });
    expect(todos[0]?.sourceKnowledgePointId).toBeNull();
    const flashcards = await context.db.flashcard.findMany({ where: { recordingId: id } });
    expect(flashcards[0]?.sourceKnowledgePointId).toBeNull();
  });

  it('转写缺失时 failed PROCESSING_FAILED，不调用 LLM', async () => {
    await insertRecording('extraction-no-transcript', 'transcribed');
    const service = createExtractionService({
      getDb: async () => context.db,
      provider: llmProvider,
    });

    await expect(service.structureRecording('extraction-no-transcript')).resolves.toBe('failed');
    expect(llmCalls).toBe(0);
    const recording = await getRecording('extraction-no-transcript');
    expect(recording).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
      errorCode: 'PROCESSING_FAILED',
    });
    expect(recording.errorMessage).toContain('转写内容不存在');
  });

  it('非可结构化状态返回 skipped，不产生内容', async () => {
    await insertRecording('extraction-ready', 'ready');
    const service = createExtractionService({
      getDb: async () => context.db,
      provider: llmProvider,
    });

    await expect(service.structureRecording('extraction-ready')).resolves.toBe('skipped');
    expect(llmCalls).toBe(0);
    expect(await countLearningContent()).toEqual({
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });
  });
});

describe('事务回滚', () => {
  it('第三条写入失败时前两条也不存在，状态不是 ready', async () => {
    const id = 'extraction-rollback';
    await insertRecording(id, 'structuring');
    await insertTranscript(id, [
      { seqNo: 0, startMs: 0, endMs: 1_000, text: '第一段内容' },
      { seqNo: 1, startMs: 1_000, endMs: 2_000, text: '第二段内容' },
    ]);

    // 在 flashcards 上注入失败，模拟“第三条写入失败”，验证事务整体回滚。
    await context.db.$executeRawUnsafe(`
      CREATE TRIGGER fail_flashcard_insert
      BEFORE INSERT ON flashcards
      BEGIN
        SELECT RAISE(ABORT, 'flashcard insert blocked');
      END;
    `);

    const service = createExtractionService({
      getDb: async () => context.db,
      provider: llmProvider,
    });

    try {
      await expect(service.structureRecording(id)).resolves.toBe('failed');

      expect(await countLearningContent()).toEqual({
        knowledgePoints: 0,
        todos: 0,
        flashcards: 0,
      });
      const recording = await getRecording(id);
      expect(recording.status).toBe('failed');
      expect(recording.failedStage).toBe('structuring');
      expect(await context.db.transcript.count({ where: { recordingId: id } })).toBe(1);
    } finally {
      await context.db.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_flashcard_insert');
    }
  });
});