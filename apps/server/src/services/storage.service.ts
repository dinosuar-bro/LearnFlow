import { rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';

export interface AudioFileStat {
  absolutePath: string;
  sizeBytes: number;
}

/** 校验数据库中的相对路径必须落在 UPLOAD_DIR 内，阻止路径穿越。 */
export function resolveStoragePath(uploadDir: string, relativePath: string): string {
  const root = path.resolve(uploadDir);
  const absolutePath = path.resolve(root, relativePath);

  if (absolutePath !== root && !absolutePath.startsWith(`${root}${path.sep}`)) {
    throw new AppError('NOT_FOUND', '音频文件不存在');
  }
  return absolutePath;
}

export async function statAudioFile(
  uploadDir: string,
  relativePath: string,
): Promise<AudioFileStat> {
  const absolutePath = resolveStoragePath(uploadDir, relativePath);

  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      throw new AppError('NOT_FOUND', '音频文件不存在');
    }
    return { absolutePath, sizeBytes: info.size };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new AppError('NOT_FOUND', '音频文件不存在');
    }
    throw error;
  }
}

/** 删除录音目录；Windows 上播放器占用文件会短暂 EPERM，交给 fs.rm 重试。 */
export async function deleteRecordingDirectory(
  uploadDir: string,
  recordingId: string,
): Promise<void> {
  const directory = path.join(uploadDir, 'recordings', recordingId);

  try {
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (error) {
    // 数据库已经删除，文件残留只能记录日志等待人工补偿，不能把 500 抛给客户端。
    logger.error('recording_directory_cleanup_failed', {
      recordingId,
      error: toLogError(error),
    });
  }
}

export async function cleanupTempFile(tempPath: string): Promise<void> {
  if (!tempPath) {
    return;
  }
  await unlink(tempPath).catch(() => undefined);
}