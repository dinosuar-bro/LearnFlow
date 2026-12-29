/**
 * LLM 提供方契约。
 *
 * provider 只负责「系统提示 + 用户数据 → 解析后的 JSON」：不校验业务 Schema、
 * 不写数据库、不推进录音状态；超时/限流/网络错误通过 `retryable` 交给 service 层。
 */

/** 与 ADR Q3 一致：结构化抽取默认 temperature 0.2。 */
export const DEFAULT_LLM_TEMPERATURE = 0.2;

export interface LlmCompletionRequest {
  systemPrompt: string;
  /** 转写内容等不可信数据只放在用户消息里，不得拼进系统提示。 */
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string | null;
  /**
   * 请求结构化结果；优先返回 `JSON.parse` 后的未知值，业务校验由调用方负责。
   * 模型只回了可读文字时返回该字符串：调用方需要自己决定降级还是报错，不能当成「服务不通」。
   */
  completeJson(request: LlmCompletionRequest): Promise<unknown>;
}

export type LlmFailureKind =
  'timeout' | 'rate_limited' | 'network' | 'server' | 'client' | 'invalid_response';

export interface LlmProviderErrorOptions {
  kind: LlmFailureKind;
  /** true 表示 service 层可以按退避策略自动重试。 */
  retryable: boolean;
  status?: number;
  /** 供应商返回的短原因（已截断、已脱敏），用于区分 401 与「模型名不存在」。 */
  reason?: string | null;
  cause?: unknown;
}

/** 适配器错误；消息面向日志与内部诊断，不直接返回给客户端。 */
export class LlmProviderError extends Error {
  readonly kind: LlmFailureKind;
  readonly retryable: boolean;
  readonly status: number | null;
  /** 供应商错误体里的短说明；可能为 null。 */
  readonly reason: string | null;

  constructor(message: string, options: LlmProviderErrorOptions) {
    super(message, { cause: options.cause });
    this.name = 'LlmProviderError';
    this.kind = options.kind;
    this.retryable = options.retryable;
    this.status = options.status ?? null;
    this.reason = options.reason ?? null;
  }
}

/** 便于测试注入 fetch；生产默认使用全局 fetch。 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** SiliconFlow 独有的结构化输出开关；不是 OpenAI 标准字段。 */
export interface SiliconFlowExtraBody {
  /** false 时走非推理模式，省掉思维链的延迟与 token。 */
  enable_thinking: boolean;
  reasoning_effort?: 'high' | 'max';
}

export interface OpenAiCompatibleLlmOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** 请求未显式指定时的默认温度。 */
  temperature?: number;
  /** 非空时并入请求体；只在 SiliconFlow 这类支持扩展字段的供应商配置。 */
  extraBody?: SiliconFlowExtraBody;
  fetchImpl?: FetchLike;
}
