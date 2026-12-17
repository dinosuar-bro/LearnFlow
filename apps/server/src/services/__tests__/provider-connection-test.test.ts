import { describe, expect, it } from 'vitest';
import { LlmProviderError } from '../../providers/llm/index.js';
import { AsrProviderError } from '../../providers/asr/index.js';
import { classifyFailure, runConnectionTest } from '../provider-connection-test.service.js';
import type { StoredProviderSettings } from '../settings-store.service.js';

const API_KEY = 'sk-test-1234567890';

const target: StoredProviderSettings = {
  mode: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: API_KEY,
  model: 'deepseek-chat',
};

function llmBody(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: 'assistant', content } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('classifyFailure', () => {
  it.each([
    [401, 'invalid api key', 'auth'],
    [403, 'forbidden', 'auth'],
    [402, 'insufficient balance', 'auth'],
    [404, 'the model `deepseek-chat` does not exist', 'model'],
    [404, 'Not Found', 'endpoint'],
    [429, 'rate limit', 'rate_limited'],
    [500, 'oops', 'response'],
  ] as const)('HTTP %i / %s → %s', (status, reason, expected) => {
    const error = new LlmProviderError('x', {
      kind: status === 429 ? 'rate_limited' : status >= 500 ? 'server' : 'client',
      retryable: false,
      status,
      reason,
    });
    expect(classifyFailure(error)).toBe(expected);
  });

  it('网络与超时按类型判断，不看状态码', () => {
    const timeout = new LlmProviderError('x', { kind: 'timeout', retryable: true });
    const network = new AsrProviderError('x', { kind: 'network', retryable: true });
    expect(classifyFailure(timeout)).toBe('timeout');
    expect(classifyFailure(network)).toBe('network');
  });

  it('中文「模型不存在」也能识别', () => {
    const error = new AsrProviderError('x', {
      kind: 'client',
      retryable: false,
      status: 400,
      reason: '模型不存在，请检查模型名称',
    });
    expect(classifyFailure(error)).toBe('model');
  });
});

describe('runConnectionTest / llm', () => {
  it('模型返回合法结构时判定成功，且请求头带密钥', async () => {
    let authorization = '';
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async (_url, init) => {
        authorization = new Headers(init?.headers).get('authorization') ?? '';
        return llmBody(
          JSON.stringify({ knowledgePoints: [], todos: [{ title: '复习链表', detail: null }], flashcards: [] }),
        );
      },
    });

    expect(authorization).toBe(`Bearer ${API_KEY}`);
    expect(result).toMatchObject({ kind: 'llm', status: 'ok', reason: null, model: 'deepseek-chat' });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('返回非 JSON 结构时给出「换成支持 JSON 的模型」的提示', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () => llmBody('你好，我是模型'),
    });

    expect(result.status).toBe('failed');
    expect(result.reason).toBe('response');
    expect(result.message).toContain('JSON');
  });

  it('401 时提示密钥问题', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'Authentication Fails' } }), { status: 401 }),
    });

    expect(result.status).toBe('failed');
    expect(result.reason).toBe('auth');
    expect(result.message).toContain('密钥');
  });

  it('错误响应不包含密钥本身', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });
});

describe('runConnectionTest / asr', () => {
  it('语音接口返回文本时判定成功', async () => {
    const result = await runConnectionTest('asr', { ...target, model: 'whisper-1' }, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ text: '你好', segments: [{ start: 0, end: 1, text: '你好' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    expect(result).toMatchObject({ kind: 'asr', status: 'ok', model: 'whisper-1' });
  });

  it('返回空文本被判为不符合契约（与正式链路一致）', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () => new Response(JSON.stringify({ text: '' }), { status: 200 }),
    });
    expect(result.status).toBe('failed');
    expect(result.reason).toBe('response');
    expect(result.message).toContain('模型支持所需能力');
  });

  it('返回分段且文本非空时判定成功', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ text: '第一段', segments: [{ start: 0, end: 0.5, text: '第一段' }] }),
          { status: 200 },
        ),
    });
    expect(result.status).toBe('ok');
  });

  it('模型名不存在时归类为 model', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 404 }),
    });
    expect(result).toMatchObject({ status: 'failed', reason: 'model' });
  });

  it('网络不可达归类为 network', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(result).toMatchObject({ status: 'failed', reason: 'network' });
  });
});
