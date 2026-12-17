import express from 'express';
import type { Express } from 'express';
import { MAX_AUDIO_BYTES } from '@learnflow/shared';
import { env } from './config/env.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { logger, toLogError } from './lib/logger.js';
import { cors } from './middleware/cors.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requestLogger } from './middleware/request-logger.js';
import { securityHeaders } from './middleware/security-headers.js';
import type { AsrProvider } from './providers/asr/index.js';
import { createAudioProcessorFromEnv, type AudioProcessor } from './providers/audio/index.js';
import type { LlmProvider } from './providers/llm/index.js';
import { createApiRouter } from './routes/index.js';
import { createExtractionService } from './services/extraction.service.js';
import { createProviderRegistry, type ProviderRegistry } from './services/provider-registry.service.js';
import { createSettingsService, type SettingsService } from './services/settings.service.js';
import { createSettingsStore, type StoredSettings } from './services/settings-store.service.js';
import { createTaskQueue, type TaskQueue } from './services/task-queue.service.js';
import { createTranscriptionService } from './services/transcription.service.js';

export interface AppOptions {
  /** 测试注入独立数据库；不传时首次访问业务接口才建立进程级连接。 */
  db?: PrismaClient;
  uploadDir?: string;
  maxUploadBytes?: number;
  /** 测试注入固定 provider；不传时按「运行期配置 + .env」创建。 */
  asrProvider?: AsrProvider;
  /**
   * 测试注入音频预处理器；显式传 `null` 表示关闭预处理（测试默认），
   * 不传时按 `AUDIO_PROVIDER` 决定；避免单测意外依赖本机 ffmpeg。
   */
  audioProcessor?: AudioProcessor | null;
  /** 测试注入固定 provider；不传时按「运行期配置 + .env」创建。 */
  llmProvider?: LlmProvider;
  /** 自动重试退避，测试传 0 避免真实等待；生产使用服务默认值。 */
  transcriptionRetryDelaysMs?: readonly number[];
  /**
   * 测试注入内存配置：不读写 data/runtime-settings.json。
   * 传函数时每次读取都调用，测试可以在运行中模拟「配置被外部改动」。
   */
  settingsStore?: () => StoredSettings;
  /** 连通性测试的最小间隔；测试传 0 以避免用例之间互相节流。 */
  settingsTestIntervalMs?: number;
}

export interface AppRuntime {
  app: Express;
  transcriptionQueue: TaskQueue;
  extractionQueue: TaskQueue;
  /** 供测试断言当前配置与 provider 模式。 */
  settings: SettingsService;
}

export type ProviderMode = 'mock' | 'real';

export interface ProviderModes {
  asr: ProviderMode;
  llm: ProviderMode;
}

/**
 * 生产环境不允许静默使用 mock：mock 会返回与音频无关的固定夹具，
 * 部署到线上却看到「同学们好，今天我们讲数据结构与算法」是最坏的情况，因此启动即失败。
 * 这条规则对「启动时的配置」和「网页保存的配置」都生效。
 */
function assertNoMockInProduction(modes: ProviderModes): void {
  if (env.nodeEnv !== 'production') {
    return;
  }
  const mocked = [
    modes.asr === 'mock' ? 'ASR' : null,
    modes.llm === 'mock' ? 'LLM' : null,
  ].filter((name): name is string => name !== null);
  if (mocked.length > 0) {
    throw new Error(
      `生产环境禁止使用 mock provider：${mocked.join('、')} 必须配置为 openai-compatible 并填写对应的 URL/密钥/模型`,
    );
  }
}

export function createApp(options: AppOptions = {}): Express {
  return createAppRuntime(options).app;
}

/**
 * 当前实际生效的 provider 模式（每次调用实时求值，网页保存配置后立刻反映）。
 * 注入 provider 的测试按注入值判断，不读运行期配置。
 */
export function resolveProviderModes(providers: ProviderRegistry): ProviderModes {
  const asrIsMock = providers.asr().name === 'mock';
  const llmIsMock = providers.llm().name === 'mock';
  return { asr: asrIsMock ? 'mock' : 'real', llm: llmIsMock ? 'mock' : 'real' };
}

/** 只在启动与配置变更时提示一次，让用户知道接下来看到的转写/知识点与上传的音频无关。 */
function warnIfMock(providers: ProviderRegistry): void {
  const modes = resolveProviderModes(providers);
  if (modes.asr === 'mock' || modes.llm === 'mock') {
    logger.warn('mock_provider_enabled', {
      asr: modes.asr,
      llm: modes.llm,
      hint: 'mock 返回固定示例内容；可在网页「模型配置」或 apps/server/.env 里改成 openai-compatible',
    });
  }
}

/** 同时返回内部队列，便于测试等待异步转写完成；生产入口只用 `app`。 */
export function createAppRuntime(options: AppOptions = {}): AppRuntime {
  const app = express();
  app.disable('x-powered-by');

  const settings = createSettingsService({
    store: createSettingsStore({ filePath: env.runtimeSettingsPath }),
    ...(options.settingsStore ? { resolveStored: options.settingsStore } : {}),
  });
  const providers = createProviderRegistry({
    settings,
    fixed: {
      ...(options.asrProvider ? { asr: options.asrProvider } : {}),
      ...(options.llmProvider ? { llm: options.llmProvider } : {}),
    },
  });

  assertNoMockInProduction(resolveProviderModes(providers));
  warnIfMock(providers);

  const getDb = async (): Promise<PrismaClient> => {
    if (options.db) {
      return options.db;
    }
    const { prisma } = await import('./db/prisma.js');
    return prisma;
  };

  const uploadDir = options.uploadDir ?? env.uploadDir;
  const maxUploadBytes = options.maxUploadBytes ?? MAX_AUDIO_BYTES;
  // 只有「完全未传」时才读环境变量；显式传 null 表示本次明确关闭预处理。
  const audioProcessor =
    options.audioProcessor === undefined
      ? createAudioProcessorFromEnv()
      : options.audioProcessor;

  /**
   * 每次任务开始时取一次 provider：
   * - 配置保存后新建的任务立即用上新值；
   * - 已在进行中的任务沿用旧实例，不会会话中途换密钥。
   */
  const runTranscription = async (recordingId: string): Promise<void> => {
    const service = createTranscriptionService({
      getDb,
      uploadDir,
      provider: providers.asr(),
      audioProcessor,
      ...(options.transcriptionRetryDelaysMs
        ? { retryDelaysMs: options.transcriptionRetryDelaysMs }
        : {}),
    });
    const outcome = await service.transcribeRecording(recordingId);
    if (outcome === 'transcribed') {
      extractionQueue.enqueue(recordingId);
    }
  };

  const extractionQueue = createTaskQueue({
    concurrency: 1,
    run: async (recordingId) => {
      const extractionService = createExtractionService({ getDb, provider: providers.llm() });
      await extractionService.structureRecording(recordingId);
    },
    onTaskError: (recordingId, error) => {
      logger.error('extraction_task_crashed', {
        recordingId,
        error: toLogError(error),
      });
    },
  });

  // 转写成功后再投递结构化任务；两个队列各自串行，避免 HTTP 请求等待整条链路。
  const transcriptionQueue = createTaskQueue({
    concurrency: 1,
    run: runTranscription,
    onTaskError: (recordingId, error) => {
      logger.error('transcription_task_crashed', {
        recordingId,
        error: toLogError(error),
      });
    },
  });

  app.use(securityHeaders);
  app.use(requestId);
  app.use(cors);
  app.use(requestLogger);
  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api/v1',
    createApiRouter({
      getDb,
      uploadDir,
      maxUploadBytes,
      enqueueTranscription: (recordingId) => {
        transcriptionQueue.enqueue(recordingId);
      },
      enqueueExtraction: (recordingId) => {
        extractionQueue.enqueue(recordingId);
      },
      providers: () => resolveProviderModes(providers),
      settings,
      onSettingsChanged: () => {
        const modes = resolveProviderModes(providers);
        // 生产环境保存成 mock 也要拦下来，规则与启动一致。
        assertNoMockInProduction(modes);
        providers.invalidate();
        warnIfMock(providers);
      },
      ...(options.settingsTestIntervalMs !== undefined
        ? { settingsTestIntervalMs: options.settingsTestIntervalMs }
        : {}),
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, transcriptionQueue, extractionQueue, settings };
}

/**
 * 启动时把磁盘上的模型配置读进缓存，并在配置不完整时打印一次警告。
 * 失败不阻塞启动：配置坏了也让人能打开网页把它改回来。
 */
export async function bootstrapRuntime(runtime: AppRuntime): Promise<void> {
  await runtime.settings.bootstrap();
}
