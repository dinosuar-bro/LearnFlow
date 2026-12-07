/**
 * 单段 HTTP Range 解析。MVP 不支持多段 Range（multipart/byteranges），
 * 遇到多段、语法错误或越界统一按 416 处理，由调用方附带 `Content-Range: bytes *\/size`。
 */
export type ParsedRange =
  | { kind: 'none' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'invalid' };

const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/i;

export function parseRangeHeader(header: string | undefined, size: number): ParsedRange {
  if (!header) {
    return { kind: 'none' };
  }

  const match = RANGE_PATTERN.exec(header.trim());
  if (!match) {
    return { kind: 'invalid' };
  }

  const [, rawStart = '', rawEnd = ''] = match;
  if (rawStart === '' && rawEnd === '') {
    return { kind: 'invalid' };
  }

  if (size <= 0) {
    return { kind: 'invalid' };
  }

  // 后缀范围：bytes=-500 表示最后 500 字节。
  if (rawStart === '') {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: 'invalid' };
    }
    const start = Math.max(size - suffixLength, 0);
    return { kind: 'range', start, end: size - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) {
    return { kind: 'invalid' };
  }

  if (rawEnd === '') {
    return { kind: 'range', start, end: size - 1 };
  }

  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) {
    return { kind: 'invalid' };
  }

  return { kind: 'range', start, end: Math.min(end, size - 1) };
}