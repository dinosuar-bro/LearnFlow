import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';

const app = createApp();

describe('HTTP 基础能力', () => {
  it('GET /api/v1/health 返回统一成功体与 request id', async () => {
    const response = await request(app).get('/api/v1/health').expect(200);

    expect(response.body).toEqual({ data: { status: 'ok' } });
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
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
