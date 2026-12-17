import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { logger, toLogError } from '../lib/logger.js';
import { createRecordingRepository } from '../repositories/index.js';

/**
 * 早期版本用 `pnpm db:seed` 写入过一条 `[演示] 操作系统：进程与线程` 录音（含转写、
 * 知识点、待办、卡片与一段静音占位音频）。它不是用户上传的内容，也不来自真实 ASR，
 * 会让新用户误以为列表里「已经有东西」。
 *
 * 现在 seed 的职责是**清掉**这条演示数据，保证新用户第一次打开是空列表；
 * 命令保留下来，老库执行一次即可完成清理，重复执行无副作用。
 */
export const DEMO_RECORDING_ID = '01900000-0000-7000-8000-000000000001';

/** 演示音频与其他上传一样落在 `recordings/<id>/` 下。 */
const DEMO_AUDIO_DIR = path.posix.join('recordings', DEMO_RECORDING_ID);

export interface SeedResult {
  /** 本次是否删除了演示录音。 */
  removed: boolean;
  recordingId: string;
}

export interface SeedOptions {
  /**
   * 音频上传目录。不传时读取 `UPLOAD_DIR`（默认仓库根 `storage/`）。
   * 测试传临时目录，避免动到真实 storage。
   */
  uploadDir?: string;
}

async function removeDemoRecordingDirectory(uploadDir: string): Promise<void> {
  await rm(path.join(uploadDir, DEMO_AUDIO_DIR), { recursive: true, force: true }).catch(
    (error: unknown) => {
      // 数据库记录已删除；残留文件不影响使用，但要让运维知道磁盘上还有孤儿目录。
      logger.warn('demo_audio_cleanup_failed', { error: toLogError(error) });
    },
  );
}

/**
 * 移除历史演示数据。删除录音行即级联清理转写、分段、知识点、待办与卡片，
 * 随后删除对应的音频目录。
 */
export async function seedDatabase(
  db: PrismaClient,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const uploadDir = options.uploadDir ?? env.uploadDir;

  const removed = await createRecordingRepository(db)
    .deleteById(DEMO_RECORDING_ID)
    .then(() => true)
    .catch(() => false);

  // 记录不在库中时目录仍可能是历史崩溃留下的，一并清掉。
  await removeDemoRecordingDirectory(uploadDir);

  return { removed, recordingId: DEMO_RECORDING_ID };
}