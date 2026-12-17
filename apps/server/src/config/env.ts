import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

loadEnv({ quiet: true });

/** apps/server，路径用于解析 .env 中的相对路径。 */
export const serverRoot = fileURLToPath(new URL('../..', import.meta.url));

function readString(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value ? value : fallback;
}

function readNumber(name: string, fallback: number, min: number, max: number): number {
  return readNumberFrom(process.env[name], name, fallback, min, max);
}

function readNumberFrom(raw: string | undefined, name: string, fallback: number, min: number, max: number): number {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`环境变量 ${name} 必须是 ${min}～${max} 之间的整数`);
  }
  return parsed;
}

function readChoice<T extends string>(
  name: string,
  fallback: T,
  allowed: readonly T[],
): T {
  return readChoiceFrom(process.env[name], name, fallback, allowed);
}

function readChoiceFrom<T extends string>(
  raw: string | undefined,
  name: string,
  fallback: T,
  allowed: readonly T[],
): T {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`环境变量 ${name} 必须是 ${allowed.join(' / ')} 之一`);
  }
  return value as T;
}

function readBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) {
    return fallback;
  }
  if (raw === 'true' || raw === '1') {
    return true;
  }
  if (raw === 'false' || raw === '0') {
    return false;
  }
  throw new Error(`环境变量 ${name} 必须是 true / false 之一`);
}

/**
 * Prisma 7 的 datasource URL 由 prisma.config.ts 提供，相对路径按该文件所在目录解析；
 * 服务端运行时的驱动适配器按进程工作目录解析。这里统一转成绝对路径，避免两种入口不一致。
 */
export function normalizeDatabaseUrl(value: string): string {
  if (!value.startsWith('file:')) {
    return value;
  }

  const raw = value.slice('file:'.length);
  if (raw === ':memory:' || raw.startsWith('//')) {
    return value;
  }

  const absolute = path.isAbsolute(raw) ? raw : path.resolve(serverRoot, raw);
  return `file:${absolute.replaceAll('\\', '/')}`;
}

function resolveFromServerRoot(value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(serverRoot, value);
}

const PROVIDER_NAMES = ['mock', 'openai-compatible'] as const;

/**
 * 网页里可修改的 provider 配置项。
 *
 * 启动读取（下方 `env`）与「网页保存前的校验」共用这份描述符：两处各写一份规则时，
 * 最容易出现「界面放过、重启后起不来」或反过来「界面拦下、其实能用」的不一致。
 */
export const providerEnv = {
  asr: {
    provider: { name: 'ASR_PROVIDER', read: () => readChoice('ASR_PROVIDER', 'mock', PROVIDER_NAMES) },
    baseUrl: { name: 'ASR_BASE_URL' },
    apiKey: { name: 'ASR_API_KEY' },
    model: { name: 'ASR_MODEL' },
    timeoutMs: { name: 'ASR_TIMEOUT_MS', read: () => readNumber('ASR_TIMEOUT_MS', 600_000, 1_000, 3_600_000) },
  },
  llm: {
    provider: { name: 'LLM_PROVIDER', read: () => readChoice('LLM_PROVIDER', 'mock', PROVIDER_NAMES) },
    baseUrl: { name: 'LLM_BASE_URL' },
    apiKey: { name: 'LLM_API_KEY' },
    model: { name: 'LLM_MODEL' },
    timeoutMs: { name: 'LLM_TIMEOUT_MS', read: () => readNumber('LLM_TIMEOUT_MS', 120_000, 1_000, 3_600_000) },
  },
} as const;

/** 运行期覆盖（网页保存的配置）；为空时所有字段都回退到 process.env / .env。 */
export interface ProviderEnvOverride {
  mode?: 'mock' | 'openai-compatible';
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

function pick(override: string | undefined, rawEnv: string | undefined, fallback: string): string {
  const value = override?.trim() || rawEnv?.trim();
  return value ? value : fallback;
}

/** 按「覆盖 > .env > 默认值」解析一组 provider 配置，规则与启动时完全一致。 */
export function resolveProviderEnv(
  kind: 'asr' | 'llm',
  override: ProviderEnvOverride | null | undefined,
) {
  if (kind === 'asr') {
    return {
      provider: override?.mode ?? readChoiceFrom(process.env.ASR_PROVIDER, 'ASR_PROVIDER', 'mock', PROVIDER_NAMES),
      baseUrl: pick(override?.baseUrl, process.env.ASR_BASE_URL, ''),
      apiKey: pick(override?.apiKey, process.env.ASR_API_KEY, ''),
      model: pick(override?.model, process.env.ASR_MODEL, ''),
      timeoutMs: readNumber('ASR_TIMEOUT_MS', 600_000, 1_000, 3_600_000),
    };
  }
  return {
    provider: override?.mode ?? readChoiceFrom(process.env.LLM_PROVIDER, 'LLM_PROVIDER', 'mock', PROVIDER_NAMES),
    baseUrl: pick(override?.baseUrl, process.env.LLM_BASE_URL, 'https://api.siliconflow.cn/v1'),
    apiKey: pick(override?.apiKey, process.env.LLM_API_KEY, ''),
    model: pick(override?.model, process.env.LLM_MODEL, 'deepseek-ai/DeepSeek-V4-Flash'),
    timeoutMs: readNumber('LLM_TIMEOUT_MS', 120_000, 1_000, 3_600_000),
  };
}

export const env = {
  nodeEnv: readString('NODE_ENV', 'development'),
  port: readNumber('PORT', 3000, 1, 65535),
  host: readString('HOST', '127.0.0.1'),
  webOrigin: readString('WEB_ORIGIN', 'http://localhost:5173'),
  logLevel: readString('LOG_LEVEL', 'info'),
  databaseUrl: normalizeDatabaseUrl(readString('DATABASE_URL', 'file:../../data/learnflow.db')),
  uploadDir: resolveFromServerRoot(readString('UPLOAD_DIR', '../../storage')),
  /** 网页保存的模型配置；相对路径以 apps/server 为基准，与 DATABASE_URL 一致。 */
  runtimeSettingsPath: resolveFromServerRoot(
    readString('RUNTIME_SETTINGS_PATH', '../../data/runtime-settings.json'),
  ),

  asrProvider: providerEnv.asr.provider.read(),
  asrBaseUrl: readString('ASR_BASE_URL', ''),
  asrApiKey: readString('ASR_API_KEY', ''),
  asrModel: readString('ASR_MODEL', ''),
  asrTimeoutMs: providerEnv.asr.timeoutMs.read(),

  /** 音频预处理：none 保持原行为；local-ffmpeg 走转码 + 降噪 + 按静音切分。 */
  audioProvider: readChoice('AUDIO_PROVIDER', 'none', ['none', 'local-ffmpeg'] as const),
  /** 留空时使用 @ffmpeg-installer/ffmpeg 自带的二进制。 */
  ffmpegPath: readString('FFMPEG_PATH', ''),
  audioOutputFormat: readChoice('AUDIO_OUTPUT_FORMAT', 'wav', ['wav', 'mp3', 'webm'] as const),
  audioSampleRate: readNumber('AUDIO_SAMPLE_RATE', 16_000, 8_000, 48_000),
  audioChannels: readNumber('AUDIO_CHANNELS', 1, 1, 2),
  audioDenoise: readBoolean('AUDIO_DENOISE', true),
  /** 0 表示不切分；大于 0 时按静音对齐切成不超过该时长的片段。 */
  audioSegmentSeconds: readNumber('AUDIO_SEGMENT_SECONDS', 300, 0, 3_600),
  audioTimeoutMs: readNumber('AUDIO_TIMEOUT_MS', 120_000, 1_000, 3_600_000),

  llmProvider: providerEnv.llm.provider.read(),
  llmBaseUrl: readString('LLM_BASE_URL', 'https://api.siliconflow.cn/v1'),
  llmApiKey: readString('LLM_API_KEY', ''),
  llmModel: readString('LLM_MODEL', 'deepseek-ai/DeepSeek-V4-Flash'),
  llmTimeoutMs: providerEnv.llm.timeoutMs.read(),
  /** SiliconFlow 推理开关：结构化抽取默认关闭，省掉思维链的延迟与 token。 */
  llmThinkingEnabled: readBoolean('LLM_THINKING_ENABLED', false),
  llmReasoningEffort: readChoice('LLM_REASONING_EFFORT', 'high', ['high', 'max'] as const),
} as const;

export type Env = typeof env;