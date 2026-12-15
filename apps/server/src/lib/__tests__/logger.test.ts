import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger, redactText, sanitizeLogContext, toLogError } from '../logger.js';

describe('redactText', () => {
  it('抹掉 Bearer 串、常见密钥参数与 sk- 前缀密钥', () => {
    const text =
      'upstream 401 Authorization: Bearer abc.def-123 api_key=sk-live-123456789 token: xyz sk-ABCDEFGH12345678';
    const redacted = redactText(text);

    expect(redacted).not.toContain('abc.def-123');
    expect(redacted).not.toContain('sk-live-123456789');
    expect(redacted).not.toContain('xyz');
    expect(redacted).not.toContain('sk-ABCDEFGH12345678');
  });

  it('抹掉 URL 查询参数与本地绝对路径', () => {
    const redacted = redactText(
      'GET https://api.example.com/v1?key=secret-value&x=1 failed at D:\\vscode\\LearnFlow\\storage\\a.mp3',
    );

    expect(redacted).not.toContain('secret-value');
    expect(redacted).not.toContain('D:\\vscode');
    expect(redacted).toContain('<local-path>');
  });

  it('超长消息被截断，避免把整段正文写进日志', () => {
    const redacted = redactText('x'.repeat(500), 50);
    expect(redacted).toHaveLength(51);
    expect(redacted.endsWith('…')).toBe(true);
  });
});

describe('logger 白名单', () => {
  let output: string[];
  let writeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    output = [];
    writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      output.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    writeSpy.mockRestore();
  });

  it('丢弃音频路径、正文与卡片内容，保留元数据', () => {
    const sanitized = sanitizeLogContext({
      recordingId: '01a26df1',
      stage: 'transcribing',
      durationMs: 12,
      transcriptText: '这是整段转写正文',
      filePath: 'D:/storage/recordings/01a26df1/original.mp3',
      cardFront: '卡片正面内容',
      knowledgePointTitle: '知识点标题',
      audioBody: Buffer.from('binary'),
    });

    expect(sanitized).toEqual({
      recordingId: '01a26df1',
      stage: 'transcribing',
      durationMs: 12,
    });
  });

  it('新增日志字段不再需要登记，长自由文本自动脱敏截断', () => {
    const sanitized = sanitizeLogContext({
      someNewMetric: 42,
      anotherFlag: true,
      reason: 'status_changed',
      longNote: `${'x'.repeat(400)} token=abcdef123456`,
    });

    expect(sanitized).toMatchObject({
      someNewMetric: 42,
      anotherFlag: true,
      reason: 'status_changed',
    });
    const longNote = String(sanitized.longNote);
    expect(longNote.length).toBeLessThanOrEqual(201);
    expect(longNote).not.toContain('abcdef123456');
  });

  it('请求路径与文件大小等元数据不会被误拦', () => {
    const sanitized = sanitizeLogContext({
      requestId: 'abc',
      method: 'PATCH',
      path: '/api/v1/knowledge-points/01a2',
      status: 404,
      durationMs: 22,
      fileSizeBytes: 24044,
      mimeType: 'audio/wav',
      sourceDurationMs: 3000,
      processedBytes: 0,
      retryCount: 2,
    });

    expect(sanitized).toEqual({
      requestId: 'abc',
      method: 'PATCH',
      path: '/api/v1/knowledge-points/01a2',
      status: 404,
      durationMs: 22,
      fileSizeBytes: 24044,
      mimeType: 'audio/wav',
      sourceDurationMs: 3000,
      processedBytes: 0,
      retryCount: 2,
    });
  });

  it('嵌套对象只在 error / db 上递归，其余结构整体丢弃', () => {
    const sanitized = sanitizeLogContext({
      error: toLogError(new Error('boom')),
      db: 'ok',
      requestBody: { title: '上传标题', audio: 'base64...' },
    });

    expect(sanitized.db).toBe('ok');
    expect(sanitized.error).toEqual({ name: 'Error', detail: 'boom' });
    expect(sanitized).not.toHaveProperty('requestBody');
  });

  it('写盘记录同样经过裁剪，且带上 level / message / time', () => {
    logger.error('transcription_failed', {
      recordingId: '01a26df1',
      stage: 'transcribing',
      errorCode: 'ASR_FAILED',
      transcriptText: '这是整段转写正文',
    });

    expect(output).toHaveLength(1);
    const record = JSON.parse(output[0] as string) as Record<string, unknown>;
    expect(record).toMatchObject({
      level: 'error',
      message: 'transcription_failed',
      recordingId: '01a26df1',
      stage: 'transcribing',
      errorCode: 'ASR_FAILED',
    });
    expect(typeof record.time).toBe('string');
    expect(record).not.toHaveProperty('transcriptText');
  });

  it('失败日志带上 stage 与 errorCode，错误消息已脱敏', () => {
    logger.error('extraction_failed', {
      recordingId: '01a26df1',
      stage: 'structuring',
      durationMs: 30,
      errorCode: 'LLM_FAILED',
      error: toLogError(new Error('call failed with token=abcdef123456')),
    });

    const record = JSON.parse(output[0] as string) as {
      message: string;
      stage: string;
      errorCode: string;
      error: { name: string; detail: string };
    };
    expect(record).toMatchObject({
      message: 'extraction_failed',
      stage: 'structuring',
      errorCode: 'LLM_FAILED',
    });
    expect(record.error.detail).not.toContain('abcdef123456');
    expect(record.error.detail).toContain('call failed with');
  });
});