import { describe, expect, it } from 'vitest';
import { AppError } from '../../lib/app-error.js';
import {
  DEFAULT_RETRY_DELAYS_MS,
  validateSegments,
} from '../transcription.service.js';

function expectValidationError(segments: Parameters<typeof validateSegments>[0], message: string) {
  try {
    validateSegments(segments);
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('PROCESSING_FAILED');
    expect(appError.message).toContain(message);
    return;
  }
  throw new Error('预期分段校验失败，但校验通过');
}

describe('转写分段校验', () => {
  it('接受合法分段', () => {
    expect(() =>
      validateSegments([
        { startMs: 0, endMs: 1_000, text: '第一段', confidence: 0.9 },
        { startMs: 1_000, endMs: 2_000, text: '第二段', confidence: null },
      ]),
    ).not.toThrow();
  });

  it('拒绝空分段', () => {
    expectValidationError([], '缺少分段');
  });

  it('拒绝结束时间不大于开始时间', () => {
    expectValidationError(
      [{ startMs: 1_000, endMs: 1_000, text: '空段', confidence: null }],
      '结束时间必须大于开始时间',
    );
  });

  it('拒绝时间倒序的分段', () => {
    expectValidationError(
      [
        { startMs: 1_000, endMs: 2_000, text: '第一段', confidence: null },
        { startMs: 500, endMs: 1_500, text: '第二段', confidence: null },
      ],
      '开始时间必须单调递增',
    );
  });

  it('拒绝空文本与超长文本', () => {
    expectValidationError(
      [{ startMs: 0, endMs: 1_000, text: '   ', confidence: null }],
      '文本不能为空',
    );
    expectValidationError(
      [{ startMs: 0, endMs: 1_000, text: '长'.repeat(5_001), confidence: null }],
      '超过',
    );
  });

  it('默认退避与计划书一致', () => {
    expect(DEFAULT_RETRY_DELAYS_MS).toEqual([2_000, 8_000, 20_000]);
  });
});