import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { createPrismaClient } from '../../db/client.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

const serverRoot = fileURLToPath(new URL('../../..', import.meta.url));
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

export interface ApiTestContext {
  app: Express;
  db: PrismaClient;
  uploadDir: string;
  tempDir: string;
  close: () => Promise<void>;
}

/** 建立独立 SQLite 与上传目录，避免接口测试污染 data/、storage/。 */
export async function createApiTestContext(options: {
  maxUploadBytes?: number;
} = {}): Promise<ApiTestContext> {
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
  const app = createApp({
    db,
    uploadDir,
    ...(options.maxUploadBytes !== undefined
      ? { maxUploadBytes: options.maxUploadBytes }
      : {}),
  });

  return {
    app,
    db,
    uploadDir,
    tempDir,
    close: async () => {
      await db.$disconnect();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}