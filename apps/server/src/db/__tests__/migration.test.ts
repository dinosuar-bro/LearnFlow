import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { createPrismaClient } from '../client.js';
import { DEMO_RECORDING_ID, seedDatabase } from '../seed.js';
import {
  createFlashcardRepository,
  createKnowledgePointRepository,
  createRecordingRepository,
  createTodoRepository,
  createTranscriptRepository,
} from '../../repositories/index.js';

const serverRoot = fileURLToPath(new URL('../../..', import.meta.url));
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

/** 测试自带的最小 WAV 头，避免依赖已删除的演示音频生成器。 */
const MINIMAL_WAV = (() => {
  const buffer = Buffer.alloc(44 + 800);
  buffer.write('RIFF', 0, 'latin1');
  buffer.writeUInt32LE(36 + 800, 4);
  buffer.write('WAVE', 8, 'latin1');
  buffer.write('fmt ', 12, 'latin1');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8_000, 24);
  buffer.writeUInt32LE(8_000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36, 'latin1');
  buffer.writeUInt32LE(800, 40);
  return buffer;
})();

const FIXTURE_RECORDING_ID = '01900000-0000-7000-8000-0000000000aa';
const FIXTURE_SEGMENT_IDS = [
  '01900000-0000-7000-8000-0000000000b1',
  '01900000-0000-7000-8000-0000000000b2',
  '01900000-0000-7000-8000-0000000000b3',
] as const;

let tempDir: string | undefined;
let db: PrismaClient | undefined;
let uploadDir: string | undefined;

async function countAll(client: PrismaClient) {
  const [recordings, transcripts, segments, knowledgePoints, todos, flashcards] = await Promise.all(
    [
      client.recording.count(),
      client.transcript.count(),
      client.transcriptSegment.count(),
      client.knowledgePoint.count(),
      client.todo.count(),
      client.flashcard.count(),
    ],
  );

  return { recordings, transcripts, segments, knowledgePoints, todos, flashcards };
}

/** 建一条完整录音（含可播放音频），用于验证关系与级联删除，不依赖 seed。 */
async function createFixtureRecording(client: PrismaClient, dir: string): Promise<void> {
  const relativePath = `recordings/${FIXTURE_RECORDING_ID}/original.wav`;
  const absolutePath = join(dir, relativePath);
  mkdirSync(join(dir, 'recordings', FIXTURE_RECORDING_ID), { recursive: true });
  await writeFile(absolutePath, MINIMAL_WAV);

  await createRecordingRepository(client).create({
    id: FIXTURE_RECORDING_ID,
    title: '迁移测试录音',
    originalFilename: 'fixture.wav',
    filePath: relativePath,
    fileSizeBytes: MINIMAL_WAV.length,
    mimeType: 'audio/wav',
    durationMs: 100,
    language: 'zh-CN',
    status: 'ready',
  });

  await createTranscriptRepository(client).createWithSegments({
    recordingId: FIXTURE_RECORDING_ID,
    fullText: '第一段\n第二段\n第三段',
    language: 'zh-CN',
    asrProvider: 'mock',
    asrModel: 'mock-v1',
    segments: FIXTURE_SEGMENT_IDS.map((id, index) => ({
      id,
      seqNo: index,
      startMs: index * 1_000,
      endMs: (index + 1) * 1_000,
      text: `第 ${index + 1} 段`,
    })),
  });
}

beforeAll(async () => {
  // Windows 下 Prisma schema engine 无法在系统临时目录创建 SQLite 文件，
  // 测试库放在项目内被 gitignore 的目录，结束后删除。
  const tempRoot = join(serverRoot, '.tmp-tests');
  mkdirSync(tempRoot, { recursive: true });
  tempDir = mkdtempSync(join(tempRoot, 'db-'));
  uploadDir = join(tempDir, 'uploads');
  const databaseUrl = `file:${join(tempDir, 'test.db').replaceAll('\\', '/')}`;

  try {
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
  } catch (error) {
    const stderr =
      error instanceof Error && 'stderr' in error
        ? String((error as { stderr?: Buffer }).stderr ?? '')
        : '';
    throw new Error(`空库迁移失败：${stderr || String(error)}`);
  }

  db = await createPrismaClient(databaseUrl);
}, 120_000);

afterAll(async () => {
  await db?.$disconnect();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

describe('数据库迁移', () => {
  it('空库迁移后无任何录音，关系可查询，删除级联清理', async () => {
    if (!db) {
      throw new Error('测试数据库未初始化');
    }

    // 迁移不写业务数据：新用户第一次打开列表必须是空的。
    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });

    await createFixtureRecording(db, uploadDir!);
    expect(await countAll(db)).toEqual({
      recordings: 1,
      transcripts: 1,
      segments: 3,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });

    const transcript = await createTranscriptRepository(db).findByRecordingId(FIXTURE_RECORDING_ID);
    expect(transcript?.segments.map((segment) => segment.seqNo)).toEqual([0, 1, 2]);

    const knowledgePointIds = [
      '01900000-0000-7000-8000-0000000000c1',
      '01900000-0000-7000-8000-0000000000c2',
    ];
    await createKnowledgePointRepository(db).createMany(FIXTURE_RECORDING_ID, [
      {
        id: knowledgePointIds[0],
        title: '知识点一',
        content: '内容一',
        sourceSegmentId: FIXTURE_SEGMENT_IDS[0],
      },
      {
        id: knowledgePointIds[1],
        title: '知识点二',
        content: '内容二',
        sourceSegmentId: FIXTURE_SEGMENT_IDS[1],
      },
    ]);
    const todoId = '01900000-0000-7000-8000-0000000000d1';
    await createTodoRepository(db).createMany(FIXTURE_RECORDING_ID, [
      { id: todoId, title: '待办一', sourceKnowledgePointId: knowledgePointIds[0] },
    ]);
    const flashcardId = '01900000-0000-7000-8000-0000000000e1';
    await createFlashcardRepository(db).createMany(FIXTURE_RECORDING_ID, [
      { id: flashcardId, front: '问题一', back: '答案一', sourceKnowledgePointId: knowledgePointIds[1] },
    ]);

    await createTodoRepository(db).setStatus(todoId, 'completed');
    const completed = await createTodoRepository(db).findByRecordingId(
      FIXTURE_RECORDING_ID,
      'completed',
    );
    expect(completed).toHaveLength(1);
    expect(completed[0]?.completedAt).toBeInstanceOf(Date);

    const reviewed = await createFlashcardRepository(db).recordReview(flashcardId, 'known');
    expect(reviewed.reviewState).toBe('known');
    expect(reviewed.reviewCount).toBe(1);

    // 删除知识点只清空来源引用，关联待办与卡片保留。
    await createKnowledgePointRepository(db).deleteById(knowledgePointIds[0]!);
    const orphanedTodo = await createTodoRepository(db).findByRecordingId(FIXTURE_RECORDING_ID);
    expect(orphanedTodo.some((todo) => todo.sourceKnowledgePointId === null)).toBe(true);

    // 删除聚合根应级联清理全部派生数据。
    await createRecordingRepository(db).deleteById(FIXTURE_RECORDING_ID);
    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });
  }, 120_000);
});

describe('seed 清理历史演示数据', () => {
  it('删除演示录音及其音频目录，重复执行无副作用', async () => {
    if (!db) {
      throw new Error('测试数据库未初始化');
    }

    const demoPath = `recordings/${DEMO_RECORDING_ID}/original.wav`;
    const demoAbsolute = join(uploadDir!, demoPath);
    mkdirSync(join(uploadDir!, 'recordings', DEMO_RECORDING_ID), { recursive: true });
    await writeFile(demoAbsolute, MINIMAL_WAV);

    await createRecordingRepository(db).create({
      id: DEMO_RECORDING_ID,
      title: '[演示] 操作系统：进程与线程',
      originalFilename: 'demo-lecture.wav',
      filePath: demoPath,
      fileSizeBytes: MINIMAL_WAV.length,
      mimeType: 'audio/wav',
      durationMs: 100,
      language: 'zh-CN',
      status: 'ready',
    });
    await createTranscriptRepository(db).createWithSegments({
      recordingId: DEMO_RECORDING_ID,
      fullText: '演示文本',
      language: 'zh-CN',
      asrProvider: 'mock',
      asrModel: 'mock-v1',
      segments: [{ seqNo: 0, startMs: 0, endMs: 1_000, text: '演示文本' }],
    });
    await createKnowledgePointRepository(db).createMany(DEMO_RECORDING_ID, [
      { title: '演示知识点', content: '演示内容' },
    ]);

    const first = await seedDatabase(db, { uploadDir: uploadDir! });
    expect(first).toEqual({ removed: true, recordingId: DEMO_RECORDING_ID });
    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });
    expect(() => statSync(demoAbsolute)).toThrow();

    // 幂等：演示数据已经不存在时再执行一次不报错，其余数据不受影响。
    const second = await seedDatabase(db, { uploadDir: uploadDir! });
    expect(second).toEqual({ removed: false, recordingId: DEMO_RECORDING_ID });
    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });
  }, 120_000);
});
