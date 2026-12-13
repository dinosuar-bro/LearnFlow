import { describe, expect, it } from 'vitest';
import {
  parseSilenceBounds,
  pickCutPoint,
  planCuts,
} from '../ffmpeg.provider.js';

const NO_SILENCE = { intervals: [] };

describe('silencedetect 输出解析', () => {
  it('解析 start/end 并按出现顺序配对成区间', () => {
    const stderr = [
      '[silencedetect @ 0x1] silence_start: 1.99993',
      '[silencedetect @ 0x1] silence_end: 3.50005 | silence_duration: 1.50011',
      'size=N/A time=00:00:06.00 bitrate=N/A speed= 400x',
    ].join('\n');

    expect(parseSilenceBounds(stderr)).toEqual({
      starts: [1.99993],
      ends: [3.50005],
      intervals: [{ start: 1.99993, end: 3.50005 }],
    });
  });

  it('多段静音各自配对，不交叉', () => {
    const stderr = [
      'silence_start: 1.0',
      'silence_end: 2.0',
      'silence_start: 5.0',
      'silence_end: 6.0',
    ].join('\n');

    expect(parseSilenceBounds(stderr).intervals).toEqual([
      { start: 1, end: 2 },
      { start: 5, end: 6 },
    ]);
  });

  it('忽略负数与非法值，且不把孤立的 end 当成区间', () => {
    const stderr = 'silence_end: 2.5\nsilence_start: -1\nsilence_end: abc';
    expect(parseSilenceBounds(stderr)).toEqual({
      starts: [],
      ends: [2.5],
      intervals: [],
    });
  });

  it('没有输出时返回空结果', () => {
    expect(parseSilenceBounds('')).toEqual({ starts: [], ends: [], intervals: [] });
  });
});

describe('静音切点选择', () => {
  const silence = {
    intervals: [
      { start: 1, end: 2 },
      { start: 5, end: 6 },
      { start: 9, end: 10 },
    ],
  };

  it('窗口内没有静音时返回 null', () => {
    expect(pickCutPoint(silence, 4, 3, 4.5)).toBeNull();
  });

  it('取窗口与静音交集的中点', () => {
    // 目标 2s，窗口 [0.5, 3]：1~2s 静音完整落在窗口内，中点为 1.5。
    expect(pickCutPoint(silence, 2, 0.5, 3)).toBe(1.5);
  });

  it('静音跨越整个窗口时取窗口中心', () => {
    // 长停顿 10~20s 完全覆盖窗口 [12, 15]，切在窗口中心 13.5 不会截断词。
    expect(pickCutPoint({ intervals: [{ start: 10, end: 20 }] }, 15, 12, 15)).toBe(13.5);
  });

  it('多个候选时取最靠近目标的一个', () => {
    // 目标 9.2：[4, 11] 内 5~6 中点是 5.5，9~10 中点是 9.5，后者更近。
    expect(pickCutPoint(silence, 9.2, 4, 11)).toBe(9.5);
    expect(pickCutPoint(silence, 6.2, 4, 11)).toBe(5.5);
  });

  it('无可用静音时返回 null，调用方退化为硬切', () => {
    expect(pickCutPoint(NO_SILENCE, 10, 5, 10)).toBeNull();
    expect(pickCutPoint(silence, 10, 100, 200)).toBeNull();
  });
});

describe('切分方案', () => {
  it('时长未超上限时只产出一段', () => {
    expect(planCuts(60_000, 300_000, NO_SILENCE)).toEqual([
      { startMs: 0, durationMs: 60_000 },
    ]);
  });

  it('segmentSeconds=0 表示不切分', () => {
    expect(planCuts(3_600_000, 0, NO_SILENCE)).toEqual([
      { startMs: 0, durationMs: 3_600_000 },
    ]);
  });

  it('找不到静音时按上限硬切，且每段不超过上限', () => {
    const plans = planCuts(25_000, 10_000, NO_SILENCE);
    expect(plans.length).toBeGreaterThanOrEqual(3);
    for (const plan of plans) {
      expect(plan.durationMs).toBeLessThanOrEqual(10_000);
    }
    expect(plans[plans.length - 1]!.startMs + plans[plans.length - 1]!.durationMs).toBe(25_000);
  });

  it('优先切在静音处', () => {
    // 目标 10s，窗口 [6, 10]：8~9s 静音中点 8.5s 被采用。
    const plans = planCuts(20_000, 10_000, { intervals: [{ start: 8, end: 9 }] });
    expect(plans[0]).toEqual({ startMs: 0, durationMs: 8_500 });
    expect(plans[1]!.startMs).toBe(8_500);
  });

  it('静音横跨整个目标窗口时切在交集中心', () => {
    // 2~3.5s 静音覆盖窗口 [1.8, 3]，交集为 [2, 3]，中心 2.5s。
    const plans = planCuts(20_000, 3_000, { intervals: [{ start: 2, end: 3.5 }] });
    expect(plans[0]).toEqual({ startMs: 0, durationMs: 2_500 });
  });

  it('切点过近时回退为按上限硬切，避免碎段', () => {
    // 静音中点 2.5s，低于「至少 segmentMs * 0.3 = 3s」的下限。
    const plans = planCuts(20_000, 10_000, { intervals: [{ start: 2, end: 3 }] });
    expect(plans[0]).toEqual({ startMs: 0, durationMs: 10_000 });
  });

  it('分段首尾相接且覆盖全时长', () => {
    const plans = planCuts(95_000, 30_000, NO_SILENCE);
    expect(plans[0]!.startMs).toBe(0);
    const end = plans[plans.length - 1]!.startMs + plans[plans.length - 1]!.durationMs;
    expect(end).toBe(95_000);
    for (let index = 1; index < plans.length; index += 1) {
      expect(plans[index]!.startMs).toBe(plans[index - 1]!.startMs + plans[index - 1]!.durationMs);
    }
  });
});