import type { FailedStage, RecordingStatus } from '@learnflow/shared';
import { AppError } from '../lib/app-error.js';

/**
 * 录音状态机（MVP）：
 *
 * uploaded → transcribing → transcribed → structuring → ready
 * 任一处理阶段失败进入 failed；failed 只能按失败阶段重试。
 *
 * 状态推进必须经 `assertTransition`，禁止在 service 里直接改状态字符串。
 */
export const RECORDING_TRANSITIONS: Readonly<
  Record<RecordingStatus, readonly RecordingStatus[]>
> = {
  uploaded: ['transcribing', 'failed'],
  transcribing: ['transcribed', 'failed'],
  transcribed: ['structuring', 'failed'],
  structuring: ['ready', 'failed'],
  ready: [],
  failed: ['transcribing', 'structuring'],
};

export function canTransition(from: RecordingStatus, to: RecordingStatus): boolean {
  return RECORDING_TRANSITIONS[from].includes(to);
}

/** 非法迁移属于调用方 bug 或并发冲突，用 409 语义拒绝。 */
export function assertTransition(from: RecordingStatus, to: RecordingStatus): void {
  if (!canTransition(from, to)) {
    throw new AppError('CONFLICT', `录音状态不允许从 ${from} 迁移到 ${to}`);
  }
}

export function isProcessingStatus(status: RecordingStatus): boolean {
  return status === 'transcribing' || status === 'structuring';
}

/** 失败后手动重试的目标状态与失败阶段同名。 */
export function retryStatusForStage(stage: FailedStage): RecordingStatus {
  return stage;
}