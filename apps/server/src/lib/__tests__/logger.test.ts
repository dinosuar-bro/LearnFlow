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

  it('白名单丢弃音频路径、正文与卡片内容', () => {
    const sanitized = sanitizeLogContext({
      recordingId: '01a26df1',
      stage: 'transcribing',
      durationMs: 12,
      transcriptText: '这是整段转写正文',
      filePath: 'D:/storage/recordings/01a26df1/original.mp3',
      cardFront: '卡片正面内容',
    });

    expect(sanitized).toEqual({
      recordingId: '01a26df1',
      stage: 'transcribing',
      durationMs: 12,
    });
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
      error: { name: string; message: string };
    };
    expect(record).toMatchObject({
      message: 'extraction_failed',
      stage: 'structuring',
      errorCode: 'LLM_FAILED',
    });
    expect(record.error.message).not.toContain('abcdef123456');
  });
});