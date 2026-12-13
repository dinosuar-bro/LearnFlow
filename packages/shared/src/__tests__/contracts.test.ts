import { describe, expect, it } from 'vitest';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_AUDIO_MIME_TYPES,
  DEFAULT_PAGE_SIZE,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  EXTRACTION_LIMITS,
  FAILED_STAGES,
  MAX_AUDIO_BYTES,
  MAX_PAGE_SIZE,
  RECORDING_STATUSES,
  REVIEW_RATINGS,
  REVIEW_STATES,
  TEXT_LIMITS,
  TODO_STATUSES,
  isApiErrorBody,
  isErrorCode,
} from '../index.js';

describe('共享契约', () => {
  it('错误码唯一且都有 HTTP 状态映射', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    for (const code of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(isErrorCode(code)).toBe(true);
    }
    expect(isErrorCode('NOT_A_CODE')).toBe(false);
  });

  it('枚举顺序与状态机一致', () => {
    expect(RECORDING_STATUSES).toEqual([
      'uploaded',
      'transcribing',
      'transcribed',
      'structuring',
      'ready',
      'failed',
    ]);
    expect(FAILED_STAGES).toEqual(['transcribing', 'structuring']);
    expect(TODO_STATUSES).toEqual(['pending', 'completed']);
    expect(REVIEW_STATES).toEqual(['new', 'known', 'fuzzy', 'unknown']);
    expect(REVIEW_RATINGS).toEqual(['known', 'fuzzy', 'unknown']);
  });

  it('音频限制与 ADR Q7 一致', () => {
    expect(MAX_AUDIO_BYTES).toBe(200 * 1024 * 1024);
    expect(ALLOWED_AUDIO_EXTENSIONS).toEqual(['mp3', 'm4a', 'wav', 'webm']);
    expect(ALLOWED_AUDIO_MIME_TYPES).toContain('audio/mpeg');
    expect(ALLOWED_AUDIO_MIME_TYPES).toContain('audio/webm');
  });

  it('分页与文本上限有明确默认值', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(20);
    expect(MAX_PAGE_SIZE).toBeGreaterThanOrEqual(DEFAULT_PAGE_SIZE);
    expect(TEXT_LIMITS.recordingTitle).toBe(200);
    expect(TEXT_LIMITS.segmentText).toBe(5000);
    expect(TEXT_LIMITS.flashcardFront).toBe(1000);
  });

  it('抽取切窗与单窗口上限有明确默认值', () => {
    expect(EXTRACTION_LIMITS.windowMaxCharacters).toBeGreaterThan(0);
    expect(EXTRACTION_LIMITS.windowMaxSegments).toBeGreaterThan(0);
    expect(EXTRACTION_LIMITS.windowOverlapSegments).toBeLessThan(
      EXTRACTION_LIMITS.windowMaxSegments,
    );
    expect(EXTRACTION_LIMITS.knowledgePointsPerWindow).toBeGreaterThan(0);
    expect(EXTRACTION_LIMITS.todosPerWindow).toBeGreaterThan(0);
    expect(EXTRACTION_LIMITS.flashcardsPerWindow).toBeGreaterThan(0);
  });

  it('能识别统一错误体，拒绝任意对象', () => {
    expect(
      isApiErrorBody({
        error: { code: 'NOT_FOUND', message: '录音不存在', details: [{ message: 'id' }] },
      }),
    ).toBe(true);
    expect(isApiErrorBody({ error: { code: 'WHATEVER', message: 'x' } })).toBe(false);
    expect(isApiErrorBody({ data: { status: 'ok' } })).toBe(false);
    expect(isApiErrorBody(null)).toBe(false);
  });
});
