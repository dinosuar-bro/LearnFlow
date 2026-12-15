import { FAILED_STAGES, type ErrorCode, type FailedStage } from '@learnflow/shared';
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

/**
 * 失败提示的补充建议：错误码决定「怎么处理」，失败阶段决定「点哪个按钮」。
 * 只在录音详情的失败横幅里使用，普通接口错误仍走 ERROR_MESSAGES。
 */
export const FAILURE_HINTS: Record<ErrorCode, string> = {
  VALIDATION_ERROR: '可以重新上传文件，或修正后再重试。',
  PAYLOAD_TOO_LARGE: '请压缩音频或裁剪后再上传。',
  UNSUPPORTED_MEDIA_TYPE: '请转换为 mp3 / m4a / wav / webm 后重新上传。',
  NOT_FOUND: '文件可能已被删除，请重新上传。',
  CONFLICT: '进度可能已被其他操作改变，刷新页面后再试。',
  RANGE_NOT_SATISFIABLE: '音频文件不完整，请重新上传。',
  ASR_FAILED: '语音服务暂时不可用，稍后点击重试即可，不会影响已上传的音频。',
  LLM_FAILED: '内容整理未通过校验，重试会重新调用整理服务；已生成的转写不受影响。',
  PROCESSING_FAILED: '请稍后重试；若持续失败，可检查后端日志中的错误码。',
  INTERRUPTED: '服务重启时任务尚未完成，点击重试会从头处理该阶段。',
  INTERNAL_ERROR: '服务内部出错，请稍后重试或联系管理员。',
};

const STAGE_LABELS: Record<FailedStage, string> = {
  transcribing: '转写',
  structuring: '内容整理',
};

const STAGE_ACTION_LABELS: Record<FailedStage, string> = {
  transcribing: '重试转写',
  structuring: '重试整理',
};

function isErrorCode(value: string | null | undefined): value is ErrorCode {
  return typeof value === 'string' && value in ERROR_MESSAGES;
}

/** 录音 DTO 上的 `errorCode` 是字符串，只映射已知枚举，未知值走兜底文案。 */
export function getRecordingErrorText(errorCode: string | null): string {
  return isErrorCode(errorCode) ? ERROR_MESSAGES[errorCode] : ERROR_MESSAGES.PROCESSING_FAILED;
}

export function getFailureHint(errorCode: string | null): string {
  return isErrorCode(errorCode) ? FAILURE_HINTS[errorCode] : FAILURE_HINTS.PROCESSING_FAILED;
}

export function getStageLabel(stage: FailedStage | null): string {
  return stage ? STAGE_LABELS[stage] : '处理';
}

export function getStageActionLabel(stage: FailedStage | null): string {
  return stage ? STAGE_ACTION_LABELS[stage] : '重试';
}

/** 服务端返回的失败阶段不一定是合法枚举，这里收敛成 FailedStage | null。 */
export function normalizeFailedStage(value: string | null): FailedStage | null {
  return value && (FAILED_STAGES as readonly string[]).includes(value)
    ? (value as FailedStage)
    : null;
}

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