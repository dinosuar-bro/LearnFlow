import { describe, expect, it } from 'vitest';
import { parseRangeHeader } from '../range.js';

describe('parseRangeHeader', () => {
  it('无 Range 头返回 none', () => {
    expect(parseRangeHeader(undefined, 100)).toEqual({ kind: 'none' });
  });

  it('解析闭区间并截断越界 end', () => {
    expect(parseRangeHeader('bytes=0-3', 100)).toEqual({ kind: 'range', start: 0, end: 3 });
    expect(parseRangeHeader('bytes=5-100', 10)).toEqual({ kind: 'range', start: 5, end: 9 });
    expect(parseRangeHeader('bytes=0-', 10)).toEqual({ kind: 'range', start: 0, end: 9 });
  });

  it('解析后缀范围', () => {
    expect(parseRangeHeader('bytes=-5', 10)).toEqual({ kind: 'range', start: 5, end: 9 });
    expect(parseRangeHeader('bytes=-20', 10)).toEqual({ kind: 'range', start: 0, end: 9 });
  });

  it('非法或多段 Range 返回 invalid', () => {
    expect(parseRangeHeader('bytes=-0', 10)).toEqual({ kind: 'invalid' });
    expect(parseRangeHeader('bytes=10-', 10)).toEqual({ kind: 'invalid' });
    expect(parseRangeHeader('bytes=5-4', 10)).toEqual({ kind: 'invalid' });
    expect(parseRangeHeader('bytes=0-1,3-4', 10)).toEqual({ kind: 'invalid' });
    expect(parseRangeHeader('items=0-1', 10)).toEqual({ kind: 'invalid' });
    expect(parseRangeHeader('bytes=0-1', 0)).toEqual({ kind: 'invalid' });
  });
});