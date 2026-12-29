import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../app.js';
import { emptyStoredSettings, type StoredSettings } from '../services/settings-store.service.js';

const SECRET = 'sk-live-should-never-be-returned-9876';

let stored: StoredSettings;

function realConfig(secret = SECRET): StoredSettings {
  return {
    version: 1,
    llm: {
      mode: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      apiKey: secret,
      model: 'deepseek-chat',
    },
    asr: {
      mode: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: secret,
      model: 'FunAudioLLM/SenseVoiceSmall',
    },
  };
}

/**
 * 每个用例独立实例：配置缓存是实例级的，
 * 共用一个实例时「先 GET 后改 stored」会被缓存挡住，测不出真实行为。
 * 这里不建数据库连接：本组用例只访问 settings / health。
 */
async function createRuntime(initial: StoredSettings = emptyStoredSettings()): Promise<AppRuntime> {
  stored = initial;
  const runtime = createAppRuntime({
    settingsStore: () => stored,
    settingsTestIntervalMs: 0,
    uploadDir: join(tmpdir(), 'learnflow-settings-api'),
  });
  await runtime.settings.bootstrap();
  return runtime;
}

describe('模型配置接口', () => {
  it('GET 返回打码配置，响应绝不包含明文密钥', async () => {
    const context = await createRuntime(realConfig());

    const response = await request(context.app).get('/api/v1/settings').expect(200);

    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body.data.llm).toMatchObject({
      mode: 'openai-compatible',
      apiKeyMasked: 'sk-****9876',
      ready: true,
    });
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
  });

  it('保存新密钥后只回显打码值，健康检查立刻反映新模式', async () => {
    const context = await createRuntime();

    const before = await request(context.app).get('/api/v1/health').expect(200);
    expect(before.body.data.providers).toEqual({ asr: 'mock', llm: 'mock' });

    const saved = await request(context.app)
      .put('/api/v1/settings')
      .send({
        llm: {
          mode: 'openai-compatible',
          baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
          apiKey: SECRET,
          model: 'deepseek-ai/DeepSeek-V4-Flash',
        },
      })
      .expect(200);

    // 粘贴完整端点时自动裁回基础地址
    expect(saved.body.data.llm.baseUrl).toBe('https://api.siliconflow.cn/v1');
    expect(saved.body.data.llm.apiKeyMasked).toBe('sk-****9876');
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);

    const after = await request(context.app).get('/api/v1/health').expect(200);
    expect(after.body.data.providers).toEqual({ asr: 'mock', llm: 'real' });
  });

  it('两个环节配置齐备后均可用；清空密钥或恢复配置后立即反映', async () => {
    stored = realConfig();
    const runtime = createAppRuntime({
      settingsStore: () => stored,
      settingsTestIntervalMs: 0,
      uploadDir: join(tmpdir(), 'learnflow-settings-api'),
    });
    await runtime.settings.bootstrap();
    const beforeUse = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(beforeUse.body.data.providers).toEqual({ asr: 'real', llm: 'real' });

    await request(runtime.app).post('/api/v1/recordings').expect(400);
    const ready = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(ready.body.data.providers).toEqual({ asr: 'real', llm: 'real' });

    await request(runtime.app).put('/api/v1/settings').send({
      asr: { mode: 'keep', baseUrl: 'https://api.siliconflow.cn/v1', apiKey: '', model: 'FunAudioLLM/SenseVoiceSmall' },
    }).expect(200);
    const afterClear = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(afterClear.body.data.providers).toEqual({ asr: 'mock', llm: 'real' });

    await request(runtime.app).delete('/api/v1/settings').expect(200);
    const reset = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(reset.body.data.providers).toEqual({ asr: 'mock', llm: 'mock' });
  });

  it('真实模式缺密钥时不算就绪，补齐密钥后无需等任务启动就恢复真实模式', async () => {
    const config = realConfig();
    config.llm.apiKey = '';
    stored = config;
    const runtime = createAppRuntime({
      settingsStore: () => stored,
      settingsTestIntervalMs: 0,
      uploadDir: join(tmpdir(), 'learnflow-settings-api'),
    });
    await runtime.settings.bootstrap();
    const before = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(before.body.data.providers).toEqual({ asr: 'real', llm: 'mock' });

    await request(runtime.app).put('/api/v1/settings').send({
      llm: { mode: 'keep', baseUrl: config.llm.baseUrl, apiKey: SECRET, model: config.llm.model },
    }).expect(200);

    const after = await request(runtime.app).get('/api/v1/health').expect(200);
    expect(after.body.data.providers).toEqual({ asr: 'real', llm: 'real' });
    expect(JSON.stringify(after.body)).not.toContain(SECRET);
  });

  it('保存非法配置返回 400 与字段明细，且不改变当前配置', async () => {
    const context = await createRuntime();
    const response = await request(context.app)
      .put('/api/v1/settings')
      .send({
        asr: { mode: 'openai-compatible', baseUrl: 'ftp://bad', apiKey: 'x', model: '' },
      })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const fields = (response.body.error.details as Array<{ field: string }>).map((item) => item.field);
    expect(fields).toEqual(expect.arrayContaining(['asr.baseUrl', 'asr.apiKey', 'asr.model']));

    const current = await request(context.app).get('/api/v1/settings').expect(200);
    expect(current.body.data.asr.mode).toBe('mock');
  });

  it('mode 取值非法时返回 400', async () => {
    const context = await createRuntime();
    const response = await request(context.app)
      .put('/api/v1/settings')
      .send({ llm: { mode: 'real', baseUrl: '', model: '' } })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('请求体不是对象或为空时返回 400', async () => {
    const context = await createRuntime();
    await request(context.app).put('/api/v1/settings').send([1, 2, 3]).expect(400);
    await request(context.app).put('/api/v1/settings').send({}).expect(400);
  });

  it('超长字段被拒绝而不是被截断', async () => {
    const context = await createRuntime();
    const response = await request(context.app)
      .put('/api/v1/settings')
      .send({ llm: { mode: 'mock', baseUrl: 'x'.repeat(600), model: '' } })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('DELETE 清除网页配置并回退到 .env（测试环境为 mock）', async () => {
    const context = await createRuntime(realConfig());

    const cleared = await request(context.app).delete('/api/v1/settings').expect(200);
    expect(cleared.body.data.llm.mode).toBe('mock');
    expect(JSON.stringify(cleared.body)).not.toContain(SECRET);

    const health = await request(context.app).get('/api/v1/health').expect(200);
    expect(health.body.data.providers).toEqual({ asr: 'mock', llm: 'mock' });
  });

  it('测试连接：kind 非法返回 400，演示模式返回 not_configured', async () => {
    const context = await createRuntime();
    await request(context.app)
      .post('/api/v1/settings/test')
      .send({ kind: 'vision', mode: 'mock', baseUrl: '', model: '' })
      .expect(400);

    const response = await request(context.app)
      .post('/api/v1/settings/test')
      .send({ kind: 'llm', mode: 'mock', baseUrl: '', model: '' })
      .expect(200);
    expect(response.body.data).toMatchObject({ kind: 'llm', status: 'not_configured' });
  });

  it('测试连接：真实 provider 网络失败时返回 failed 而非 500', async () => {
    const context = await createRuntime();
    const response = await request(context.app)
      .post('/api/v1/settings/test')
      .send({
        kind: 'llm',
        mode: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: SECRET,
        model: 'deepseek-chat',
      })
      .expect(200);

    expect(response.body.data.status).toBe('failed');
    expect(['network', 'auth', 'endpoint', 'response', 'timeout']).toContain(
      response.body.data.reason,
    );
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
  });

  it('测试连接不会把密钥写进配置或后续响应', async () => {
    const context = await createRuntime();
    const failed = await request(context.app)
      .post('/api/v1/settings/test')
      .send({
        kind: 'asr',
        mode: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: SECRET,
        model: 'm-1',
      })
      .expect(200);
    expect(failed.body.data.status).toBe('failed');

    const current = await request(context.app).get('/api/v1/settings').expect(200);
    expect(JSON.stringify(current.body)).not.toContain(SECRET);
    expect(current.body.data.asr.apiKeyMasked).toBeNull();
  });
});
