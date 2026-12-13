import { env } from '../config/env.js';

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
} as const;

export type LogLevel = keyof typeof LEVELS;

type LogContext = Record<string, unknown>;

function resolveLevel(value: string): LogLevel {
  return value in LEVELS ? (value as LogLevel) : 'info';
}

const threshold = LEVELS[resolveLevel(env.logLevel)];

/**
 * 允许写进日志的上下文白名单。
 *
 * 计划书要求日志只记录 requestId / recordingId / stage / durationMs / errorCode 等元数据，
 * 不记录音频、转写全文或卡片内容。白名单在写入前过滤，调用方误传正文也落不到日志里。
 */
const ALLOWED_FIELDS = new Set([
  'requestId',
  'recordingId',
  'knowledgePointId',
  'todoId',
  'flashcardId',
  'stage',
  'failedStage',
  'status',
  'method',
  'path',
  'durationMs',
  'startedAt',
  'errorCode',
  'marked',
  'reason',
  'provider',
  'asrProvider',
  'audioProcessor',
  'nodeEnv',
  'host',
  'port',
  'signal',
  'retryCount',
  'delayMs',
  'segmentCount',
  'chunkCount',
  'sourceDurationMs',
  'processedBytes',
  'windowCount',
  'knowledgePoints',
  'todos',
  'flashcards',
  'transcribing',
  'structuring',
  'total',
  'count',
  'cleared',
  'paused',
  'queued',
  'pending',
  'running',
  'uptimeSeconds',
  'db',
  'error',
  'fileSizeBytes',
  'mimeType',
  'invalidSegmentCount',
  'clearedKnowledgePointCount',
]);

/**
 * 按白名单裁剪上下文；导出供测试直接校验，不依赖当前日志级别是否放行。
 */
export function sanitizeLogContext(context: LogContext): LogContext {
  return sanitize(context);
}

function sanitize(context: LogContext): LogContext {
  const safe: LogContext = {};
  for (const [key, value] of Object.entries(context)) {
    if (ALLOWED_FIELDS.has(key)) {
      safe[key] = value;
    }
  }
  return safe;
}

function write(level: LogLevel, message: string, context: LogContext): void {
  if (LEVELS[level] < threshold) {
    return;
  }

  const record = {
    time: new Date().toISOString(),
    level,
    message,
    ...sanitize(context),
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

/** 结构化日志；只输出白名单上下文字段，调用方不得传入音频、转写全文或卡片内容。 */
export const logger = {
  debug(message: string, context: LogContext = {}): void {
    write('debug', message, context);
  },
  info(message: string, context: LogContext = {}): void {
    write('info', message, context);
  },
  warn(message: string, context: LogContext = {}): void {
    write('warn', message, context);
  },
  error(message: string, context: LogContext = {}): void {
    write('error', message, context);
  },
};

/**
 * 错误只保留名称与消息；外部错误消息里可能夹带 URL、路径或请求头，写入前抹掉
 * 密钥、Bearer 串、URL 查询参数与 Windows 绝对路径，避免日志泄漏敏感信息。
 */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***'],
  [/[A-Za-z0-9_-]*(?:api[_-]?key|token|secret|password)[A-Za-z0-9_-]*\s*[=:]\s*[^\s,;]+/gi, '***'],
  [/\bsk-[A-Za-z0-9]{8,}/g, 'sk-***'],
  [/([?&](?:key|api_key|token|access_token|signature)=)[^&\s]+/gi, '$1***'],
  [/[A-Za-z]:\\[^\s"']+/g, '<local-path>'],
];

export function redactText(value: string, maxLength = 300): string {
  let result = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result.length > maxLength ? `${result.slice(0, maxLength)}…` : result;
}

/** 统一转换异常为可安全写日志的字段，不把原始异常对象直接序列化。 */
export function toLogError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) {
    return { name: error.name, message: redactText(error.message) };
  }
  return { name: 'UnknownError', message: redactText(String(error)) };
}