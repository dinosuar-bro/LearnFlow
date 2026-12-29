import { describe, expect, it } from 'vitest';
import { LlmProviderError } from '../../providers/llm/index.js';
import { AsrProviderError } from '../../providers/asr/index.js';
import { classifyFailure, runConnectionTest } from '../provider-connection-test.service.js';
import { extractionSystemPrompt } from '../prompts/extract-v1.js';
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
    [401, 'Incorrect API key provided', 'auth'],
    [402, 'insufficient balance', 'auth'],
    [403, 'Illegal operation.', 'permission'],
    [403, 'forbidden', 'permission'],
    [403, 'This model is not enabled for your account', 'permission'],
    [403, 'invalid api key', 'auth'],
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

  it('403 带「模型不支持」措辞时归到 permission，而不是误报密钥无效', () => {
    const error = new AsrProviderError('ASR 服务返回 403：Illegal operation.', {
      kind: 'client',
      retryable: false,
      status: 403,
      reason: 'Illegal operation.',
    });
    expect(classifyFailure(error)).toBe('permission');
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
          JSON.stringify({
            knowledgePoints: [],
            todos: [{ title: '复习链表', detail: null }],
            flashcards: [],
          }),
        );
      },
    });

    expect(authorization).toBe(`Bearer ${API_KEY}`);
    expect(result).toMatchObject({
      kind: 'llm',
      status: 'ok',
      reason: null,
      model: 'deepseek-chat',
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('只回纯文本时判为连接成功（抽取链路有兜底）', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () => llmBody('你好，我是模型'),
    });

    expect(result).toMatchObject({ status: 'ok', reason: null });
    expect(result.message).toContain('纯文本');
  });

  it('JSON 缺必需字段时判失败，并带上缺失的字段名', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () => llmBody(JSON.stringify({ knowledgePoints: [] })),
    });

    expect(result.status).toBe('failed');
    expect(result.reason).toBe('response');
    expect(result.message).toContain('todos');
  });

  it('401 时提示鉴权问题并附上供应商原文', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'Authentication Fails' } }), {
          status: 401,
        }),
    });

    expect(result.status).toBe('failed');
    expect(result.reason).toBe('auth');
    expect(result.message).toContain('鉴权');
    expect(result.message).toContain('Authentication Fails');
  });

  it('错误响应不包含密钥本身', async () => {
    const result = await runConnectionTest('llm', target, {
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it('请求用的是正式抽取的同一份提示词（含字段契约）', async () => {
    let sentSystemPrompt = '';
    await runConnectionTest('llm', target, {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        sentSystemPrompt = body.messages.find((item) => item.role === 'system')?.content ?? '';
        return llmBody(JSON.stringify({ knowledgePoints: [], todos: [], flashcards: [] }));
      },
    });

    expect(sentSystemPrompt).toBe(extractionSystemPrompt());
    // 漏了字段说明，模型就会漏 todos[].title，进而被校验误判成「模型不可用」。
    expect(sentSystemPrompt).toContain('todos');
    expect(sentSystemPrompt).toContain('title');
  });
});

describe('runConnectionTest / asr', () => {
  it('语音接口返回文本时判定成功', async () => {
    const result = await runConnectionTest(
      'asr',
      { ...target, model: 'whisper-1' },
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ text: '你好', segments: [{ start: 0, end: 1, text: '你好' }] }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          ),
      },
    );

    expect(result).toMatchObject({ kind: 'asr', status: 'ok', model: 'whisper-1' });
  });

  it('探针是带内容的语音，返回空文本说明该模型处理不了，判失败并指向换模型', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () => new Response(JSON.stringify({ text: '' }), { status: 200 }),
    });
    expect(result.status).toBe('failed');
    expect(result.reason).toBe('response');
    expect(result.message).toContain('换清单里的其他语音模型');
  });

  it('返回空分段列表（星火 ASR 的形态）同样判失败', async () => {
    const result = await runConnectionTest('asr', target, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ text: '', segments: [] }), { status: 200 }),
    });
    expect(result.status).toBe('failed');
    expect(result.reason).toBe('response');
  });

  it('上传的是带内容的语音探针，不是静音', async () => {
    let uploaded: Uint8Array | null = null;
    await runConnectionTest('asr', target, {
      fetchImpl: async (_url, init) => {
        const file = (init?.body as FormData).get('file');
        uploaded = new Uint8Array(await (file as Blob).arrayBuffer());
        return new Response(
          JSON.stringify({ text: '探针', segments: [{ start: 0, end: 1, text: '探针' }] }),
          { status: 200 },
        );
      },
    });

    // 跳过 44 字节 WAV 头，逐样本检查是否有非零振幅：静音探针会让每个模型都返回空文本。
    const pcm = uploaded!.subarray(44);
    let peak = 0;
    for (let index = 0; index + 1 < pcm.length; index += 2) {
      const value = new DataView(pcm.buffer, pcm.byteOffset + index, 2).getInt16(0, true);
      peak = Math.max(peak, Math.abs(value));
    }
    expect(peak).toBeGreaterThan(1_000);
  });

  it('模型不提供时间戳时，成功文案要说明无法按句定位', async () => {
    const result = await runConnectionTest('asr', { ...target, model: 'FunAudioLLM/SenseVoiceSmall' }, {
      fetchImpl: async () => new Response(JSON.stringify({ text: '线性表' }), { status: 200 }),
    });
    expect(result.status).toBe('ok');
    expect(result.message).toContain('不提供时间戳');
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

  it('把对话模型填进语音接口时（硅基流动 403 Illegal operation）判 permission 而非 auth', async () => {
    const result = await runConnectionTest(
      'asr',
      { ...target, model: 'deepseek-ai/DeepSeek-V4-Flash' },
      {
        fetchImpl: async () =>
          new Response(JSON.stringify({ code: 30000, message: 'Illegal operation.' }), {
            status: 403,
          }),
      },
    );

    expect(result).toMatchObject({ status: 'failed', reason: 'permission' });
    // 结论必须落在「模型填错」上，不能让人去换密钥。
    expect(result.message).toContain('模型');
    expect(result.message).not.toContain('鉴权失败');
    expect(result.message).toContain('Illegal operation');
  });
});
