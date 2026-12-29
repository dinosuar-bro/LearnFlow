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
      const nested = isRecord(parsed.error) ? parsed.error : null;
      const message =
        typeof nested?.message === 'string'
          ? nested.message
          : typeof parsed.message === 'string'
            ? parsed.message
            : typeof parsed.detail === 'string'
              ? parsed.detail
              : null;
      const rawCode = nested?.code ?? parsed.code;
      let code: string | null = null;
      if (typeof rawCode === 'number') {
        code = String(rawCode);
      } else if (typeof rawCode === 'string' && rawCode.trim()) {
        code = rawCode.trim();
      }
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
    return new LlmProviderError(message, {
      kind: 'rate_limited',
      retryable: true,
      status,
      ...detail,
    });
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

/** 去掉 Markdown 代码围栏：模型即便被要求「只输出 JSON」也常包一层 ```json。 */
function stripFence(text: string): string | null {
  const fenced = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?\s*```$/u.exec(text);
  const inner = fenced?.[1];
  return inner ? inner.trim() : null;
}

/**
 * 截取最外层对象或数组：容忍「好的，以下是 JSON：{...}」这类前后自带说明的回复。
 * 从第一个 `{` / `[` 起按括号配对找结束位置，跳过字符串内部的括号与转义。
 */
function sliceBalancedJson(text: string): string | null {
  const start = text.search(/[{[]/u);
  if (start < 0) {
    return null;
  }
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index] ?? '';
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      stack.push(char === '{' ? '}' : ']');
    } else if (char === '}' || char === ']') {
      if (stack.pop() !== char) {
        return null;
      }
      if (stack.length === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return null;
}

/**
 * 把模型回复归一成可 `JSON.parse` 的文本。
 *
 * 不强求模型「只吐 JSON」：模型常附说明或代码围栏，而抽取链路真正需要的是那段 JSON。
 * 依次尝试 原文 → 去围栏 → 截取最外层 JSON；全部失败才交回原文，由调用方决定怎么兜底。
 */
export function extractJsonText(content: string): string {
  const trimmed = content.trim().replace(/^\uFEFF/, '');
  const candidates = [trimmed, stripFence(trimmed), sliceBalancedJson(trimmed)];
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // 不是合法 JSON，继续尝试下一种归一方式。
    }
  }
  return trimmed;
}

/**
 * 从 OpenAI 兼容响应中取出 `choices[0].message.content` 并解析 JSON。
 *
 * 包一层代码围栏或前后带说明时先归一再解析。仍解析不出来时按**纯文本**返回字符串，
 * 而不是抛 `invalid_response`：模型被直接对话时返回的是可读文字，
 * 「服务不通」与「模型没按要求回 JSON」是两件事，后者由调用方决定是否降级处理。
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
  } catch {
    // 落到归一逻辑。
  }

  const normalized = extractJsonText(content);
  if (normalized !== content) {
    try {
      return JSON.parse(normalized) as unknown;
    } catch {
      // 截出来的片段仍不是合法 JSON，按纯文本处理。
    }
  }
  return content;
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
