import { env } from '../../config/env.js';
import { createMockLlmProvider } from './mock.provider.js';
import { createOpenAiCompatibleLlmProvider } from './real.provider.js';
import type { FetchLike, LlmProvider, SiliconFlowExtraBody } from './types.js';

export type LlmProviderName = 'mock' | 'openai-compatible';

export type LlmProviderConfig =
  | { provider: 'mock' }
  | {
      provider: 'openai-compatible';
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs: number;
      temperature?: number;
      /** 供应商扩展参数；只给 SiliconFlow 传，其他供应商留空以免被拒绝。 */
      extraBody?: SiliconFlowExtraBody;
      fetchImpl?: FetchLike;
    };

function requireConfigured(value: string, envName: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`LLM_PROVIDER=openai-compatible 时必须配置 ${envName}`);
  }
  return trimmed;
}

function assertHttpUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('LLM_BASE_URL 不是合法的 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('LLM_BASE_URL 必须以 http:// 或 https:// 开头');
  }
}

function assertTimeout(value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('LLM_TIMEOUT_MS 必须是正整数');
  }
}

function assertTemperature(value: number | undefined): void {
  if (value === undefined) {
    return;
  }
  if (!Number.isFinite(value) || value < 0 || value > 2) {
    throw new Error('LLM temperature 必须是 0～2 之间的数值');
  }
}

/**
 * SiliconFlow 的扩展字段只对它自己的域名有用，其他 OpenAI 兼容供应商多半会因未知字段
 * 返回 400，因此按 baseUrl 判断而非按环境变量名判断。
 */
export function isSiliconFlowBaseUrl(baseUrl: string): boolean {
  try {
    const { hostname } = new URL(baseUrl);
    return (
      hostname === 'api.siliconflow.cn' ||
      hostname === 'api.siliconflow.com' ||
      hostname.endsWith('.siliconflow.cn') ||
      hostname.endsWith('.siliconflow.com')
    );
  } catch {
    return false;
  }
}

/**
 * 按配置创建 LLM 提供方。默认 mock；真实供应商使用 OpenAI 兼容协议，
 * 缺少 URL/密钥/模型时在创建阶段直接报错，避免运行到任务里才失败。
 */
export function createLlmProvider(config: LlmProviderConfig): LlmProvider {
  switch (config.provider) {
    case 'mock':
      return createMockLlmProvider();

    case 'openai-compatible': {
      const baseUrl = requireConfigured(config.baseUrl, 'LLM_BASE_URL');
      const apiKey = requireConfigured(config.apiKey, 'LLM_API_KEY');
      const model = requireConfigured(config.model, 'LLM_MODEL');
      assertHttpUrl(baseUrl);
      assertTimeout(config.timeoutMs);
      assertTemperature(config.temperature);

      return createOpenAiCompatibleLlmProvider({
        baseUrl,
        apiKey,
        model,
        timeoutMs: config.timeoutMs,
        ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
        ...(config.extraBody ? { extraBody: config.extraBody } : {}),
        ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      });
    }

    default: {
      const exhaustive: never = config;
      throw new Error(`未知的 LLM provider：${String(exhaustive)}`);
    }
  }
}

export function createLlmProviderFromEnv(): LlmProvider {
  if (env.llmProvider === 'mock') {
    return createLlmProvider({ provider: 'mock' });
  }
  const extraBody: SiliconFlowExtraBody | undefined = isSiliconFlowBaseUrl(env.llmBaseUrl)
    ? {
        enable_thinking: env.llmThinkingEnabled,
        ...(env.llmThinkingEnabled ? { reasoning_effort: env.llmReasoningEffort } : {}),
      }
    : undefined;
  return createLlmProvider({
    provider: 'openai-compatible',
    baseUrl: env.llmBaseUrl,
    apiKey: env.llmApiKey,
    model: env.llmModel,
    timeoutMs: env.llmTimeoutMs,
    ...(extraBody ? { extraBody } : {}),
  });
}

export { createMockLlmProvider, MOCK_LLM_EXTRACTION } from './mock.provider.js';
export { createOpenAiCompatibleLlmProvider } from './real.provider.js';
export * from './types.js';
