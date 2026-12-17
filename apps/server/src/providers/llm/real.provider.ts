import {
  DEFAULT_LLM_TEMPERATURE,
  LlmProviderError,
  type FetchLike,
  type LlmCompletionRequest,
  type LlmProvider,
  type OpenAiCompatibleLlmOptions,
} from './types.js';

const CHAT_COMPLETIONS_PATH = '/chat/completions';

function buildEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${CHAT_COMPLETIONS_PATH}`;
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

function fetchFailure(error: unknown): LlmProviderError {
  if (isTimeoutLike(error)) {
    return new LlmProviderError('LLM 请求超时', {
      kind: 'timeout',
      retryable: true,
      cause: error,
    });
  }
  return new LlmProviderError('LLM 网络请求失败', {
    kind: 'network',
    retryable: true,
    cause: error,
  });
}

/** 供应商错误体里可安全回显的短字段，用于区分「余额不足」与「参数非法」。 */
function readUpstreamReason(body: string): string | null {
  if (!body.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    if (isRecord(parsed)) {
      const message = typeof parsed.message === 'string' ? parsed.message : null;
      const code = typeof parsed.code === 'number' ? parsed.code : null;
      if (message) {
        return code === null ? message.slice(0, 120) : `${code} ${message}`.slice(0, 140);
      }
    }
  } catch {
    // 非 JSON 错误体按无诊断信息处理，避免把 HTML 页面写进日志。
  }
  return null;
}

function httpFailure(status: number, reason: string | null = null): LlmProviderError {
  const message = reason ? `LLM 服务返回 ${status}：${reason}` : `LLM 服务返回 ${status}`;
  const detail = reason === null ? {} : { reason };
  if (status === 402) {
    // 余额不足属于账户问题，重试不会自愈。
    return new LlmProviderError(message, { kind: 'client', retryable: false, status, ...detail });
  }
  if (status === 408) {
    return new LlmProviderError(message, { kind: 'timeout', retryable: true, status, ...detail });
  }
  if (status === 429) {
    return new LlmProviderError(message, { kind: 'rate_limited', retryable: true, status, ...detail });
  }
  if (status >= 500) {
    return new LlmProviderError(message, { kind: 'server', retryable: true, status, ...detail });
  }
  // 409/425 表示供应商侧暂时不可用，按可重试处理；其余 4xx 是请求本身有问题。
  if (status === 409 || status === 425) {
    return new LlmProviderError(message, { kind: 'server', retryable: true, status, ...detail });
  }
  return new LlmProviderError(message, { kind: 'client', retryable: false, status, ...detail });
}

function invalidResponse(message: string, cause?: unknown): LlmProviderError {
  return new LlmProviderError(message, {
    kind: 'invalid_response',
    retryable: false,
    ...(cause === undefined ? {} : { cause }),
  });
}

/**
 * 从 OpenAI 兼容响应中取出 `choices[0].message.content` 并解析 JSON。
 * 只接受字符串内容与严格 JSON；带代码围栏或多余文本的响应按非法响应处理。
 */
function parseCompletion(payload: unknown): unknown {
  if (!isRecord(payload)) {
    throw invalidResponse('LLM 返回内容不符合契约');
  }

  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw invalidResponse('LLM 返回缺少 choices');
  }

  const choice = choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw invalidResponse('LLM 返回缺少 message');
  }

  const rawContent = choice.message.content;
  if (typeof rawContent !== 'string') {
    throw invalidResponse('LLM 返回内容不是字符串');
  }

  const content = rawContent.trim().replace(/^\uFEFF/, '');
  if (!content) {
    throw invalidResponse('LLM 返回内容为空');
  }

  try {
    return JSON.parse(content) as unknown;
  } catch (error) {
    throw invalidResponse('LLM 返回内容不是合法 JSON', error);
  }
}

/**
 * OpenAI 兼容 Chat Completions 适配器（SiliconFlow / DeepSeek 均可）：
 * `POST {LLM_BASE_URL}/chat/completions`。
 *
 * 请求启用 JSON 模式并关闭流式；provider 内不做重试，由抽取 service 决定失败处理。
 */
export function createOpenAiCompatibleLlmProvider(
  options: OpenAiCompatibleLlmOptions,
): LlmProvider {
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const endpoint = buildEndpoint(options.baseUrl);
  const defaultTemperature = options.temperature ?? DEFAULT_LLM_TEMPERATURE;

  return {
    name: 'openai-compatible',
    model: options.model,

    async completeJson(request: LlmCompletionRequest): Promise<unknown> {
      const body: Record<string, unknown> = {
        model: options.model,
        messages: [
          { role: 'system', content: request.systemPrompt },
          { role: 'user', content: request.userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: request.temperature ?? defaultTemperature,
        stream: false,
        ...(options.extraBody ? { ...options.extraBody } : {}),
      };
      if (request.maxOutputTokens !== undefined) {
        body.max_tokens = request.maxOutputTokens;
      }

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs),
        });
      } catch (error) {
        throw fetchFailure(error);
      }

      if (!response.ok) {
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
        throw invalidResponse('LLM 返回内容不是合法 JSON', error);
      }

      return parseCompletion(payload);
    },
  };
}
