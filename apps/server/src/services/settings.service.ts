import {
  PROVIDER_KIND_LABELS,
  maskApiKey,
  type TestConnectionResultDto,
  type ModelSettingsDto,
  type ProviderKind,
  type ProviderSettingsDto,
  type TestConnectionInput,
  type UpdateModelSettingsInput,
  type UpdateTargetSettingsInput,
} from '@learnflow/shared';
import { env, resolveProviderEnv } from '../config/env.js';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';
import { parseExtractionResult } from '../lib/schema/extraction.js';
import {
  AsrConfigError,
  createAsrProvider,
  createMockAsrProvider,
  type AsrProvider,
} from '../providers/asr/index.js';
import {
  LlmConfigError,
  createLlmProvider,
  createMockLlmProvider,
  type LlmProvider,
} from '../providers/llm/index.js';
import {
  emptyStoredSettings,
  type SettingsStore,
  type StoredProviderSettings,
  type StoredSettings,
} from './settings-store.service.js';
import { runConnectionTest } from './provider-connection-test.service.js';

/**
 * 模型配置的读写、打码与校验。
 *
 * 三层来源，优先级从低到高：代码默认值 → apps/server/.env → data/runtime-settings.json。
 * 只有最外层能在网页里改；`.env` 始终是只读基线，被运行期配置覆盖。
 */

const KINDS: readonly ProviderKind[] = ['llm', 'asr'];
/** 密钥至少 8 位：既排除误粘贴的残片，又不足以拦住任何真实供应商的密钥。 */
const API_KEY_MIN_LENGTH = 8;

interface LoadedSettings {
  stored: StoredSettings;
  /** 磁盘上有可用的配置文件；解析失败按「未保存」处理，但保留原文件。 */
  persisted: boolean;
  persistedError: string | null;
}

/**
 * 用户常把完整的 `.../chat/completions` 粘进「接口地址」。
 * 只在路径以已知端点结尾时裁掉，避免误改 `.../completions/xyz` 这类合法路径。
 */
export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/u, '');
  return trimmed.replace(/\/(?:chat\/completions|audio\/transcriptions|audio\/speech)$/u, '');
}

function validateUrl(value: string, kind: ProviderKind): string | null {
  if (!value) {
    return `请填写${PROVIDER_KIND_LABELS[kind]}服务的接口地址`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '接口地址不是合法的 URL（需以 http:// 或 https:// 开头，通常以 /v1 结尾）';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return '接口地址必须以 http:// 或 https:// 开头';
  }
  if (url.username || url.password) {
    return '接口地址里不要包含账号密码，密钥请填到「API 密钥」';
  }
  return null;
}

/**
 * 合并时把「悬空」的地址补回有效值：上游来源被清掉后，地址不能留在空值上。
 * 例如用户清空了 .env 里的 ASR_BASE_URL，而运行期配置写的是 mock，
 * 这时界面应该看到一个可编辑的真实地址，而不是一个点保存就报错的空串。
 * （ASR 与 LLM 共用同一家 OpenAI 兼容网关，默认值相同。）
 */
const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1';

function fillEmptyBaseUrl(value: string): string {
  return value || DEFAULT_BASE_URL;
}

function validateKey(value: string): string | null {
  if (!value) {
    return '请填写 API 密钥';
  }
  if (/\s/u.test(value)) {
    return 'API 密钥里不应有空格或换行，请重新粘贴';
  }
  if (value.length < API_KEY_MIN_LENGTH) {
    return 'API 密钥长度不足 8 位，请确认粘贴完整';
  }
  return null;
}

/**
 * 对话模型名里才会出现的片段。语音转写模型（whisper / sensevoice / paraformer / asr …）
 * 都不会命中，因此这里只用来识别「明显填错了」的情况，不作为语音模型的准入白名单。
 */
const CHAT_MODEL_PATTERNS: readonly RegExp[] = [
  /deepseek-(chat|reasoner|v\d|coder)/iu,
  /\bgpt-(4|3\.5|5)/iu,
  /^o[134](-|$)/iu,
  /qwen(\d|-(plus|max|turbo|vl))/iu,
  /(^|[/-])(glm|llama|mistral|mixtral|claude|gemini|moonshot|kimi|ernie|yi)(-|$|[\d.:])/iu,
];

/** 明显是对话模型而非语音模型时返回提示语；无法判断返回 null（宁可放过，不误杀自定义模型）。 */
export function detectChatModelAsr(model: string): string | null {
  const normalized = model.trim();
  if (!normalized) {
    return null;
  }
  const hit = CHAT_MODEL_PATTERNS.some((pattern) => pattern.test(normalized));
  if (!hit) {
    return null;
  }
  return `「${normalized}」看起来是对话模型，语音模型不能用它，否则语音接口会返回 403 无权操作；请填写供应商的语音转写模型（如 FunAudioLLM/SenseVoiceSmall、whisper-1）`;
}

/**
 * 用 provider 工厂做最终校验：规则只有一处事实来源，
 * 避免出现「界面放过、重启后起不来」的两套校验。
 */
function providerConfigIssue(kind: ProviderKind, settings: StoredProviderSettings): string[] {
  try {
    if (kind === 'llm') {
      createLlmProvider({
        provider: 'openai-compatible',
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        timeoutMs: env.llmTimeoutMs,
      });
    } else {
      createAsrProvider({
        provider: 'openai-compatible',
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        timeoutMs: env.asrTimeoutMs,
      });
    }
    return [];
  } catch (error) {
    if (error instanceof LlmConfigError || error instanceof AsrConfigError) {
      return [error.message];
    }
    throw error;
  }
}

/** 真实调用所需配置的缺项说明；空数组表示可以调用。 */
export function describeIssues(kind: ProviderKind, settings: StoredProviderSettings): string[] {
  const issues = [
    validateUrl(settings.baseUrl, kind),
    validateKey(settings.apiKey),
    settings.model ? null : '请填写模型名称',
  ].filter((item): item is string => item !== null);

  if (issues.length > 0) {
    return issues;
  }
  // 只提示不阻断：供应商的模型命名太杂，误判成「不能保存」比漏提示更难收拾。
  if (kind === 'asr') {
    const chatModelHint = detectChatModelAsr(settings.model);
    if (chatModelHint) {
      return [chatModelHint];
    }
  }
  return providerConfigIssue(kind, settings);
}

/**
 * 合并运行期配置与 .env。
 *
 * `mode` 与密钥走「显式覆盖」规则：运行期配置里记了具体值就用它，没记就回退 .env。
 * 地址与模型走「空值回退」：运行期文件里为空即视为想沿用 .env 的值。
 */
function mergeProvider(kind: ProviderKind, stored: StoredProviderSettings): StoredProviderSettings {
  const base = resolveProviderEnv(kind, null);
  return {
    mode: stored.mode,
    baseUrl: fillEmptyBaseUrl(normalizeBaseUrl(stored.baseUrl || base.baseUrl)),
    apiKey: stored.apiKey || base.apiKey,
    model: stored.model || base.model,
  };
}

interface ResolvedProvider {
  mode: 'mock' | 'openai-compatible';
  settings: StoredProviderSettings;
}

export interface SettingsServiceOptions {
  store: SettingsStore;
  /**
   * 测试注入：不走磁盘，直接用这份内存配置。
   * 不传时首次访问从 store 读取，之后以内联缓存为准。
   */
  resolveStored?: () => StoredSettings;
  /** 测试注入：拦截连通性测试的真实网络调用。 */
  testDeps?: {
    llmProvider?: LlmProvider;
    asrProvider?: AsrProvider;
    fetchImpl?: typeof fetch;
  };
}

export interface SettingsService {
  /** 启动引导：读一次磁盘；损坏时记日志并按 .env 运行。 */
  bootstrap(): Promise<void>;
  /** 当前生效值（含密钥明文），供创建 provider 与连通性测试使用，不出接口。 */
  resolve(kind: ProviderKind): ResolvedProvider;
  getDto(): ModelSettingsDto;
  update(input: UpdateModelSettingsInput): Promise<ModelSettingsDto>;
  /** 清除网页保存的配置，回退到 .env。 */
  clear(): Promise<ModelSettingsDto>;
  test(input: TestConnectionInput): Promise<TestConnectionResultDto>;
}

function parseUpdateTarget(
  kind: ProviderKind,
  current: StoredProviderSettings,
  input: UpdateTargetSettingsInput | undefined,
): StoredProviderSettings {
  if (!input) {
    return current;
  }

  const baseUrl = normalizeBaseUrl(input.baseUrl ?? '');
  const model = (input.model ?? '').trim();
  const mode = input.mode === 'keep' ? current.mode : input.mode;
  // 本次没传密钥就沿用已保存的；传了空串则明确清除。
  const submittedKey = input.apiKey ?? null;
  const apiKeyProvided = submittedKey !== null;
  const apiKey = apiKeyProvided ? submittedKey.trim() : current.apiKey;

  const details: Array<{ field: string; message: string }> = [];
  if (mode !== 'mock') {
    // mock 不需要地址与模型，也不允许顺手清空：清空后切回真实模式会拿不到任何可用值。
    const urlIssue = validateUrl(baseUrl, kind);
    if (urlIssue) {
      details.push({ field: `${kind}.baseUrl`, message: urlIssue });
    }
    // 空串是「主动清除密钥」，不算格式错误：清完由 ready=false 与缺口提示体现。
    if (apiKeyProvided && apiKey) {
      const keyIssue = validateKey(apiKey);
      if (keyIssue) {
        details.push({ field: `${kind}.apiKey`, message: keyIssue });
      }
    }
    if (!model) {
      details.push({ field: `${kind}.model`, message: '请填写模型名称' });
    }
  }
  if (details.length > 0) {
    throw new AppError('VALIDATION_ERROR', '模型配置不完整', { details });
  }

  return { mode: mode === 'openai-compatible' ? 'openai-compatible' : 'mock', baseUrl, apiKey, model };
}

export function createSettingsService(options: SettingsServiceOptions): SettingsService {
  const { store } = options;
  let cache: LoadedSettings | null = null;

  async function load(): Promise<LoadedSettings> {
    /**
     * 注入模式下每次都回读注入源，并刷新缓存：
     * 测试可以用 `() => stored` 这种可变闭包模拟外部改动，
     * 同步的 getDto/resolve 也总能拿到同一份快照。
     */
    if (options.resolveStored) {
      cache = { stored: options.resolveStored(), persisted: true, persistedError: null };
      return cache;
    }
    if (cache) {
      return cache;
    }
    try {
      const stored = await store.read();
      cache = {
        stored: stored ?? emptyStoredSettings(),
        persisted: stored !== null,
        persistedError: stored === null ? store.lastError() : null,
      };
    } catch (error) {
      logger.error('settings_read_failed', { error: toLogError(error) });
      cache = {
        stored: emptyStoredSettings(),
        persisted: false,
        persistedError: store.lastError() ?? '读取配置文件失败',
      };
    }
    return cache;
  }

  function toProviderDto(kind: ProviderKind, stored: StoredProviderSettings): ProviderSettingsDto {
    const merged = mergeProvider(kind, stored);
    const issues = merged.mode === 'openai-compatible' ? describeIssues(kind, merged) : [];
    const envKey = resolveProviderEnv(kind, null).apiKey;
    const apiKeySource: ProviderSettingsDto['apiKeySource'] = stored.apiKey
      ? 'settings'
      : envKey
        ? 'env'
        : 'none';

    return {
      kind,
      mode: merged.mode,
      baseUrl: merged.baseUrl,
      apiKeyMasked: maskApiKey(merged.apiKey),
      model: merged.model,
      apiKeySource,
      ready: merged.mode === 'openai-compatible' && issues.length === 0,
      issues,
    };
  }

  function toDto(loaded: LoadedSettings): ModelSettingsDto {
    return {
      llm: toProviderDto('llm', loaded.stored.llm),
      asr: toProviderDto('asr', loaded.stored.asr),
      persisted: loaded.persisted,
      persistedError: loaded.persistedError,
    };
  }

  /** 写盘成功后更新缓存；写盘失败也把内存值生效，并在错误里说明「重启后失效」。 */
  async function persist(stored: StoredSettings | null): Promise<LoadedSettings> {
    const next: LoadedSettings = stored
      ? { stored, persisted: true, persistedError: null }
      : { stored: emptyStoredSettings(), persisted: false, persistedError: null };

    // 注入模式的写入由调用方负责（测试自己维护那份内存配置）。
    if (options.resolveStored) {
      cache = next;
      return cache;
    }

    try {
      if (stored) {
        await store.write(stored);
      } else {
        await store.remove();
      }
      cache = next;
    } catch (error) {
      logger.error('settings_write_failed', { error: toLogError(error) });
      cache = { stored: next.stored, persisted: false, persistedError: store.lastError() };
      throw new AppError('INTERNAL_ERROR', '配置已在本次运行中生效，但写入文件失败，重启后会丢失');
    }
    return cache;
  }

  const service: SettingsService = {
    async bootstrap(): Promise<void> {
      const loaded = await load();
      if (loaded.persistedError) {
        logger.warn('settings_file_unusable', { reason: loaded.persistedError });
      } else if (loaded.persisted) {
        logger.info('settings_loaded_from_file');
      }
      for (const kind of KINDS) {
        const resolved = service.resolve(kind);
        if (resolved.mode === 'openai-compatible') {
          const issues = describeIssues(kind, resolved.settings);
          if (issues.length > 0) {
            logger.warn('provider_config_incomplete', { kind, issueCount: issues.length });
          }
        }
      }
    },

    /**
     * 供创建 provider 使用，必须同步返回。读 cache 是安全的：
     * bootstrap / update / clear 都会先 await load() 再返回，缓存与磁盘一致。
     */
    resolve(kind: ProviderKind): ResolvedProvider {
      const stored = cache?.stored ?? emptyStoredSettings();
      const merged = mergeProvider(kind, stored[kind]);
      return {
        mode: merged.mode,
        settings: merged,
      };
    },

    getDto(): ModelSettingsDto {
      return toDto(cache ?? { stored: emptyStoredSettings(), persisted: false, persistedError: null });
    },

    async update(input: UpdateModelSettingsInput): Promise<ModelSettingsDto> {
      const loaded = await load();
      // 以「当前生效值」而非「已保存值」为底：界面显示什么，keep 就保持什么。
      const current = {
        llm: mergeProvider('llm', loaded.stored.llm),
        asr: mergeProvider('asr', loaded.stored.asr),
      };
      if (input.llm?.mode === 'mock' || input.asr?.mode === 'mock') {
        // 明确切回 mock 的存量密钥会被丢弃，这里留一条不含任何密钥字段的日志便于排查。
        logger.info('model_settings_mock_requested', {
          llm: input.llm?.mode ?? 'keep',
          asr: input.asr?.mode ?? 'keep',
        });
      }
      const next: StoredSettings = {
        version: 1,
        llm: parseUpdateTarget('llm', current.llm, input.llm),
        asr: parseUpdateTarget('asr', current.asr, input.asr),
      };

      /**
       * 用工厂再校验一次，但「刚被主动清空的密钥」豁免：
       * 允许先保存地址/模型、后续再补密钥；此时 ready=false，界面会提示缺密钥。
       */
      const problems = KINDS.flatMap((kind) => {
        const justClearedKey = input[kind]?.apiKey === '' && next[kind].apiKey === '';
        if (next[kind].mode !== 'openai-compatible' || justClearedKey) {
          return [];
        }
        return providerConfigIssue(kind, next[kind]);
      });
      if (problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', '模型配置未通过校验', {
          details: problems.map((message) => ({ message })),
        });
      }

      const persisted = await persist(next);
      logger.info('model_settings_updated', {
        llmMode: next.llm.mode,
        asrMode: next.asr.mode,
        llmKeyChanged: input.llm?.apiKey !== undefined && input.llm.apiKey !== null,
        asrKeyChanged: input.asr?.apiKey !== undefined && input.asr.apiKey !== null,
      });
      return toDto(persisted);
    },

    async clear(): Promise<ModelSettingsDto> {
      await load();
      const cleared = await persist(null);
      logger.info('model_settings_cleared');
      return toDto(cleared);
    },

    async test(input: TestConnectionInput): Promise<TestConnectionResultDto> {
      // 演示模式不会发起请求，先回答，避免为「测一个不需要测的东西」报配置缺口。
      if (input.mode === 'mock') {
        return {
          kind: input.kind,
          status: 'not_configured',
          message: '当前选择的是演示模式，不会调用真实服务，无需测试',
          reason: null,
          latencyMs: null,
          model: null,
        };
      }
      const loaded = await load();
      const current = mergeProvider(input.kind, loaded.stored[input.kind]);
      // 与保存同一条校验：测的就是「按下保存后会被写入的那份配置」。
      const target = parseUpdateTarget(input.kind, current, input);
      return runConnectionTest(input.kind, target, {
        ...(options.testDeps?.fetchImpl ? { fetchImpl: options.testDeps.fetchImpl } : {}),
        ...(options.testDeps?.llmProvider ? { llmProvider: options.testDeps.llmProvider } : {}),
        ...(options.testDeps?.asrProvider ? { asrProvider: options.testDeps.asrProvider } : {}),
      });
    },
  };

  return service;
}

export { createMockLlmProvider, createMockAsrProvider, parseExtractionResult };
