import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { AppError } from './app-error.js';

const DEFAULT_MAX_FIELD_BYTES = 16 * 1024;
const MAX_HEADER_BYTES = 8 * 1024;
const MAX_PREAMBLE_BYTES = 8 * 1024;
const HEADER_BYTES_FOR_MAGIC = 16;

export interface MultipartFileMeta {
  fieldName: string;
  filename: string;
  mimeType: string;
}

export interface MultipartFile extends MultipartFileMeta {
  tempPath: string;
  sizeBytes: number;
  /** 文件开头最多 16 字节，供 magic bytes 校验与测试使用。 */
  header: Buffer;
}

export interface MultipartParseOptions {
  tempDir: string;
  maxFileBytes: number;
  maxFieldBytes?: number;
  fileFieldName?: string;
  /** 在写入文件内容前校验扩展名与 MIME，尽早拒绝伪造文件。 */
  validateFilePart?: (meta: MultipartFileMeta) => void;
  /** 凑够文件头后立即校验 magic bytes。 */
  validateFileContent?: (header: Buffer, meta: MultipartFileMeta) => void;
}

export interface MultipartParseResult {
  fields: Record<string, string>;
  file: MultipartFile;
}

interface FieldSink {
  kind: 'field';
  name: string;
  chunks: Buffer[];
  size: number;
}

interface FileSink {
  kind: 'file';
  meta: MultipartFileMeta;
  tempPath: string;
  handle: FileHandle;
  size: number;
  header: Buffer;
  contentValidated: boolean;
}

type Sink = FieldSink | FileSink;

type ParserState = 'preamble' | 'headers' | 'body' | 'after' | 'done';

interface DelimiterMatch {
  index: number;
  closing: boolean;
  incomplete: boolean;
}

/**
 * 只支持表单中恰好一个音频文件；浏览器生成的 boundary 不会出现在文件内容里。
 *
 * 解析器以 Buffer 窗口扫描 boundary：文件数据随到随写，窗口只保留可能被截断的
 * boundary 尾部，因此 200 MB 上传不会把整个文件读进内存。
 */
export async function parseMultipartUpload(
  stream: Readable,
  contentType: string | undefined,
  options: MultipartParseOptions,
): Promise<MultipartParseResult> {
  const boundary = extractBoundary(contentType);
  if (!boundary) {
    throw new AppError('VALIDATION_ERROR', '请求必须是 multipart/form-data 并包含 boundary');
  }

  const delimiter = Buffer.from(`\r\n--${boundary}`, 'latin1');
  const maxFieldBytes = options.maxFieldBytes ?? DEFAULT_MAX_FIELD_BYTES;
  const fileFieldName = options.fileFieldName ?? 'audio';

  const fields: Record<string, string> = {};
  let buffer = Buffer.from('\r\n', 'latin1');

  // 用对象承载可变状态：TS 不会把闭包内的赋值误判成 never。
  const parser = {
    sink: null as Sink | null,
    file: null as MultipartFile | null,
    state: 'preamble' as ParserState,
  };

  await mkdir(options.tempDir, { recursive: true });

  const append = (chunk: Buffer): void => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
  };

  const writeSink = async (data: Buffer): Promise<void> => {
    const sink = parser.sink;
    if (!sink || data.length === 0) {
      return;
    }

    if (sink.kind === 'field') {
      if (sink.size + data.length > maxFieldBytes) {
        throw new AppError('VALIDATION_ERROR', '表单文本字段过大');
      }
      sink.chunks.push(Buffer.from(data));
      sink.size += data.length;
      return;
    }

    if (sink.size + data.length > options.maxFileBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE', '音频文件超过 200 MB 上限');
    }

    await sink.handle.write(data);
    sink.size += data.length;

    if (sink.header.length < HEADER_BYTES_FOR_MAGIC) {
      const missing = HEADER_BYTES_FOR_MAGIC - sink.header.length;
      sink.header = Buffer.concat([sink.header, data.subarray(0, missing)]);
      if (!sink.contentValidated && sink.header.length >= HEADER_BYTES_FOR_MAGIC) {
        options.validateFileContent?.(sink.header, sink.meta);
        sink.contentValidated = true;
      }
    }
  };

  const finalizeSink = async (): Promise<void> => {
    const sink = parser.sink;
    if (!sink) {
      return;
    }

    if (sink.kind === 'field') {
      fields[sink.name] = Buffer.concat(sink.chunks).toString('utf8');
      parser.sink = null;
      return;
    }

    if (!sink.contentValidated) {
      if (sink.header.length === 0) {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', '音频文件为空或格式不受支持');
      }
      options.validateFileContent?.(sink.header, sink.meta);
      sink.contentValidated = true;
    }

    await sink.handle.close();
    parser.file = {
      ...sink.meta,
      tempPath: sink.tempPath,
      sizeBytes: sink.size,
      header: sink.header,
    };
    parser.sink = null;
  };

  const startPart = async (headerBlock: string): Promise<void> => {
    const part = parsePartHeaders(headerBlock);

    if (part.filename !== undefined) {
      if (parser.file) {
        throw new AppError('VALIDATION_ERROR', '一次只能上传一个音频文件');
      }
      if (part.name !== fileFieldName) {
        throw new AppError('VALIDATION_ERROR', `音频文件字段必须命名为 ${fileFieldName}`);
      }

      const meta: MultipartFileMeta = {
        fieldName: part.name,
        filename: part.filename,
        mimeType: part.contentType ?? 'application/octet-stream',
      };
      options.validateFilePart?.(meta);

      const tempPath = path.join(options.tempDir, `${randomUUID()}.part`);
      const handle = await open(tempPath, 'wx');
      parser.sink = {
        kind: 'file',
        meta,
        tempPath,
        handle,
        size: 0,
        header: Buffer.alloc(0),
        contentValidated: false,
      };
      return;
    }

    if (!part.name) {
      throw new AppError('VALIDATION_ERROR', 'multipart 分段缺少 name');
    }
    parser.sink = { kind: 'field', name: part.name, chunks: [], size: 0 };
  };

  const processBuffer = async (): Promise<void> => {
    for (;;) {
      if (parser.state === 'done') {
        buffer = Buffer.alloc(0);
        return;
      }

      if (parser.state === 'preamble' || parser.state === 'body') {
        const match = findDelimiter(buffer, delimiter);

        if (!match) {
          if (parser.state === 'preamble') {
            if (buffer.length > MAX_PREAMBLE_BYTES + delimiter.length) {
              throw new AppError('VALIDATION_ERROR', 'multipart 请求缺少起始 boundary');
            }
            return;
          }

          const keep = delimiter.length - 1;
          if (buffer.length > keep) {
            await writeSink(buffer.subarray(0, buffer.length - keep));
            buffer = buffer.subarray(buffer.length - keep);
          }
          return;
        }

        if (match.incomplete) {
          if (match.index > 0) {
            await writeSink(buffer.subarray(0, match.index));
            buffer = buffer.subarray(match.index);
          }
          return;
        }

        if (match.index > 0) {
          await writeSink(buffer.subarray(0, match.index));
        }
        buffer = buffer.subarray(match.index + delimiter.length);

        if (parser.state === 'body') {
          await finalizeSink();
        }
        parser.state = 'after';
        continue;
      }

      if (parser.state === 'after') {
        if (buffer.length < 2) {
          return;
        }

        if (buffer[0] === 0x2d && buffer[1] === 0x2d) {
          buffer = buffer.subarray(2);
          parser.state = 'done';
          continue;
        }

        if (buffer[0] === 0x0d && buffer[1] === 0x0a) {
          buffer = buffer.subarray(2);
          parser.state = 'headers';
          continue;
        }

        throw new AppError('VALIDATION_ERROR', 'multipart boundary 后缺少换行或结束标记');
      }

      if (parser.state === 'headers') {
        const headerEnd = buffer.indexOf('\r\n\r\n', 0, 'latin1');
        if (headerEnd === -1) {
          if (buffer.length > MAX_HEADER_BYTES) {
            throw new AppError('VALIDATION_ERROR', 'multipart 分段头过大');
          }
          return;
        }

        const headerBlock = buffer.subarray(0, headerEnd).toString('utf8');
        buffer = buffer.subarray(headerEnd + 4);
        await startPart(headerBlock);
        parser.state = 'body';
        continue;
      }
    }
  };

  try {
    for await (const chunk of stream) {
      if (parser.state === 'done') {
        continue;
      }
      append(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      await processBuffer();
    }

    if (parser.state !== 'done') {
      throw new AppError('VALIDATION_ERROR', '上传数据不完整');
    }

    if (parser.sink) {
      await finalizeSink();
    }

    if (!parser.file) {
      throw new AppError('VALIDATION_ERROR', '缺少音频文件');
    }

    return { fields, file: parser.file };
  } catch (error) {
    const sink = parser.sink;
    const pendingTempPath =
      (sink?.kind === 'file' ? sink.tempPath : null) ?? parser.file?.tempPath ?? null;

    if (sink?.kind === 'file') {
      await sink.handle.close().catch(() => undefined);
    }
    parser.sink = null;

    if (pendingTempPath) {
      await unlink(pendingTempPath).catch(() => undefined);
    }
    throw error;
  }
}

function extractBoundary(contentType: string | undefined): string | null {
  if (!contentType || !/^multipart\/form-data\b/i.test(contentType)) {
    return null;
  }

  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  if (!boundary || boundary.length > 200) {
    return null;
  }
  return boundary;
}

function findDelimiter(buffer: Buffer, delimiter: Buffer): DelimiterMatch | null {
  let from = 0;

  for (;;) {
    const index = buffer.indexOf(delimiter, from);
    if (index === -1) {
      return null;
    }

    const after = index + delimiter.length;
    if (buffer.length < after + 2) {
      return { index, closing: false, incomplete: true };
    }

    if (buffer[after] === 0x2d && buffer[after + 1] === 0x2d) {
      return { index, closing: true, incomplete: false };
    }

    if (buffer[after] === 0x0d && buffer[after + 1] === 0x0a) {
      return { index, closing: false, incomplete: false };
    }

    from = index + 1;
  }
}

interface PartHeaders {
  name?: string;
  filename?: string;
  contentType?: string;
}

function parsePartHeaders(block: string): PartHeaders {
  const headers = new Map<string, string>();

  for (const line of block.split('\r\n')) {
    const separator = line.indexOf(':');
    if (separator <= 0) {
      continue;
    }
    headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
  }

  const disposition = headers.get('content-disposition');
  const params = disposition ? parseDispositionParams(disposition) : {};
  const encodedFilename = params['filename*'];

  let filename = params.filename;
  if (encodedFilename) {
    const encoded = /^[^']*'[^']*'(.*)$/.exec(encodedFilename)?.[1] ?? encodedFilename;
    try {
      filename = decodeURIComponent(encoded);
    } catch {
      filename = encoded;
    }
  }

  return {
    ...(params.name ? { name: params.name } : {}),
    ...(filename !== undefined ? { filename } : {}),
    ...(headers.get('content-type') ? { contentType: headers.get('content-type') } : {}),
  };
}

function parseDispositionParams(disposition: string): Record<string, string> {
  const params: Record<string, string> = {};
  const pattern = /;\s*([a-zA-Z0-9*_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g;

  for (const match of disposition.matchAll(pattern)) {
    const key = match[1]?.toLowerCase();
    if (!key) {
      continue;
    }
    const raw = match[2] ?? match[3] ?? '';
    params[key] = raw.replace(/\\(["\\])/g, '$1').trim();
  }

  return params;
}