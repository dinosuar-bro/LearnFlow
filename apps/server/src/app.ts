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
import { createAsrProviderFromEnv, type AsrProvider } from './providers/asr/index.js';
import { createAudioProcessorFromEnv, type AudioProcessor } from './providers/audio/index.js';
import { createLlmProviderFromEnv, type LlmProvider } from './providers/llm/index.js';
import { createApiRouter } from './routes/index.js';
import { createExtractionService } from './services/extraction.service.js';
import { createTaskQueue, type TaskQueue } from './services/task-queue.service.js';
import { createTranscriptionService } from './services/transcription.service.js';

export interface AppOptions {
  /** 测试注入独立数据库；不传时首次访问业务接口才建立进程级连接。 */
  db?: PrismaClient;
  uploadDir?: string;
  maxUploadBytes?: number;
  /** 测试注入固定 provider；不传时按 `ASR_PROVIDER` 创建。 */
  asrProvider?: AsrProvider;
  /**
   * 测试注入音频预处理器；显式传 `null` 表示关闭预处理（测试默认），
   * 不传时按 `AUDIO_PROVIDER` 决定；避免单测意外依赖本机 ffmpeg。
   */
  audioProcessor?: AudioProcessor | null;
  /** 测试注入固定 provider；不传时按 `LLM_PROVIDER` 创建。 */
  llmProvider?: LlmProvider;
  /** 自动重试退避，测试传 0 避免真实等待；生产使用服务默认值。 */
  transcriptionRetryDelaysMs?: readonly number[];
}

export interface AppRuntime {
  app: Express;
  transcriptionQueue: TaskQueue;
  extractionQueue: TaskQueue;
}

export function createApp(options: AppOptions = {}): Express {
  return createAppRuntime(options).app;
}

/** 同时返回内部队列，便于测试等待异步转写完成；生产入口只用 `app`。 */
export function createAppRuntime(options: AppOptions = {}): AppRuntime {
  const app = express();
  app.disable('x-powered-by');

  const getDb = async (): Promise<PrismaClient> => {
    if (options.db) {
      return options.db;
    }
    const { prisma } = await import('./db/prisma.js');
    return prisma;
  };

  const uploadDir = options.uploadDir ?? env.uploadDir;
  const maxUploadBytes = options.maxUploadBytes ?? MAX_AUDIO_BYTES;
  const asrProvider = options.asrProvider ?? createAsrProviderFromEnv();
  const llmProvider = options.llmProvider ?? createLlmProviderFromEnv();
  // 只有「完全未传」时才读环境变量；显式传 null 表示本次明确关闭预处理。
  const audioProcessor =
    options.audioProcessor === undefined
      ? createAudioProcessorFromEnv()
      : options.audioProcessor;

  const transcriptionService = createTranscriptionService({
    getDb,
    uploadDir,
    provider: asrProvider,
    audioProcessor,
    ...(options.transcriptionRetryDelaysMs
      ? { retryDelaysMs: options.transcriptionRetryDelaysMs }
      : {}),
  });

  const extractionService = createExtractionService({ getDb, provider: llmProvider });
  const extractionQueue = createTaskQueue({
    concurrency: 1,
    run: async (recordingId) => {
      await extractionService.structureRecording(recordingId);
    },
    onTaskError: (recordingId, error) => {
      logger.error('extraction_task_crashed', {
        recordingId,
        error: toLogError(error),
      });
    },
  });

  const transcriptionQueue = createTaskQueue({
    concurrency: 1,
    // 转写成功后再投递结构化任务；两个队列各自串行，避免 HTTP 请求等待整条链路。
    run: async (recordingId) => {
      const outcome = await transcriptionService.transcribeRecording(recordingId);
      if (outcome === 'transcribed') {
        extractionQueue.enqueue(recordingId);
      }
    },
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
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, transcriptionQueue, extractionQueue };
}
