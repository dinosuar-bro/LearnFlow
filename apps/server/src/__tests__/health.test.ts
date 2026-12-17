import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createApiTestContext } from './support/api-test-context.js';

const app = createApp();

describe('HTTP 基础能力', () => {
  it('GET /api/v1/health 返回统一成功体、数据库状态与 request id', async () => {
    const response = await request(app).get('/api/v1/health').expect(200);

    expect(response.body).toMatchObject({ data: { status: 'ok', db: 'ok' } });
    expect(typeof response.body.data.uptimeSeconds).toBe('number');
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('健康检查返回 provider 模式，前端据此提示演示模式', async () => {
    const response = await request(app).get('/api/v1/health').expect(200);

    expect(response.body.data.providers).toEqual({ asr: 'mock', llm: 'mock' });
  });

  it('透传合法 request id，便于串联日志', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('x-request-id', 'client-request-0001')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('client-request-0001');
  });

  it('未知接口返回 404 与统一错误体', async () => {
    const response = await request(app).get('/api/v1/unknown').expect(404);

    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: '接口不存在' },
    });
  });

  it('非法 JSON 返回 400，不暴露异常栈', async () => {
    const response = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken"')
      .expect(400);

    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: '请求体不是合法的 JSON' },
    });
    expect(JSON.stringify(response.body)).not.toContain('at ');
  });

  it('仅允许配置的前端来源跨域', async () => {
    const allowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const denied = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://evil.example')
      .expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('健康检查数据库探测', () => {
  it('数据库可用时返回 db=ok 与 uptimeSeconds', async () => {
    const context = await createApiTestContext();
    try {
      const response = await request(context.app).get('/api/v1/health').expect(200);
      expect(response.body.data).toMatchObject({ status: 'ok', db: 'ok' });
      expect(typeof response.body.data.uptimeSeconds).toBe('number');
    } finally {
      await context.close();
    }
  }, 120_000);

  it('数据库探测失败返回 503，且不暴露连接串或异常栈', async () => {
    const context = await createApiTestContext();
    try {
      // 用一个必然抛错的 $queryRaw 模拟数据库不可达，验证响应体只暴露状态。
      const brokenApp = createApp({
        db: {
          $queryRaw: async () => {
            throw new Error('connect ECONNREFUSED 127.0.0.1 secret-token=abc');
          },
        } as never,
      });

      const response = await request(brokenApp).get('/api/v1/health').expect(503);
      expect(response.body.data).toMatchObject({ status: 'ok', db: 'error' });

      const raw = JSON.stringify(response.body);
      expect(raw).not.toContain('ECONNREFUSED');
      expect(raw).not.toContain('secret-token');
      expect(raw).not.toContain('at ');
    } finally {
      await context.close();
    }
  }, 120_000);
});
