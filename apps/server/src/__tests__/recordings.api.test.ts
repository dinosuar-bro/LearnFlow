import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const MP3_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);
const ONE_MB = 1024 * 1024;

let context: ApiTestContext;

function binaryBody(response: { body: unknown; text?: string }): Buffer {
  if (Buffer.isBuffer(response.body)) {
    return response.body;
  }
  return Buffer.from(response.text ?? '', 'binary');
}

function uploadRecording(
  title = '第 1 讲 测试音频',
  filename = 'lecture.mp3',
  contentType = 'audio/mpeg',
  bytes: Buffer = MP3_BYTES,
) {
  return request(context.app)
    .post('/api/v1/recordings')
    .field('title', title)
    .field('language', 'zh-CN')
    .attach('audio', bytes, { filename, contentType });
}

async function countRecordings(): Promise<number> {
  return context.db.recording.count();
}

async function tempFiles(): Promise<string[]> {
  return readdir(join(context.uploadDir, 'tmp')).catch(() => []);
}

beforeAll(async () => {
  context = await createApiTestContext({ maxUploadBytes: ONE_MB });
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
  await rm(join(context.uploadDir, 'tmp'), { recursive: true, force: true });
});

describe('POST /api/v1/recordings', () => {
  it('合法 mp3 返回 201，文件落盘且详情/列表可查', async () => {
    const response = await uploadRecording().expect(201);

    const recording = response.body.data as {
      id: string;
      title: string;
      originalFilename: string;
      fileSizeBytes: number;
      status: string;
      durationMs: number;
      language: string;
    };

    expect(recording.title).toBe('第 1 讲 测试音频');
    expect(recording.originalFilename).toBe('lecture.mp3');
    expect(recording.fileSizeBytes).toBe(MP3_BYTES.length);
    expect(recording.status).toBe('uploaded');
    expect(recording.durationMs).toBe(0);
    expect(recording.language).toBe('zh-CN');

    const filePath = join(context.uploadDir, 'recordings', recording.id, 'original.mp3');
    expect((await stat(filePath)).size).toBe(MP3_BYTES.length);

    const list = await request(context.app).get('/api/v1/recordings').expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.meta).toEqual({ nextCursor: null, hasMore: false });

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${recording.id}`)
      .expect(200);
    expect(detail.body.data.id).toBe(recording.id);
    expect(detail.body.data).not.toHaveProperty('filePath');
  });

  it('拒绝伪造扩展名与不一致的 MIME，且不留下记录和文件', async () => {
    const renamedExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'binary');

    const fake = await uploadRecording('伪造文件', 'fake.mp3', 'audio/mpeg', renamedExe).expect(415);
    expect(fake.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const wrongMime = await uploadRecording(
      'MIME 不一致',
      'lecture.mp3',
      'audio/webm',
      MP3_BYTES,
    ).expect(415);
    expect(wrongMime.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const wrongExtension = await uploadRecording(
      '扩展名不支持',
      'lecture.exe',
      'audio/mpeg',
      MP3_BYTES,
    ).expect(415);
    expect(wrongExtension.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    expect(await countRecordings()).toBe(0);
    expect(await tempFiles()).toEqual([]);
  });

  it('超过大小上限返回 413，临时文件被清理', async () => {
    const oversized = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(ONE_MB + 1, 0x22)]);

    const response = await uploadRecording('超大文件', 'huge.mp3', 'audio/mpeg', oversized).expect(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    expect(await countRecordings()).toBe(0);
    expect(await tempFiles()).toEqual([]);
  });

  it('标题缺失、为空或超长返回 400', async () => {
    const missing = await request(context.app)
      .post('/api/v1/recordings')
      .attach('audio', MP3_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' })
      .expect(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');

    const empty = await uploadRecording('   ').expect(400);
    expect(empty.body.error.details?.[0]?.field).toBe('title');

    const tooLong = await uploadRecording('长'.repeat(201)).expect(400);
    expect(tooLong.body.error.code).toBe('VALIDATION_ERROR');

    expect(await countRecordings()).toBe(0);
  });

  it('缺少音频文件返回 400', async () => {
    const response = await request(context.app)
      .post('/api/v1/recordings')
      .field('title', '只有标题')
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /api/v1/recordings', () => {
  it('按创建时间倒序游标分页，并支持状态筛选', async () => {
    const first = await uploadRecording('第一条').expect(201);
    const second = await uploadRecording('第二条').expect(201);
    const third = await uploadRecording('第三条').expect(201);
    await context.waitForIdle();

    const pageOne = await request(context.app)
      .get('/api/v1/recordings?limit=2')
      .expect(200);
    expect(pageOne.body.data).toHaveLength(2);
    expect(pageOne.body.data[0].id).toBe(third.body.data.id);
    expect(pageOne.body.data[1].id).toBe(second.body.data.id);
    expect(pageOne.body.meta.hasMore).toBe(true);
    expect(pageOne.body.meta.nextCursor).toBe(second.body.data.id);

    const pageTwo = await request(context.app)
      .get(`/api/v1/recordings?limit=2&cursor=${pageOne.body.meta.nextCursor}`)
      .expect(200);
    expect(pageTwo.body.data).toHaveLength(1);
    expect(pageTwo.body.data[0].id).toBe(first.body.data.id);
    expect(pageTwo.body.meta).toEqual({ nextCursor: null, hasMore: false });

    const transcribed = await request(context.app)
      .get('/api/v1/recordings?status=transcribed')
      .expect(200);
    expect(transcribed.body.data).toHaveLength(3);

    const uploaded = await request(context.app)
      .get('/api/v1/recordings?status=uploaded')
      .expect(200);
    expect(uploaded.body.data).toHaveLength(0);

    const ready = await request(context.app)
      .get('/api/v1/recordings?status=ready')
      .expect(200);
    expect(ready.body.data).toHaveLength(0);
  });

  it('非法筛选值、limit 与游标返回 400', async () => {
    await request(context.app).get('/api/v1/recordings?status=unknown').expect(400);
    await request(context.app).get('/api/v1/recordings?limit=0').expect(400);
    await request(context.app).get('/api/v1/recordings?limit=101').expect(400);
    await request(context.app).get('/api/v1/recordings?cursor=missing').expect(400);
  });
});

describe('GET /api/v1/recordings/:id/audio', () => {
  it('完整请求返回 200，Range 返回 206/416', async () => {
    const created = await uploadRecording().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();

    const full = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .buffer(true);
    expect(full.status).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(Number(full.headers['content-length'])).toBe(MP3_BYTES.length);
    expect(binaryBody(full)).toEqual(MP3_BYTES);

    const partial = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=0-3')
      .buffer(true);
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe(`bytes 0-3/${MP3_BYTES.length}`);
    expect(partial.headers['content-length']).toBe('4');
    expect(binaryBody(partial)).toEqual(MP3_BYTES.subarray(0, 4));

    const suffix = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=-4')
      .buffer(true);
    expect(suffix.status).toBe(206);
    expect(suffix.headers['content-range']).toBe(
      `bytes ${MP3_BYTES.length - 4}-${MP3_BYTES.length - 1}/${MP3_BYTES.length}`,
    );

    const unsatisfiable = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', `bytes=${MP3_BYTES.length}-`)
      .expect(416);
    expect(unsatisfiable.headers['content-range']).toBe(`bytes */${MP3_BYTES.length}`);
    expect(unsatisfiable.body.error.code).toBe('RANGE_NOT_SATISFIABLE');

    const malformed = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .set('Range', 'bytes=0-1,4-5')
      .expect(416);
    expect(malformed.body.error.code).toBe('RANGE_NOT_SATISFIABLE');
  });

  it('音频文件丢失时返回 JSON 404', async () => {
    const created = await uploadRecording().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();
    await rm(join(context.uploadDir, 'recordings', id), { recursive: true, force: true });

    const response = await request(context.app)
      .get(`/api/v1/recordings/${id}/audio`)
      .expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.headers['content-type']).toContain('application/json');
  });
});

describe('DELETE /api/v1/recordings/:id', () => {
  it('删除录音级联清理转写与音频目录', async () => {
    const created = await uploadRecording().expect(201);
    const id = created.body.data.id as string;
    await context.waitForIdle();
    expect(await context.db.transcript.count()).toBe(1);
    expect(await context.db.transcriptSegment.count()).toBeGreaterThan(0);

    await request(context.app).delete(`/api/v1/recordings/${id}`).expect(204);

    expect(await context.db.recording.count()).toBe(0);
    expect(await context.db.transcript.count()).toBe(0);
    expect(await context.db.transcriptSegment.count()).toBe(0);
    await expect(stat(join(context.uploadDir, 'recordings', id))).rejects.toThrow();

    await request(context.app).get(`/api/v1/recordings/${id}`).expect(404);
    await request(context.app).delete(`/api/v1/recordings/${id}`).expect(404);
  });
});