import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOpenAiCompatibleAsrProvider } from '../real.provider.js';
import { AsrProviderError, type FetchLike } from '../types.js';

const API_KEY = 'secret-asr-key';

let tempDir: string;
let audioPath: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'learnflow-asr-'));
  audioPath = join(tempDir, 'sample.mp3');
  await writeFile(audioPath, Buffer.from('ID3mock-audio-bytes'));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function createProvider(fetchImpl: FetchLike) {
  return createOpenAiCompatibleAsrProvider({
    baseUrl: 'https://asr.example.com/v1/',
    apiKey: API_KEY,
    model: 'whisper-1',
    timeoutMs: 5_000,
    fetchImpl,
  });
}

async function expectProviderError(promise: Promise<unknown>): Promise<AsrProviderError> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof AsrProviderError)) {
      throw error;
    }
    return error;
  }
  throw new Error('预期 provider 抛错，但请求成功');
}

const validPayload = {
  text: '你好\n世界',
  language: 'zh-CN',
  segments: [
    { start: 0, end: 1.5, text: '你好', confidence: 0.9 },
    { start: 1.5, end: 3.2, text: '世界' },
  ],
};

describe('createOpenAiCompatibleAsrProvider', () => {
  it('按 OpenAI 兼容协议上传 multipart 并换算毫秒', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const provider = createProvider(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify(validPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const result = await provider.transcribe({
      filePath: audioPath,
      language: 'zh-CN',
      mimeType: 'audio/mpeg',
      filename: 'lecture.mp3',
    });

    expect(capturedUrl).toBe('https://asr.example.com/v1/audio/transcriptions');
    expect(capturedInit?.method).toBe('POST');

    const headers = new Headers(capturedInit?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${API_KEY}`);

    const form = capturedInit?.body as unknown as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('model')).toBe('whisper-1');
    expect(form.get('language')).toBe('zh-CN');
    expect(form.get('response_format')).toBe('verbose_json');
    const file = form.get('file') as unknown as { name?: string; size?: number; type?: string };
    expect(file.name).toBe('lecture.mp3');
    expect(file.type).toBe('audio/mpeg');
    expect(file.size).toBeGreaterThan(0);

    expect(result).toEqual({
      text: '你好\n世界',
      language: 'zh-CN',
      segments: [
        { startMs: 0, endMs: 1_500, text: '你好', confidence: 0.9 },
        { startMs: 1_500, endMs: 3_200, text: '世界', confidence: null },
      ],
    });
  });

  it('缺少 text 时用分段拼接全文', async () => {
    const provider = createProvider(
      async () =>
        new Response(JSON.stringify({ segments: [{ start: 0, end: 1, text: '第一段' }] }), {
          status: 200,
        }),
    );

    const result = await provider.transcribe({ filePath: audioPath, language: 'zh-CN' });
    expect(result.text).toBe('第一段');
    expect(result.language).toBe('zh-CN');
  });

  it('网络异常标记为可重试', async () => {
    const provider = createProvider(async () => {
      throw new TypeError('fetch failed');
    });

    const error = await expectProviderError(
      provider.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(error.kind).toBe('network');
    expect(error.retryable).toBe(true);
  });

  it('超时标记为可重试', async () => {
    const provider = createProvider(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });

    const error = await expectProviderError(
      provider.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(error.kind).toBe('timeout');
    expect(error.retryable).toBe(true);
  });

  it('429 标记为可重试，401 不可重试且不泄漏密钥', async () => {
    const rateLimited = createProvider(async () => new Response('', { status: 429 }));
    const limitedError = await expectProviderError(
      rateLimited.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(limitedError.kind).toBe('rate_limited');
    expect(limitedError.retryable).toBe(true);
    expect(limitedError.status).toBe(429);

    const unauthorized = createProvider(async () => new Response('', { status: 401 }));
    const authError = await expectProviderError(
      unauthorized.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(authError.kind).toBe('client');
    expect(authError.retryable).toBe(false);
    expect(authError.status).toBe(401);
    expect(authError.message).not.toContain(API_KEY);
  });

  it('5xx 标记为可重试', async () => {
    const provider = createProvider(async () => new Response('', { status: 503 }));
    const error = await expectProviderError(
      provider.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(error.kind).toBe('server');
    expect(error.retryable).toBe(true);
  });

  it('非法 JSON 不重试', async () => {
    const provider = createProvider(async () => new Response('not-json', { status: 200 }));
    const error = await expectProviderError(
      provider.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(error.kind).toBe('invalid_response');
    expect(error.retryable).toBe(false);
  });

  it('缺少 segments 但有 text 时回退为全时段分段', async () => {
    const provider = createProvider(
      async () => new Response(JSON.stringify({ text: '只有全文' }), { status: 200 }),
    );
    const result = await provider.transcribe({
      filePath: audioPath,
      language: 'zh-CN',
    });
    expect(result.text).toBe('只有全文');
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 0,
      text: '只有全文',
    });
  });

  it('缺少 segments 且 text 为空时抛错', async () => {
    const provider = createProvider(
      async () => new Response(JSON.stringify({ text: '' }), { status: 200 }),
    );
    const error = await expectProviderError(
      provider.transcribe({ filePath: audioPath, language: 'zh-CN' }),
    );
    expect(error.kind).toBe('invalid_response');
    expect(error.message).toContain('转写为空');
  });

  it('音频文件不可读时不重试', async () => {
    const provider = createProvider(async () => new Response('{}', { status: 200 }));
    const error = await expectProviderError(
      provider.transcribe({ filePath: join(tempDir, 'missing.mp3'), language: 'zh-CN' }),
    );
    expect(error.kind).toBe('file_unreadable');
    expect(error.retryable).toBe(false);
  });
});
