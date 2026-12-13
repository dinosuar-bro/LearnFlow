/**
 * 前后端共享的枚举、上限与默认值。
 *
 * 数据库用字符串保存枚举，接口层使用这里的联合类型，避免前后端各写一套。
 */

export const RECORDING_STATUSES = [
  'uploaded',
  'transcribing',
  'transcribed',
  'structuring',
  'ready',
  'failed',
] as const;

export type RecordingStatus = (typeof RECORDING_STATUSES)[number];

/** 失败阶段与状态机中的处理状态同名，用于按阶段重试。 */
export const FAILED_STAGES = ['transcribing', 'structuring'] as const;

export type FailedStage = (typeof FAILED_STAGES)[number];

export const TODO_STATUSES = ['pending', 'completed'] as const;

export type TodoStatus = (typeof TODO_STATUSES)[number];

export const REVIEW_STATES = ['new', 'known', 'fuzzy', 'unknown'] as const;

export type ReviewState = (typeof REVIEW_STATES)[number];

/** 自评只允许三档，`new` 由系统初始化，不能由用户提交。 */
export const REVIEW_RATINGS = ['known', 'fuzzy', 'unknown'] as const;

export type ReviewRating = (typeof REVIEW_RATINGS)[number];

export const DEFAULT_LANGUAGE = 'zh-CN';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** 单文件上限 200 MB，与 ADR Q7 一致。 */
export const MAX_AUDIO_BYTES = 200 * 1024 * 1024;

export const ALLOWED_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'webm'] as const;

export type AllowedAudioExtension = (typeof ALLOWED_AUDIO_EXTENSIONS)[number];

export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
] as const;

/** 自动重试上限；超过后只允许用户手动重试。 */
export const MAX_AUTO_RETRY_COUNT = 3;

/**
 * LLM 抽取的切窗参数与单窗口输出上限。
 * 提示词与 Schema 校验共用同一组常量，避免「提示词允许、校验拒绝」的漂移。
 */
export const EXTRACTION_LIMITS = {
  windowMaxCharacters: 6_000,
  windowMaxSegments: 60,
  windowOverlapSegments: 2,
  knowledgePointsPerWindow: 8,
  todosPerWindow: 6,
  flashcardsPerWindow: 8,
  sourceIdLength: 64,
} as const;

/** 数据库字段长度在 SQLite 中不生效，服务端按同一组上限校验。 */
export const TEXT_LIMITS = {
  recordingTitle: 200,
  recordingOriginalFilename: 255,
  recordingErrorMessage: 500,
  recordingFilePath: 500,
  segmentText: 5000,
  knowledgePointTitle: 200,
  knowledgePointContent: 5000,
  todoTitle: 300,
  todoDetail: 2000,
  flashcardFront: 1000,
  flashcardBack: 3000,
} as const;
