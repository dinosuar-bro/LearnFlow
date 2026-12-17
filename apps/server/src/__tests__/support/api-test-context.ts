import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { createAppRuntime } from '../../app.js';
import { createPrismaClient } from '../../db/client.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { createMockAsrProvider, type AsrProvider } from '../../providers/asr/index.js';
import type { AudioProcessor } from '../../providers/audio/index.js';
import { createMockLlmProvider, type LlmProvider } from '../../providers/llm/index.js';
import type { TaskQueue } from '../../services/task-queue.service.js';
import {
  emptyStoredSettings,
  type StoredSettings,
} from '../../services/settings-store.service.js';

const serverRoot = fileURLToPath(new URL('../../..', import.meta.url));
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

export interface ApiTestContext {
  app: Express;
  db: PrismaClient;
  uploadDir: string;
  tempDir: string;
  transcriptionQueue: TaskQueue;
  extractionQueue: TaskQueue;
  waitForIdle: () => Promise<void>;
  close: () => Promise<void>;
}

/** 建立独立 SQLite 与上传目录，避免接口测试污染 data/、storage/。 */
export async function createApiTestContext(
  options: {
    maxUploadBytes?: number;
    asrProvider?: AsrProvider;
    llmProvider?: LlmProvider;
    /** 不传即关闭预处理，测试不依赖本机 ffmpeg；需要时显式注入 mock 或真实实现。 */
    audioProcessor?: AudioProcessor | null;
    transcriptionRetryDelaysMs?: readonly number[];
    /** 不传时用一份全 mock 的内存配置，测试不会读写 data/runtime-settings.json。 */
    settingsStore?: () => StoredSettings;
    /** 连通性测试最小间隔；默认 0，避免用例之间互相节流。 */
    settingsTestIntervalMs?: number;
  } = {},
): Promise<ApiTestContext> {
  const tempRoot = join(serverRoot, '.tmp-tests');
  mkdirSync(tempRoot, { recursive: true });
  const tempDir = mkdtempSync(join(tempRoot, 'api-'));
  const databaseUrl = `file:${join(tempDir, 'test.db').replaceAll('\\', '/')}`;
  const uploadDir = join(tempDir, 'uploads');
  await mkdir(uploadDir, { recursive: true });

  try {
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
  } catch (error) {
    const stderr =
      error instanceof Error && 'stderr' in error
        ? String((error as { stderr?: Buffer }).stderr ?? '')
        : '';
    throw new Error(`测试数据库迁移失败：${stderr || String(error)}`);
  }

  const db = await createPrismaClient(databaseUrl);
  const runtime = createAppRuntime({
    db,
    uploadDir,
    ...(options.maxUploadBytes !== undefined ? { maxUploadBytes: options.maxUploadBytes } : {}),
    // 测试必须与 .env 解耦：否则开发者为联调把 ASR_PROVIDER / LLM_PROVIDER 改成真实供应商后，
    // 这些用例会静默改走外网，既慢又依赖额度与供应商状态。
    asrProvider: options.asrProvider ?? createMockAsrProvider(),
    llmProvider: options.llmProvider ?? createMockLlmProvider(),
    audioProcessor: options.audioProcessor ?? null,
    transcriptionRetryDelaysMs: options.transcriptionRetryDelaysMs ?? [0, 0, 0],
    // 模型配置默认走内存：否则开发者本机保存过的运行期配置会串进接口测试。
    settingsStore: options.settingsStore ?? (() => emptyStoredSettings()),
    settingsTestIntervalMs: options.settingsTestIntervalMs ?? 0,
  });
  // 转写任务结束后才会投递结构化任务，因此先等转写空闲，再等结构化空闲。
  const waitForIdle = async (): Promise<void> => {
    await runtime.transcriptionQueue.waitForIdle();
    await runtime.extractionQueue.waitForIdle();
  };

  return {
    app: runtime.app,
    db,
    uploadDir,
    tempDir,
    transcriptionQueue: runtime.transcriptionQueue,
    extractionQueue: runtime.extractionQueue,
    waitForIdle,
    close: async () => {
      await waitForIdle();
      await db.$disconnect();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}
