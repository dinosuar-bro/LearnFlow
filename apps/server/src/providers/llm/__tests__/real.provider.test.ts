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
    const error = await expectProviderError(
      provider.completeJson({ systemPrompt: 's', userPrompt: 'u' }),
    );
    expect(error.kind).toBe('invalid_response');
    expect(error.message).toContain('不是合法 JSON');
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