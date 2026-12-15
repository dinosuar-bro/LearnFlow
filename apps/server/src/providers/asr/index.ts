import { env } from '../../config/env.js';
import { createMockAsrProvider } from './mock.provider.js';
import { createOpenAiCompatibleAsrProvider } from './real.provider.js';
import type { AsrProvider, FetchLike } from './types.js';

export type AsrProviderName = 'mock' | 'openai-compatible';

export type AsrProviderConfig =
  | { provider: 'mock' }
  | {
      provider: 'openai-compatible';
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs: number;
      fetchImpl?: FetchLike;
    };

function requireConfigured(value: string, envName: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`ASR_PROVIDER=openai-compatible 时必须配置 ${envName}`);
  }
  return trimmed;
}

function assertHttpUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('ASR_BASE_URL 不是合法的 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('ASR_BASE_URL 必须以 http:// 或 https:// 开头');
  }
}

function assertTimeout(value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('ASR_TIMEOUT_MS 必须是正整数');
  }
}

/**
 * 按配置创建 ASR 提供方。默认 mock；真实供应商使用 OpenAI 兼容协议，
 * 缺少 URL/密钥/模型时在创建阶段直接报错，避免运行到任务里才失败。
 */
export function createAsrProvider(config: AsrProviderConfig): AsrProvider {
  switch (config.provider) {
    case 'mock':
      return createMockAsrProvider();

    case 'openai-compatible': {
      const baseUrl = requireConfigured(config.baseUrl, 'ASR_BASE_URL');
      const apiKey = requireConfigured(config.apiKey, 'ASR_API_KEY');
      const model = requireConfigured(config.model, 'ASR_MODEL');
      assertHttpUrl(baseUrl);
      assertTimeout(config.timeoutMs);

      return createOpenAiCompatibleAsrProvider({
        baseUrl,
        apiKey,
        model,
        timeoutMs: config.timeoutMs,
        ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      });
    }

    default: {
      const exhaustive: never = config;
      throw new Error(`未知的 ASR provider：${String(exhaustive)}`);
    }
  }
}

export function createAsrProviderFromEnv(): AsrProvider {
  if (env.asrProvider === 'mock') {
    return createAsrProvider({ provider: 'mock' });
  }
  return createAsrProvider({
    provider: 'openai-compatible',
    baseUrl: env.asrBaseUrl,
    apiKey: env.asrApiKey,
    model: env.asrModel,
    timeoutMs: env.asrTimeoutMs,
  });
}

export { createMockAsrProvider } from './mock.provider.js';
export { createOpenAiCompatibleAsrProvider } from './real.provider.js';
export * from './types.js';
