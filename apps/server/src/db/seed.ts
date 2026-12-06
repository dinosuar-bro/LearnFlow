import type { PrismaClient } from '../generated/prisma/client.js';
import {
  createFlashcardRepository,
  createKnowledgePointRepository,
  createRecordingRepository,
  createTodoRepository,
  createTranscriptRepository,
} from '../repositories/index.js';

/** 固定 ID 保证 seed 可重复执行；P6 可在此基础补充验收演示数据。 */
export const DEMO_RECORDING_ID = '01900000-0000-7000-8000-000000000001';
const DEMO_TRANSCRIPT_ID = '01900000-0000-7000-8000-000000000002';
const DEMO_SEGMENTS = [
  {
    id: '01900000-0000-7000-8000-000000000011',
    seqNo: 0,
    startMs: 0,
    endMs: 12_000,
    text: '进程是资源分配的基本单位，线程是 CPU 调度的基本单位。',
  },
  {
    id: '01900000-0000-7000-8000-000000000012',
    seqNo: 1,
    startMs: 12_000,
    endMs: 32_000,
    text: '时间片轮转适合交互式系统，但时间片过小会增加上下文切换开销。',
  },
  {
    id: '01900000-0000-7000-8000-000000000013',
    seqNo: 2,
    startMs: 32_000,
    endMs: 52_000,
    text: '优先级调度可能造成低优先级进程饥饿，可以用老化策略缓解。',
  },
] as const;
const DEMO_KNOWLEDGE_POINT_IDS = [
  '01900000-0000-7000-8000-000000000021',
  '01900000-0000-7000-8000-000000000022',
] as const;
const DEMO_TODO_IDS = [
  '01900000-0000-7000-8000-000000000031',
  '01900000-0000-7000-8000-000000000032',
] as const;
const DEMO_FLASHCARD_IDS = [
  '01900000-0000-7000-8000-000000000041',
  '01900000-0000-7000-8000-000000000042',
] as const;

export interface SeedResult {
  seeded: boolean;
  recordingId: string;
}

/**
 * 幂等写入一条可演示录音及其转写、知识点、待办与卡片。
 * 通过聚合根固定 ID 判断是否已初始化，重复执行不会产生重复行。
 */
export async function seedDatabase(db: PrismaClient): Promise<SeedResult> {
  const existing = await createRecordingRepository(db).findById(DEMO_RECORDING_ID);
  if (existing) {
    return { seeded: false, recordingId: DEMO_RECORDING_ID };
  }

  await db.$transaction(async (tx) => {
    const recordingRepository = createRecordingRepository(tx);
    const transcriptRepository = createTranscriptRepository(tx);
    const knowledgePointRepository = createKnowledgePointRepository(tx);
    const todoRepository = createTodoRepository(tx);
    const flashcardRepository = createFlashcardRepository(tx);

    await recordingRepository.create({
      id: DEMO_RECORDING_ID,
      title: '[演示] 操作系统：进程与线程',
      originalFilename: 'demo-lecture.mp3',
      filePath: 'demo/seed-not-audio.mp3',
      fileSizeBytes: 1024,
      mimeType: 'audio/mpeg',
      durationMs: 52_000,
      language: 'zh-CN',
      status: 'ready',
    });

    const transcript = await transcriptRepository.createWithSegments({
      id: DEMO_TRANSCRIPT_ID,
      recordingId: DEMO_RECORDING_ID,
      fullText: DEMO_SEGMENTS.map((segment) => segment.text).join('\n'),
      language: 'zh-CN',
      asrProvider: 'mock',
      asrModel: 'mock-v1',
      segments: DEMO_SEGMENTS.map(({ id, ...segment }) => ({ id, ...segment })),
    });

    await knowledgePointRepository.createMany(DEMO_RECORDING_ID, [
      {
        id: DEMO_KNOWLEDGE_POINT_IDS[0],
        sourceSegmentId: DEMO_SEGMENTS[0].id,
        title: '进程与线程的区别',
        content:
          '进程是资源分配的基本单位，拥有独立地址空间；线程是 CPU 调度的基本单位，同一进程内的线程共享地址空间。',
      },
      {
        id: DEMO_KNOWLEDGE_POINT_IDS[1],
        sourceSegmentId: DEMO_SEGMENTS[1].id,
        title: '时间片轮转的取舍',
        content: '时间片轮转保证交互响应，但时间片过小会导致频繁上下文切换，降低有效吞吐。',
      },
    ]);

    await todoRepository.createMany(DEMO_RECORDING_ID, [
      {
        id: DEMO_TODO_IDS[0],
        sourceKnowledgePointId: DEMO_KNOWLEDGE_POINT_IDS[0],
        title: '复习进程与线程的区别',
        detail: '结合课堂例子，说明为什么线程切换比进程切换开销小。',
      },
      {
        id: DEMO_TODO_IDS[1],
        sourceKnowledgePointId: DEMO_KNOWLEDGE_POINT_IDS[1],
        title: '完成第 3 章课后习题 3.4',
      },
    ]);

    await flashcardRepository.createMany(DEMO_RECORDING_ID, [
      {
        id: DEMO_FLASHCARD_IDS[0],
        sourceKnowledgePointId: DEMO_KNOWLEDGE_POINT_IDS[0],
        front: '进程和线程的核心区别是什么？',
        back: '进程是资源分配的基本单位，线程是 CPU 调度的基本单位；同进程内线程共享地址空间。',
      },
      {
        id: DEMO_FLASHCARD_IDS[1],
        sourceKnowledgePointId: DEMO_KNOWLEDGE_POINT_IDS[1],
        front: '时间片设置得过小会带来什么代价？',
        back: '上下文切换次数增加，调度开销上升，有效吞吐下降。',
      },
    ]);

    if (transcript.segments.length !== DEMO_SEGMENTS.length) {
      throw new Error('seed 写入的分段数量与预期不一致');
    }
  });

  return { seeded: true, recordingId: DEMO_RECORDING_ID };
}
