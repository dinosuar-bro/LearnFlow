import { describe, expect, it } from 'vitest';
import { createAsrProvider, isAsrConfiguredForReal } from '../index.js';

describe('createAsrProvider', () => {
  it('默认 mock 配置返回 mock provider', () => {
    const provider = createAsrProvider({ provider: 'mock' });
    expect(provider.name).toBe('mock');
    expect(provider.model).toBe('mock-asr-v1');
  });

  it('OpenAI 兼容配置返回对应 provider', () => {
    const provider = createAsrProvider({
      provider: 'openai-compatible',
      baseUrl: 'https://asr.example.com/v1',
      apiKey: 'test-key',
      model: 'whisper-1',
      timeoutMs: 5_000,
      fetchImpl: async () => new Response('{}'),
    });
    expect(provider.name).toBe('openai-compatible');
    expect(provider.model).toBe('whisper-1');
  });

  it('缺少 ASR_BASE_URL 时立即报错', () => {
    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: '  ',
        apiKey: 'test-key',
        model: 'whisper-1',
        timeoutMs: 5_000,
      }),
    ).toThrow('ASR_BASE_URL');
  });

  it('缺少 ASR_API_KEY 时立即报错', () => {
    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: 'https://asr.example.com/v1',
        apiKey: '',
        model: 'whisper-1',
        timeoutMs: 5_000,
      }),
    ).toThrow('ASR_API_KEY');
  });

  it('缺少 ASR_MODEL 时立即报错', () => {
    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: 'https://asr.example.com/v1',
        apiKey: 'test-key',
        model: '',
        timeoutMs: 5_000,
      }),
    ).toThrow('ASR_MODEL');
  });

  it('非法 base URL 或超时时间被拒绝', () => {
    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: 'not-a-url',
        apiKey: 'test-key',
        model: 'whisper-1',
        timeoutMs: 5_000,
      }),
    ).toThrow('ASR_BASE_URL 不是合法的 URL');

    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: 'ftp://asr.example.com/v1',
        apiKey: 'test-key',
        model: 'whisper-1',
        timeoutMs: 5_000,
      }),
    ).toThrow('ASR_BASE_URL 必须以 http:// 或 https:// 开头');

    expect(() =>
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: 'https://asr.example.com/v1',
        apiKey: 'test-key',
        model: 'whisper-1',
        timeoutMs: 0,
      }),
    ).toThrow('ASR_TIMEOUT_MS');
  });

  it('未知 provider 明确报错', () => {
    expect(() => createAsrProvider({ provider: 'unknown' } as never)).toThrow(
      '未知的 ASR provider',
    );
  });
});

describe('isAsrConfiguredForReal', () => {
  it('默认配置是 mock，不算真实转写', () => {
    expect(isAsrConfiguredForReal()).toBe(false);
  });
});
