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

function write(level: LogLevel, message: string, context: LogContext): void {
  if (LEVELS[level] < threshold) {
    return;
  }

  const record = {
    time: new Date().toISOString(),
    level,
    message,
    ...context,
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

/** 统一转换异常为可安全写日志的字段，不把原始异常对象直接序列化。 */
export function toLogError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { name: 'UnknownError', message: String(error) };
}
