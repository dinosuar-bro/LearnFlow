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
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`环境变量 ${name} 必须是 ${min}～${max} 之间的整数`);
  }
  return parsed;
}

function readChoice<T extends string>(name: string, fallback: T, allowed: readonly T[]): T {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new Error(`环境变量 ${name} 必须是 ${allowed.join(' / ')} 之一`);
  }
  return raw as T;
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

export const env = {
  nodeEnv: readString('NODE_ENV', 'development'),
  port: readNumber('PORT', 3000, 1, 65535),
  host: readString('HOST', '127.0.0.1'),
  webOrigin: readString('WEB_ORIGIN', 'http://localhost:5173'),
  logLevel: readString('LOG_LEVEL', 'info'),
  databaseUrl: normalizeDatabaseUrl(readString('DATABASE_URL', 'file:../../data/learnflow.db')),
  uploadDir: resolveFromServerRoot(readString('UPLOAD_DIR', '../../storage')),

  asrProvider: readChoice('ASR_PROVIDER', 'mock', ['mock', 'openai-compatible'] as const),
  asrBaseUrl: readString('ASR_BASE_URL', ''),
  asrApiKey: readString('ASR_API_KEY', ''),
  asrModel: readString('ASR_MODEL', ''),
  asrTimeoutMs: readNumber('ASR_TIMEOUT_MS', 600_000, 1_000, 3_600_000),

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

  llmProvider: readChoice('LLM_PROVIDER', 'mock', ['mock', 'openai-compatible'] as const),
  llmBaseUrl: readString('LLM_BASE_URL', 'https://api.siliconflow.cn/v1'),
  llmApiKey: readString('LLM_API_KEY', ''),
  llmModel: readString('LLM_MODEL', 'deepseek-ai/DeepSeek-V4-Flash'),
  llmTimeoutMs: readNumber('LLM_TIMEOUT_MS', 120_000, 1_000, 3_600_000),
  /** SiliconFlow 推理开关：结构化抽取默认关闭，省掉思维链的延迟与 token。 */
  llmThinkingEnabled: readBoolean('LLM_THINKING_ENABLED', false),
  llmReasoningEffort: readChoice('LLM_REASONING_EFFORT', 'high', ['high', 'max'] as const),
} as const;

export type Env = typeof env;
