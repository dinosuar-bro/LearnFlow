import { describe, expect, it } from 'vitest';
import { AppError } from '../../lib/app-error.js';
import {
  RECORDING_TRANSITIONS,
  assertTransition,
  canTransition,
  isProcessingStatus,
  retryStatusForStage,
} from '../recording-state.js';

describe('录音状态机', () => {
  it('主链路迁移合法', () => {
    expect(canTransition('uploaded', 'transcribing')).toBe(true);
    expect(canTransition('transcribing', 'transcribed')).toBe(true);
    expect(canTransition('transcribed', 'structuring')).toBe(true);
    expect(canTransition('structuring', 'ready')).toBe(true);
  });

  it('处理阶段都可以失败，failed 只能按阶段重试', () => {
    for (const status of ['uploaded', 'transcribing', 'transcribed', 'structuring'] as const) {
      expect(canTransition(status, 'failed')).toBe(true);
    }
    expect(canTransition('failed', 'transcribing')).toBe(true);
    expect(canTransition('failed', 'structuring')).toBe(true);
    expect(canTransition('ready', 'failed')).toBe(false);
    expect(canTransition('failed', 'ready')).toBe(false);
  });

  it('跳步或倒退被拒绝', () => {
    expect(canTransition('uploaded', 'transcribed')).toBe(false);
    expect(canTransition('transcribing', 'ready')).toBe(false);
    expect(canTransition('transcribed', 'uploaded')).toBe(false);
    expect(canTransition('ready', 'transcribing')).toBe(false);
  });

  it('非法迁移抛 CONFLICT，便于接口层返回 409', () => {
    expect(() => assertTransition('uploaded', 'ready')).toThrow(AppError);
    try {
      assertTransition('uploaded', 'ready');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe('CONFLICT');
      expect(appError.status).toBe(409);
      expect(appError.message).toContain('uploaded');
    }
  });

  it('状态表覆盖全部状态', () => {
    expect(Object.keys(RECORDING_TRANSITIONS).sort()).toEqual([
      'failed',
      'ready',
      'structuring',
      'transcribed',
      'transcribing',
      'uploaded',
    ]);
  });

  it('处理中状态与重试目标映射正确', () => {
    expect(isProcessingStatus('transcribing')).toBe(true);
    expect(isProcessingStatus('structuring')).toBe(true);
    expect(isProcessingStatus('uploaded')).toBe(false);
    expect(isProcessingStatus('ready')).toBe(false);
    expect(retryStatusForStage('transcribing')).toBe('transcribing');
    expect(retryStatusForStage('structuring')).toBe('structuring');
  });
});