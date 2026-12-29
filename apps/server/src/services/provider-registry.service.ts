import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';
import { createAsrProviderFromConfig, type AsrProvider } from '../providers/asr/index.js';
import { createLlmProviderFromConfig, type LlmProvider } from '../providers/llm/index.js';
import type { SettingsService } from './settings.service.js';

/**
 * provider 单例的「按版本缓存」。
 *
 * 网页保存配置后不需要重启进程：每次取用都与当前版本号比对，变了才重建实例。
 * 版本号在保存成功时才自增，因此：
 * - 正在跑的任务持有的是旧实例，会话中途不会换密钥（避免「转写成功、整理换账号」这类错配）；
 * - 保存后的下一个任务自动用上新配置。
 */

export interface ProviderRegistry {
  asr(): AsrProvider;
  llm(): LlmProvider;
  /** 与下一次任务将取用的模式一致，但不创建 provider，避免顺手触发启动日志。 */
  modes(): { asr: 'mock' | 'real'; llm: 'mock' | 'real' };
  /** 保存成功后调用，使下一次取用重建实例。 */
  invalidate(): void;
}

export interface ProviderRegistryOptions {
  settings: SettingsService;
  /** 测试注入固定实例；注入后不再跟随配置变化。 */
  fixed?: { asr?: AsrProvider; llm?: LlmProvider };
}

export function createProviderRegistry(options: ProviderRegistryOptions): ProviderRegistry {
  const { settings, fixed } = options;
  let version = 0;
  let asrCache: { version: number; provider: AsrProvider } | null = null;
  let llmCache: { version: number; provider: LlmProvider } | null = null;

  function isReal(kind: 'asr' | 'llm'): boolean {
    const fixedProvider = fixed?.[kind];
    const cache = kind === 'asr' ? asrCache : llmCache;
    if (fixedProvider) {
      return fixedProvider.name !== 'mock';
    }
    if (cache?.version === version) {
      return cache.provider.name !== 'mock';
    }
    return settings.resolve(kind).mode === 'openai-compatible' && settings.getDto()[kind].ready;
  }

  return {
    asr(): AsrProvider {
      if (fixed?.asr) {
        return fixed.asr;
      }
      if (asrCache?.version === version) {
        return asrCache.provider;
      }
      const resolved = settings.resolve('asr');
      const provider = createAsrProviderFromConfig({
        provider: resolved.mode,
        baseUrl: resolved.settings.baseUrl,
        apiKey: resolved.settings.apiKey,
        model: resolved.settings.model,
        timeoutMs: env.asrTimeoutMs,
      });
      asrCache = { version, provider };
      logger.info('provider_created', {
        kind: 'asr',
        mode: resolved.mode,
        model: resolved.settings.model,
      });
      return provider;
    },

    llm(): LlmProvider {
      if (fixed?.llm) {
        return fixed.llm;
      }
      if (llmCache?.version === version) {
        return llmCache.provider;
      }
      const resolved = settings.resolve('llm');
      const provider = createLlmProviderFromConfig({
        provider: resolved.mode,
        baseUrl: resolved.settings.baseUrl,
        apiKey: resolved.settings.apiKey,
        model: resolved.settings.model,
        timeoutMs: env.llmTimeoutMs,
      });
      llmCache = { version, provider };
      logger.info('provider_created', {
        kind: 'llm',
        mode: resolved.mode,
        model: resolved.settings.model,
      });
      return provider;
    },

    modes(): { asr: 'mock' | 'real'; llm: 'mock' | 'real' } {
      return {
        asr: isReal('asr') ? 'real' : 'mock',
        llm: isReal('llm') ? 'real' : 'mock',
      };
    },

    invalidate(): void {
      version += 1;
    },
  };
}
