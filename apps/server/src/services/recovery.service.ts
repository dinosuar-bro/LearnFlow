import type { PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';

export interface RecoveryResult {
  transcribing: number;
  structuring: number;
  total: number;
}

const INTERRUPTED_MESSAGE = '服务重启导致任务中断，请重试';

/**
 * 进程重启后的恢复：内存队列中的任务已经丢失，仍处于 transcribing/structuring 的录音
 * 不可能再自行完成，统一标记失败并保留 retryCount，用户可手动重试。
 *
 * 单实例假设下在服务启动、开始监听端口前调用一次；多实例部署需改为按心跳/超时判定。
 */
export async function recoverInterruptedRecordings(db: PrismaClient): Promise<RecoveryResult> {
  const transcribing = await db.recording.updateMany({
    where: { status: 'transcribing' },
    data: {
      status: 'failed',
      failedStage: 'transcribing',
      errorCode: 'INTERRUPTED',
      errorMessage: INTERRUPTED_MESSAGE,
    },
  });

  const structuring = await db.recording.updateMany({
    where: { status: 'structuring' },
    data: {
      status: 'failed',
      failedStage: 'structuring',
      errorCode: 'INTERRUPTED',
      errorMessage: INTERRUPTED_MESSAGE,
    },
  });

  const result: RecoveryResult = {
    transcribing: transcribing.count,
    structuring: structuring.count,
    total: transcribing.count + structuring.count,
  };

  if (result.total > 0) {
    logger.warn('recovery_interrupted_recordings', { ...result });
  }
  return result;
}