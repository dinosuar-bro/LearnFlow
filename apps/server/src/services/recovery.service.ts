import type { PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';

export type InterruptedStage = 'transcribing' | 'structuring';

export interface RecoveryResult {
  transcribing: number;
  structuring: number;
  /** 恢复后本次进程已取走的排队任务数（参数有值时才投递）。 */
  queued: number;
  total: number;
}

export interface RecoveryOptions {
  /**
   * 是否把恢复出的失败任务直接重新排队。
   * 默认 false：保留用户手动重试的入口，避免启动瞬间对所有中断录音无条件重跑。
   */
  enqueue?: (recordingId: string, stage: InterruptedStage) => void;
}

const INTERRUPTED_MESSAGE = '服务重启导致任务中断，请重试';

/**
 * 进程重启后的恢复：内存队列中的任务已经丢失，仍处于 transcribing/structuring 的录音
 * 不可能再自行完成，统一标记失败并保留 retryCount，用户可手动重试。
 *
 * 单实例假设下在服务启动、开始监听端口前调用一次；多实例部署需改为按心跳/超时判定。
 * 标记失败是条件更新，重复调用或与正在执行的任务并发时不会覆盖新状态。
 */
export async function recoverInterruptedRecordings(
  db: PrismaClient,
  options: RecoveryOptions = {},
): Promise<RecoveryResult> {
  const interrupted = await db.recording.findMany({
    where: { status: { in: ['transcribing', 'structuring'] } },
    select: { id: true, status: true },
  });

  let transcribing = 0;
  let structuring = 0;
  let queued = 0;

  for (const recording of interrupted) {
    // 以读取到的状态作为条件，避免把刚被其他流程推进的录音误判为中断。
    const stage: InterruptedStage = recording.status === 'structuring' ? 'structuring' : 'transcribing';
    const marked = await db.recording.updateMany({
      where: { id: recording.id, status: recording.status },
      data: {
        status: 'failed',
        failedStage: stage,
        errorCode: 'INTERRUPTED',
        errorMessage: INTERRUPTED_MESSAGE,
      },
    });

    if (marked.count === 0) {
      continue;
    }
    if (stage === 'structuring') {
      structuring += 1;
    } else {
      transcribing += 1;
    }

    if (options.enqueue) {
      options.enqueue(recording.id, stage);
      queued += 1;
    }
  }

  const result: RecoveryResult = {
    transcribing,
    structuring,
    queued,
    total: transcribing + structuring,
  };

  if (result.total > 0) {
    logger.warn('recovery_interrupted_recordings', {
      transcribing,
      structuring,
      queued,
      total: result.total,
    });
  }
  return result;
}