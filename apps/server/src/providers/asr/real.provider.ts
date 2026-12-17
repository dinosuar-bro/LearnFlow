import { openAsBlob } from 'node:fs';
import path from 'node:path';
import {
  AsrProviderError,
  type AsrProvider,
  type AsrSegmentResult,
  type AsrTranscribeInput,
  type AsrTranscription,
  type FetchLike,
  type OpenAiCompatibleAsrOptions,
} from './types.js';

const TRANSCRIPTIONS_PATH = '/audio/transcriptions';

function buildEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${TRANSCRIPTIONS_PATH}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimeoutLike(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function fetchFailure(error: unknown): AsrProviderError {
  if (isTimeoutLike(error)) {
    return new AsrProviderError('ASR 请求超时', {
      kind: 'timeout',
      retryable: true,
      cause: error,
    });
  }
  return new AsrProviderError('ASR 网络请求失败', {
    kind: 'network',
    retryable: true,
    cause: error,
  });
}

/** 供应商错误体里可安全回显的短字段，用于区分「密钥无效」与「模型名不存在」。 */
export function readUpstreamReason(body: string): string | null {
  if (!body.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    if (isRecord(parsed)) {
      const error = isRecord(parsed.error) ? parsed.error : null;
      const message =
        typeof parsed.message === 'string'
          ? parsed.message
          : typeof error?.message === 'string'
            ? error.message
            : null;
      if (message) {
        return message.slice(0, 140);
      }
    }
  } catch {
    // 非 JSON 错误体（HTML 网关页等）不参与诊断，避免把整页内容带进日志。
  }
  return null;
}

function httpFailure(status: number, reason: string | null = null): AsrProviderError {
  const message = `ASR 服务返回 ${status}`;
  const detail = reason === null ? {} : { reason };
  if (status === 408) {
    return new AsrProviderError(message, { kind: 'timeout', retryable: true, status, ...detail });
  }
  if (status === 429) {
    return new AsrProviderError(message, { kind: 'rate_limited', retryable: true, status, ...detail });
  }
  if (status >= 500) {
    return new AsrProviderError(message, { kind: 'server', retryable: true, status, ...detail });
  }
  // 409/425 属于供应商侧暂时不可用，按可重试处理；其余 4xx 是请求本身有问题。
  if (status === 409 || status === 425) {
    return new AsrProviderError(message, { kind: 'server', retryable: true, status, ...detail });
  }
  return new AsrProviderError(message, { kind: 'client', retryable: false, status, ...detail });
}

function readConfidence(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;
}

/**
 * OpenAI verbose_json 的 segments 以秒为单位；这里只做结构校验与单位换算，
 * `start < end`、`seq_no` 单调等业务约束由转写 service 统一校验。
 */
function parseSegments(value: unknown): AsrSegmentResult[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }

  const segments: AsrSegmentResult[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      return null;
    }
    const start = item.start;
    const end = item.end;
    const text = item.text;
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) {
      return null;
    }
    if (typeof end !== 'number' || !Number.isFinite(end) || end < 0) {
      return null;
    }
    if (typeof text !== 'string') {
      return null;
    }
    segments.push({
      startMs: Math.round(start * 1000),
      endMs: Math.round(end * 1000),
      text,
      confidence: readConfidence(item.confidence),
    });
  }
  return segments;
}

function parseTranscription(payload: unknown, fallbackLanguage: string): AsrTranscription {
  const invalid = (): AsrProviderError =>
    new AsrProviderError('ASR 返回内容不符合契约', {
      kind: 'invalid_response',
      retryable: false,
    });

  if (!isRecord(payload)) {
    throw invalid();
  }

  const rawText = typeof payload.text === 'string' ? payload.text : '';
  const segments = parseSegments(payload.segments);

  // 部分供应商（如 SiliconFlow SenseVoiceSmall）不返回分段，但有完整文本。
  // 此时用全文构造一个全时段分段，让下游不必区分「无分段」场景。
  if (!segments) {
    const text = rawText.trim();
    if (!text) {
      throw new AsrProviderError('ASR 返回的转写为空', {
        kind: 'invalid_response',
        retryable: false,
      });
    }

    const language =
      typeof payload.language === 'string' && payload.language.trim()
        ? payload.language.trim()
        : fallbackLanguage;

    return {
      text,
      language,
      segments: [{ startMs: 0, endMs: 0, text, confidence: null }],
    };
  }

  const text = rawText.trim() ? rawText : segments.map((segment) => segment.text).join('\n');
  if (!text.trim()) {
    throw new AsrProviderError('ASR 返回的转写为空', {
      kind: 'invalid_response',
      retryable: false,
    });
  }

  const language =
    typeof payload.language === 'string' && payload.language.trim()
      ? payload.language.trim()
      : fallbackLanguage;

  return { text, language, segments };
}

/**
 * OpenAI 兼容 ASR 适配器：`POST {ASR_BASE_URL}/audio/transcriptions`，multipart 上传音频。
 *
 * 默认请求 verbose_json 以拿到带时间戳的分段；供应商不可用时只抛 `AsrProviderError`，
 * 由 service 层决定重试与状态推进，provider 内不做重试。
 */
export function createOpenAiCompatibleAsrProvider(
  options: OpenAiCompatibleAsrOptions,
): AsrProvider {
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const endpoint = buildEndpoint(options.baseUrl);

  return {
    name: 'openai-compatible',
    model: options.model,

    async transcribe(input: AsrTranscribeInput): Promise<AsrTranscription> {
      let blob: Blob;
      try {
        blob = await openAsBlob(
          input.filePath,
          input.mimeType ? { type: input.mimeType } : undefined,
        );
      } catch (error) {
        throw new AsrProviderError('无法读取音频文件', {
          kind: 'file_unreadable',
          retryable: false,
          cause: error,
        });
      }

      const form = new FormData();
      form.append('file', blob, input.filename ?? path.basename(input.filePath));
      form.append('model', options.model);
      form.append('language', input.language);
      form.append('response_format', 'verbose_json');

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${options.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(options.timeoutMs),
        });
      } catch (error) {
        throw fetchFailure(error);
      }

      if (!response.ok) {
        // 先读完错误体再取消：取消后 text() 拿不到供应商给的原因。
        const reason = await response
          .text()
          .then(readUpstreamReason)
          .catch(() => null);
        if (response.body) {
          await response.body.cancel().catch(() => undefined);
        }
        throw httpFailure(response.status, reason);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        throw new AsrProviderError('ASR 返回内容不是合法 JSON', {
          kind: 'invalid_response',
          retryable: false,
          status: response.status,
          cause: error,
        });
      }

      return parseTranscription(payload, input.language);
    },
  };
}
