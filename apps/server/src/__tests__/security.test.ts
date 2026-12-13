import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ApiTestContext } from './support/api-test-context.js';
import { createApiTestContext } from './support/api-test-context.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 0x11)]);
const MISSING_ID = '01a25001-0000-7000-8000-000000000000';

let context: ApiTestContext;

async function createRecordingWithPath(
  id: string,
  filePath: string,
  title = '安全测试录音',
): Promise<void> {
  await mkdir(join(context.uploadDir, 'recordings', id), { recursive: true });
  await writeFile(join(context.uploadDir, 'recordings', id, 'original.mp3'), AUDIO_BYTES);
  await context.db.recording.create({
    data: {
      id,
      title,
      originalFilename: 'lecture.mp3',
      filePath,
      fileSizeBytes: AUDIO_BYTES.length,
      mimeType: 'audio/mpeg',
      durationMs: 0,
      language: 'zh-CN',
      status: 'ready',
    },
  });
}

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
});

describe('安全响应头', () => {
  it('所有响应都带 nosniff / 禁止框架嵌入 / 无 Referer', async () => {
    const ok = await request(context.app).get('/api/v1/health').expect(200);
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['x-frame-options']).toBe('DENY');
    expect(ok.headers['referrer-policy']).toBe('no-referrer');

    const notFound = await request(context.app).get('/api/v1/nope').expect(404);
    expect(notFound.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('路径穿越', () => {
  it.each([
    ['相对穿越', 'recordings/../../../../apps/server/.env'],
    ['绝对路径', 'C:/Windows/win.ini'],
    ['反斜杠穿越', '..\\..\\package.json'],
  ])('%s 的 filePath 不会读到存储目录之外的文件', async (_label, filePath) => {
    const id = `path-${Buffer.from(filePath).toString('hex').slice(0, 16)}`;
    await createRecordingWithPath(id, filePath);

    const response = await request(context.app).get(`/api/v1/recordings/${id}/audio`).expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    // 响应里不能出现任何本机路径痕迹。
    expect(JSON.stringify(response.body)).not.toContain('package.json');
  });

  it('录音 id 中的穿越片段不会命中数据库记录', async () => {
    await request(context.app)
      .get('/api/v1/recordings/..%2F..%2Fpackage.json/audio')
      .expect(404);
    await request(context.app).get('/api/v1/recordings/..%2F..%2Fpackage.json').expect(404);
  });
});

describe('XSS 防护', () => {
  it('标题与知识点里的脚本标签原样存储，但响应为 JSON 且带 nosniff', async () => {
    const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const upload = await request(context.app)
      .post('/api/v1/recordings')
      .field('title', payload)
      .field('language', 'zh-CN')
      .attach('audio', AUDIO_BYTES, { filename: 'lecture.mp3', contentType: 'audio/mpeg' })
      .expect(201);
    expect(upload.body.data.title).toBe(payload);

    const detail = await request(context.app)
      .get(`/api/v1/recordings/${upload.body.data.id}`)
      .expect(200);
    expect(detail.headers['content-type']).toMatch(/application\/json/);
    expect(detail.headers['x-content-type-options']).toBe('nosniff');
    // 服务端不做 HTML 转义（前端 React 默认转义），但要确保没有被当成 HTML 返回。
    expect(detail.body.data.title).toBe(payload);
  });

  it('知识点/待办文本中的脚本标签按原文返回，不改写也不执行载体', async () => {
    const id = 'xss-kp';
    await createRecordingWithPath(id, `recordings/${id}/original.mp3`);
    await context.db.knowledgePoint.create({
      data: {
        id: 'xss-kp-1',
        recordingId: id,
        title: '<svg onload=alert(1)>',
        content: '<script>document.cookie</script>',
        sortOrder: 0,
      },
    });

    const list = await request(context.app)
      .get(`/api/v1/recordings/${id}/knowledge-points`)
      .expect(200);
    expect(list.headers['content-type']).toMatch(/application\/json/);
    expect(list.body.data[0].title).toBe('<svg onload=alert(1)>');
  });
});

describe('错误响应脱敏', () => {
  it('未知异常只返回统一错误码，不含异常消息、栈或路径', async () => {
    const response = await request(context.app)
      .patch(`/api/v1/knowledge-points/${MISSING_ID}`)
      .send({ title: 'x' })
      .expect(404);

    const raw = JSON.stringify(response.body);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(raw).not.toContain('at ');
    expect(raw).not.toContain('D:\\');
    expect(raw).not.toContain('node_modules');
  });

  it('未知路由 404 不泄漏已注册路由或文件路径', async () => {
    const response = await request(context.app).get('/api/v1/../../etc/passwd').expect(404);
    const raw = JSON.stringify(response.body);
    expect(raw).not.toContain('etc/passwd');
    expect(raw).not.toContain('apps');
  });
});