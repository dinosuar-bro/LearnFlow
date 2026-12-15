import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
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

describe('数据库迁移与 seed', () => {
  it('空库迁移后 seed 幂等、关系可查询、删除录音级联清理', async () => {
    if (!db) {
      throw new Error('测试数据库未初始化');
    }

    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });

    const first = await seedDatabase(db, { uploadDir: uploadDir! });
    expect(first).toEqual({ seeded: true, recordingId: DEMO_RECORDING_ID });

    const countsAfterFirstSeed = await countAll(db);
    expect(countsAfterFirstSeed).toEqual({
      recordings: 1,
      transcripts: 1,
      segments: 3,
      knowledgePoints: 2,
      todos: 2,
      flashcards: 2,
    });

    const second = await seedDatabase(db, { uploadDir: uploadDir! });
    expect(second).toEqual({ seeded: false, recordingId: DEMO_RECORDING_ID });
    expect(await countAll(db)).toEqual(countsAfterFirstSeed);

    const recording = await createRecordingRepository(db).findById(DEMO_RECORDING_ID);
    expect(recording?.status).toBe('ready');
    expect(recording?.title).toContain('[演示]');

    // 演示音频必须真实可读且与记录一致，否则详情页播放器会 404
    expect(recording?.filePath).toBe(`recordings/${DEMO_RECORDING_ID}/original.wav`);
    expect(recording?.mimeType).toBe('audio/wav');
    const audioPath = join(uploadDir!, recording!.filePath);
    const audioInfo = await stat(audioPath);
    expect(audioInfo.size).toBe(recording?.fileSizeBytes);
    const audio = await readFile(audioPath);
    expect(audio.subarray(0, 4).toString('latin1')).toBe('RIFF');
    expect(audio.subarray(8, 12).toString('latin1')).toBe('WAVE');
    // 文件时长与转写最后一段对齐，进度条不会超出实际音频
    const dataBytes = audio.readUInt32LE(40);
    const sampleRate = audio.readUInt32LE(24);
    expect(Math.round((dataBytes / sampleRate) * 1000)).toBe(recording?.durationMs);

    const transcript = await createTranscriptRepository(db).findByRecordingId(DEMO_RECORDING_ID);
    expect(transcript?.segments.map((segment) => segment.seqNo)).toEqual([0, 1, 2]);

    const knowledgePoints =
      await createKnowledgePointRepository(db).findByRecordingId(DEMO_RECORDING_ID);
    expect(knowledgePoints[0]?.title).toBe('进程与线程的区别');

    const todos = await createTodoRepository(db).findByRecordingId(DEMO_RECORDING_ID);
    expect(todos).toHaveLength(2);
    await createTodoRepository(db).setStatus(todos[0]!.id, 'completed');
    const completed = await createTodoRepository(db).findByRecordingId(
      DEMO_RECORDING_ID,
      'completed',
    );
    expect(completed).toHaveLength(1);
    expect(completed[0]?.completedAt).toBeInstanceOf(Date);

    const flashcards = await createFlashcardRepository(db).findByRecordingId(DEMO_RECORDING_ID);
    const reviewed = await createFlashcardRepository(db).recordReview(flashcards[0]!.id, 'known');
    expect(reviewed.reviewState).toBe('known');
    expect(reviewed.reviewCount).toBe(1);

    // 删除知识点只清空来源引用，关联待办与卡片保留。
    await createKnowledgePointRepository(db).deleteById(knowledgePoints[0]!.id);
    const orphanedTodo = await createTodoRepository(db).findByRecordingId(DEMO_RECORDING_ID);
    expect(orphanedTodo.some((todo) => todo.sourceKnowledgePointId === null)).toBe(true);

    // 删除聚合根应级联清理全部派生数据。
    await createRecordingRepository(db).deleteById(DEMO_RECORDING_ID);
    expect(await countAll(db)).toEqual({
      recordings: 0,
      transcripts: 0,
      segments: 0,
      knowledgePoints: 0,
      todos: 0,
      flashcards: 0,
    });

    // 旧库（音频文件丢失）再跑一次 seed 会补齐演示音频
    await rm(join(uploadDir!, 'recordings'), { recursive: true, force: true });
    expect(await readdir(uploadDir!).catch(() => [])).toEqual([]);
    const reseeded = await seedDatabase(db, { uploadDir: uploadDir! });
    expect(reseeded).toEqual({ seeded: true, recordingId: DEMO_RECORDING_ID });
    await expect(
      stat(join(uploadDir!, `recordings/${DEMO_RECORDING_ID}/original.wav`)),
    ).resolves.toBeTruthy();
  }, 120_000);
});
