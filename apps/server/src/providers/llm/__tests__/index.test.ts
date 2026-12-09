import { describe, expect, it } from 'vitest';
import { createLlmProvider } from '../index.js';

describe('createLlmProvider', () => {
  it('默认 mock 配置返回 mock provider', () => {
    const provider = createLlmProvider({ provider: 'mock' });
    expect(provider.name).toBe('mock');
    expect(provider.model).toBe('mock-llm-v1');
  });

  it('OpenAI 兼容配置返回对应 provider', () => {
    const provider = createLlmProvider({
      provider: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-key',
      model: 'deepseek-chat',
      timeoutMs: 5_000,
      fetchImpl: async () => new Response('{}'),
    });
    expect(provider.name).toBe('openai-compatible');
    expect(provider.model).toBe('deepseek-chat');
  });

  it('缺少 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL 时立即报错', () => {
    const base = {
      provider: 'openai-compatible' as const,
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-key',
      model: 'deepseek-chat',
      timeoutMs: 5_000,
    };

    expect(() => createLlmProvider({ ...base, baseUrl: '  ' })).toThrow('LLM_BASE_URL');
    expect(() => createLlmProvider({ ...base, apiKey: '' })).toThrow('LLM_API_KEY');
    expect(() => createLlmProvider({ ...base, model: ' ' })).toThrow('LLM_MODEL');
  });

  it('非法 base URL、超时时间与 temperature 被拒绝', () => {
    const base = {
      provider: 'openai-compatible' as const,
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-key',
      model: 'deepseek-chat',
      timeoutMs: 5_000,
    };

    expect(() => createLlmProvider({ ...base, baseUrl: 'not-a-url' })).toThrow(
      'LLM_BASE_URL 不是合法的 URL',
    );
    expect(() => createLlmProvider({ ...base, baseUrl: 'ftp://api.example.com' })).toThrow(
      'LLM_BASE_URL 必须以 http:// 或 https:// 开头',
    );
    expect(() => createLlmProvider({ ...base, timeoutMs: 0 })).toThrow('LLM_TIMEOUT_MS');
    expect(() => createLlmProvider({ ...base, temperature: -1 })).toThrow('temperature');
    expect(() => createLlmProvider({ ...base, temperature: 3 })).toThrow('temperature');
  });

  it('未知 provider 明确报错', () => {
    expect(() => createLlmProvider({ provider: 'unknown' } as never)).toThrow(
      '未知的 LLM provider',
    );
  });
});