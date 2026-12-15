import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_RECORDING_ID, seedDatabase } from '../db/seed.js';
import { ensureDemoAudioFile } from '../services/demo-audio.js';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

/**
 * P6：seed 演示录音必须能真的播放。
 * 旧版 seed 的 file_path 指向不存在的占位文件，详情页播放器直接 404；
 * 这里把「演示数据可播放」固化成回归用例。
 */

const serverRoot = fileURLToPath(new URL('../..', import.meta.url));

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.close();
});

describe('seed 演示音频', () => {
  it('seed 后可播放完整音频并按 Range 切分', async () => {
    await seedDatabase(context.db, { uploadDir: context.uploadDir });

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${DEMO_RECORDING_ID}`)
      .expect(200);
    expect(detail.body.data).toMatchObject({
      id: DEMO_RECORDING_ID,
      status: 'ready',
      mimeType: 'audio/wav',
      durationMs: 52_000,
    });
    const sizeBytes = detail.body.data.fileSizeBytes as number;

    const full = await request(context.app)
      .get(`/api/v1/recordings/${DEMO_RECORDING_ID}/audio`)
      .expect(200);
    expect(full.headers['content-type']).toMatch(/audio\/wav/);
    expect(full.headers['content-length']).toBe(String(sizeBytes));

    // 点击第 2 段（12s）时浏览器会请求尾部区间，必须能 206 返回
    const partial = await request(context.app)
      .get(`/api/v1/recordings/${DEMO_RECORDING_ID}/audio`)
      .set('Range', 'bytes=12000-13000')
      .expect(206);
    expect(partial.headers['content-range']).toBe(`bytes 12000-13000/${sizeBytes}`);
  });

  it('重复 seed 不产生重复行，转写与三类内容齐全', async () => {
    const again = await seedDatabase(context.db, { uploadDir: context.uploadDir });
    expect(again.seeded).toBe(false);
    expect(await context.db.recording.count()).toBe(1);

    const transcript = await request(context.app)
      .get(`/api/v1/recordings/${DEMO_RECORDING_ID}/transcript`)
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(3);

    const [knowledgePoints, todos, flashcards] = await Promise.all([
      request(context.app).get(`/api/v1/recordings/${DEMO_RECORDING_ID}/knowledge-points`),
      request(context.app).get(`/api/v1/recordings/${DEMO_RECORDING_ID}/todos`),
      request(context.app).get(`/api/v1/recordings/${DEMO_RECORDING_ID}/flashcards`),
    ]);
    expect(knowledgePoints.body.data).toHaveLength(2);
    expect(todos.body.data).toHaveLength(2);
    expect(flashcards.body.data).toHaveLength(2);
  });

  it('旧库遗留的占位 file_path 会被 seed 修正为可播放音频', async () => {
    // 模拟 P1～P5 遗留：记录指向不存在的 demo/seed-not-audio.mp3
    await context.db.recording.update({
      where: { id: DEMO_RECORDING_ID },
      data: {
        filePath: 'demo/seed-not-audio.mp3',
        fileSizeBytes: 1024,
        mimeType: 'audio/mpeg',
        originalFilename: 'demo-lecture.mp3',
      },
    });
    await request(context.app).get(`/api/v1/recordings/${DEMO_RECORDING_ID}/audio`).expect(404);

    const repaired = await seedDatabase(context.db, { uploadDir: context.uploadDir });
    expect(repaired).toMatchObject({ seeded: false, repairedAudio: true });

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${DEMO_RECORDING_ID}`)
      .expect(200);
    expect(detail.body.data).toMatchObject({ mimeType: 'audio/wav', durationMs: 52_000 });

    await request(context.app).get(`/api/v1/recordings/${DEMO_RECORDING_ID}/audio`).expect(200);

    // 修正后再次 seed 不再重复写入
    const stable = await seedDatabase(context.db, { uploadDir: context.uploadDir });
    expect(stable).toEqual({ seeded: false, recordingId: DEMO_RECORDING_ID });
    expect(await context.db.recording.count()).toBe(1);
  });
});

describe('演示音频生成器', () => {
  it('同一时长重复生成字节一致', async () => {
    const dir = await mkdtemp(join(serverRoot, '.tmp-tests', 'demo-'));
    try {
      const first = await ensureDemoAudioFile(dir, 'recordings/x/original.wav', {
        durationMs: 1_000,
      });
      const second = await ensureDemoAudioFile(dir, 'recordings/x/original.wav', {
        durationMs: 1_000,
      });
      expect(second).toEqual(first);
      const bytes = await readFile(join(dir, 'recordings/x/original.wav'));
      expect(bytes.length).toBe(first.sizeBytes);
      // 1 秒 @ 8 kHz / 8-bit = 8000 字节数据 + 44 字节头
      expect(bytes.length).toBe(8_044);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
