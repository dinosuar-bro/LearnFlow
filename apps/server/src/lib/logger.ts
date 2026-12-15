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
 * 日志上下文过滤：优先「精确匹配敏感字段」，其次按正文类关键词 + 长度兜底。
 *
 * 早期实现是纯白名单，新增日志字段若忘记登记会被静默丢弃，排查时看不到关键上下文。
 * 现在改为黑名单：新增元数据（数字、布尔、ID、枚举）默认放行，正文类字段仍写不进日志。
 * 关键词只用整词/后缀匹配，避免误伤 `path`（请求路径）、`fileSizeBytes`（大小）这类元数据。
 */
const DENIED_FIELD_PATTERN =
  /(?:^|_)(?:content|text|title|front|back|body|prompt|stderr|stdout|origin|authorization|cookie|secret|token|password|apikey|api_key|transcript)(?:$|_)|(?:content|text|title|front|back|body|prompt|stderr|stdout|filepath|filename|originalpath|transcripttext)$/i;

/**
 * 精确匹配的敏感字段名。
 * 注意 `path` 不在其中：它记录的是请求路径（已去掉 query，不含文件系统信息），
 * 文件路径一律以 `filePath` / `originalPath` 命名，由上面的模式拦截。
 */
const DENIED_EXACT_FIELDS = new Set(['card', 'segment', 'audio', 'file']);

function isDeniedField(key: string, depth: number): boolean {
  if (DENIED_FIELD_PATTERN.test(key) || DENIED_EXACT_FIELDS.has(key)) {
    return true;
  }
  // 顶层 message 是自由文本（多为请求体或业务正文），不写日志；嵌套 error 下的消息已脱敏。
  return depth === 0 && key === 'message';
}

/** 允许递归的结构化嵌套键：toLogError 的结果与数据库探测状态。 */
const NESTED_ALLOWED_KEYS = new Set(['error', 'db']);

/** 名字安全但仍可能是长文本的字段（如 reason 之外的字符串），超过该长度按正文处理。 */
const MAX_SAFE_STRING_LENGTH = 200;

/** 递归深度上限，避免异常对象里的循环引用或超深结构拖垮日志。 */
const MAX_DEPTH = 3;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeValue(key: string, value: unknown, depth: number): unknown {
  if (isDeniedField(key, depth)) {
    return undefined;
  }
  if (typeof value === 'string') {
    return value.length > MAX_SAFE_STRING_LENGTH ? redactText(value, MAX_SAFE_STRING_LENGTH) : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return undefined;
  }
  // 嵌套对象只在白名单键上递归，其余结构（请求体、音频 Buffer 等）直接丢弃。
  if (isPlainObject(value) && NESTED_ALLOWED_KEYS.has(key)) {
    return sanitize(value, depth + 1);
  }
  return undefined;
}

/**
 * 按上述规则裁剪上下文；导出供测试直接校验，不依赖当前日志级别是否放行。
 */
export function sanitizeLogContext(context: LogContext): LogContext {
  return sanitize(context);
}

function sanitize(context: LogContext, depth = 0): LogContext {
  const safe: LogContext = {};
  for (const [key, value] of Object.entries(context)) {
    const cleaned = sanitizeValue(key, value, depth);
    if (cleaned !== undefined) {
      safe[key] = cleaned;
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

/** 结构化日志；上下文按敏感字段黑名单过滤，绝不写入音频、转写全文或卡片内容。 */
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

/**
 * 统一转换异常为可安全写日志的字段，不把原始异常对象直接序列化。
 * `message` 字段名本身会被敏感字段规则拦截，因此这里换成 `detail` 并已脱敏。
 */
export function toLogError(error: unknown): { name: string; detail: string } {
  if (error instanceof Error) {
    return { name: error.name, detail: redactText(error.message) };
  }
  return { name: 'UnknownError', detail: redactText(String(error)) };
}