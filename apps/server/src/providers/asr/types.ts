/**
 * ASR 提供方契约。
 *
 * provider 只负责“音频文件 → 转写结果”，不写数据库、不推进录音状态；
 * 超时/限流/网络错误通过 `retryable` 标记交给 service 层统一重试。
 */

export interface AsrTranscribeInput {
  /** 服务端落盘后的音频绝对路径。 */
  filePath: string;
  /** BCP 47 语言标签，例如 zh-CN。 */
  language: string;
  /** 落盘时记录的 MIME，用于 multipart 的 Content-Type。 */
  mimeType?: string;
  /** 传给供应商的原始文件名；缺省使用 filePath 的 basename。 */
  filename?: string;
}

export interface AsrSegmentResult {
  startMs: number;
  endMs: number;
  text: string;
  confidence: number | null;
}

export interface AsrTranscription {
  text: string;
  language: string;
  segments: AsrSegmentResult[];
}

export interface AsrProvider {
  readonly name: string;
  readonly model: string | null;
  transcribe(input: AsrTranscribeInput): Promise<AsrTranscription>;
}

export type AsrFailureKind =
  | 'timeout'
  | 'rate_limited'
  | 'network'
  | 'server'
  | 'client'
  | 'invalid_response'
  | 'file_unreadable';

export interface AsrProviderErrorOptions {
  kind: AsrFailureKind;
  /** true 表示 service 层可以按 2s/8s/20s 退避自动重试。 */
  retryable: boolean;
  status?: number;
  /** 供应商返回的短原因（已截断），用于区分 401 与「模型名不存在」。 */
  reason?: string | null;
  cause?: unknown;
}

/** 适配器错误；消息面向日志与内部诊断，不直接返回给客户端。 */
export class AsrProviderError extends Error {
  readonly kind: AsrFailureKind;
  readonly retryable: boolean;
  readonly status: number | null;
  readonly reason: string | null;

  constructor(message: string, options: AsrProviderErrorOptions) {
    super(message, { cause: options.cause });
    this.name = 'AsrProviderError';
    this.kind = options.kind;
    this.retryable = options.retryable;
    this.status = options.status ?? null;
    this.reason = options.reason ?? null;
  }
}

/** 便于测试注入 fetch；生产默认使用全局 fetch。 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OpenAiCompatibleAsrOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}
