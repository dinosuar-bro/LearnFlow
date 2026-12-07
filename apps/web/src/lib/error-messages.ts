import type { ErrorCode } from '@learnflow/shared';
import { ApiError } from './http';

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: '提交的内容不合法，请检查后重试',
  PAYLOAD_TOO_LARGE: '文件超过 200 MB 上限',
  UNSUPPORTED_MEDIA_TYPE: '不支持的音频格式，仅支持 mp3、m4a、wav、webm',
  NOT_FOUND: '资源不存在或已被删除',
  CONFLICT: '当前状态不允许该操作，请刷新后重试',
  RANGE_NOT_SATISFIABLE: '音频定位超出可播放范围',
  ASR_FAILED: '语音转写失败，请稍后重试',
  LLM_FAILED: '内容整理失败，请稍后重试',
  PROCESSING_FAILED: '处理失败，请稍后重试',
  INTERRUPTED: '任务因服务重启中断，请重试',
  INTERNAL_ERROR: '服务器内部错误，请稍后重试',
};

/** 优先使用服务端中文提示，缺少时按错误码兜底。 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message.trim() || ERROR_MESSAGES[error.code];
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return '发生未知错误，请稍后重试';
}
