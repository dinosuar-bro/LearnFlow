import { describe, expect, it } from 'vitest';
import { createOpenAiCompatibleLlmProvider } from '../real.provider.js';
import {
  DEFAULT_LLM_TEMPERATURE,
  LlmProviderError,
  type FetchLike,
  type LlmProvider,
} from '../types.js';

const API_KEY = 'secret-llm-key';

function createProvider(fetchImpl: FetchLike): LlmProvider {
  return createOpenAiCompatibleLlmProvider({
    baseUrl: 'https://api.deepseek.com/v1/',
    apiKey: API_KEY,
    model: 'deepseek-chat',
    timeoutMs: 5_000,
    fetchImpl,
  });
}

function jsonResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: 'assistant', content: JSON.stringify(content) } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

async function expectProviderError(promise: Promise<unknown>): Promise<LlmProviderError> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof LlmProviderError)) {
      throw error;
    }
    return error;
  }
  throw new Error('预期 provider 抛错，但请求成功');
}

interface CapturedRequestBody {
  model: string;
  messages: Array<{ role: string; content: string }>;
  response_format: { type: string };
  temperature: number;
  stream: boolean;
  max_tokens?: number;
}

describe('createOpenAiCompatibleLlmProvider', () => {
  it('按 OpenAI 兼容协议发起 JSON 模式请求', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const payload = { knowledgePoints: [], todos: [], flashcards: [] };

    const provider = createProvider(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return jsonResponse(payload);
    });

    const result = await provider.completeJson({
      systemPrompt: '你是学习助手',
      userPrompt: '转写文本',
    });

    expect(capturedUrl).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(capturedInit?.method).toBe('POST');

    const headers = new Headers(capturedInit?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(headers.get('content-type')).toBe('application/json');

    const body = JSON.parse(String(capturedInit?.body)) as CapturedRequestBody;
    expect(body.model).toBe('deepseek-chat');
    expect(body.messages).toEqual([
      { role: 'system', content: '你是学习助手' },
      { role: 'user', content: '转写文本' },
    ]);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.temperature).toBe(DEFAULT_LLM_TEMPERATURE);
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBeUndefined();
    expect(result).toEqual(payload);
  });

  it('允许覆盖 temperature 并透传 max_tokens', async () => {
    let capturedInit: RequestInit | undefined;
    const provider = createProvider(async (_url, init) => {
      capturedInit = init;
      return jsonResponse({ ok: true });
    });

    await provider.completeJson({
      systemPrompt: 's',
      userPrompt: 'u',
      temperature: 0.5,
      maxOutputTokens: 2_000,
    });

    const body = JSON.parse(String(capturedInit?.body)) as CapturedRequestBody;
    expect(body.temperature).toBe(0.5);
    expect(body.max_tokens).toBe(2_000);
  });

  it('配置 extraBody 时把 SiliconFlow 扩展字段并入请求体', async () => {
    let capturedInit: RequestInit | undefined;
    const provider = createOpenAiCompatibleLlmProvider({
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: API_KEY,
      model: 'deepseek-ai/DeepSeek-V4-Flash',
      timeoutMs: 5_000,
      extraBody: { enable_thinking: false },
      fetchImpl: async (_url, init) => {
        capturedInit = init;
        return jsonResponse({ ok: true });
      },
    });

    await provider.completeJson({ systemPrompt: 's', userPrompt: 'u' });

    const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    expect(body.enable_thinking).toBe(false);
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('未配置 extraBody 时不发送供应商扩展字段', async () => {
    let capturedInit: RequestInit | undefined;
    const provider = createProvider(async (_url, init) => {
      capturedInit = init;
      return jsonResponse({ ok: true });
    });

    await provider.completeJson({ systemPrompt: 's', userPrompt: 'u' });

    const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty('enable_thinking');
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('网络异常标记为可重试', async () => {
    const provider = createProvider(async () => {
      throw new TypeError('fetch failed');
    });

    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('network');
    expect(error.retryable).toBe(true);
  });

  it('超时标记为可重试', async () => {
    const provider = createProvider(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });

    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('timeout');
    expect(error.retryable).toBe(true);
  });

  it('429/5xx/409 标记为可重试', async () => {
    for (const status of [429, 503, 409]) {
      const provider = createProvider(async () => new Response('', { status }));
      const error = await expectProviderError(
        provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
      );
      expect(error.retryable).toBe(true);
      expect(error.status).toBe(status);
    }
  });

  it('401 不可重试且不泄漏密钥', async () => {
    const provider = createProvider(async () => new Response('', { status: 401 }));
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('client');
    expect(error.retryable).toBe(false);
    expect(error.status).toBe(401);
    expect(error.message).not.toContain(API_KEY);
  });

  it('402 余额不足不可重试，并把供应商原因带进消息', async () => {
    const provider = createProvider(
      async () =>
        new Response(
          JSON.stringify({ code: 30001, message: 'Sorry, your account balance is insufficient' }),
          { status: 402 },
        ),
    );
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('client');
    expect(error.retryable).toBe(false);
    expect(error.status).toBe(402);
    expect(error.message).toContain('30001');
    expect(error.message).toContain('balance is insufficient');
  });

  it('OpenAI 风格嵌套 error.message 也带进消息', async () => {
    const provider = createProvider(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: 'invalid_api_key', message: 'Invalid token: unknown token' },
          }),
          { status: 401 },
        ),
    );
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.reason).toContain('Invalid token');
    expect(error.message).toContain('invalid_api_key');
  });

  it('非 JSON 错误体不把原文写进消息', async () => {
    const provider = createProvider(
      async () => new Response('<html>gateway error</html>', { status: 502 }),
    );
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.retryable).toBe(true);
    expect(error.message).toBe('LLM 服务返回 502');
  });

  it('供应商原因截断到 140 字以内', async () => {
    const noisy = 'x'.repeat(500);
    const provider = createProvider(
      async () => new Response(JSON.stringify({ code: 20015, message: noisy }), { status: 400 }),
    );
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.message.length).toBeLessThanOrEqual('LLM 服务返回 400：'.length + 140);
  });

  it('响应体不是合法 JSON 时不重试', async () => {
    const provider = createProvider(async () => new Response('not-json', { status: 200 }));
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('invalid_response');
    expect(error.retryable).toBe(false);
  });

  it('模型内容不是合法 JSON 时不重试', async () => {
    const provider = createProvider(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{}\n```' } }] }), {
          status: 200,
        }),
    );
    await expect(provider.completeJson({ systemPrompt: 's', userPrompt: 'u' })).resolves.toEqual(
      {},
    );
  });

  it('前后带解释时截取最外层 JSON 对象', async () => {
    const provider = createProvider(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '好的，结果如下：\n{"knowledgePoints":[],"todos":[],"flashcards":[]}\n如需调整请告诉我。',
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    await expect(provider.completeJson({ systemPrompt: 's', userPrompt: 'u' })).resolves.toEqual({
      knowledgePoints: [],
      todos: [],
      flashcards: [],
    });
  });

  it('截取 JSON 时不把字符串里的括号当成结构', async () => {
    const provider = createProvider(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '结果：{"todos":[{"title":"复习{a}与[b]","detail":null,"flashcards":[]}],"flashcards":[],"knowledgePoints":[]}',
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const payload = (await provider.completeJson({
      systemPrompt: 's',
      userPrompt: 'u',
    })) as { todos: Array<{ title: string }> };
    expect(payload.todos[0]?.title).toBe('复习{a}与[b]');
  });

  it('只回一段纯文字时按字符串返回，而不是抛 invalid_response', async () => {
    const provider = createProvider(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '你好，我是模型' } }] }), {
          status: 200,
        }),
    );
    await expect(provider.completeJson({ systemPrompt: 's', userPrompt: 'u' })).resolves.toBe(
      '你好，我是模型',
    );
  });

  it('缺少 choices / message / content 时按非法响应处理', async () => {
    const payloads: unknown[] = [
      {},
      { choices: [] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: '   ' } }] },
      { choices: [{ message: { content: 42 } }] },
    ];

    for (const payload of payloads) {
      const provider = createProvider(
        async () => new Response(JSON.stringify(payload), { status: 200 }),
      );
      const error = await expectProviderError(
        provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
      );
      expect(error.kind).toBe('invalid_response');
      expect(error.retryable).toBe(false);
    }
  });
});
