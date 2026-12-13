/**
 * 音频预处理契约。
 *
 * provider 只负责「原始音频文件 → 送给 ASR 的音频文件与切片信息」：
 * 不写数据库、不推进录音状态、不删除调用方传入的文件；
 * 超时/进程崩溃/输出不可用通过 `retryable` 交给 service 层统一重试。
 */

/** 预处理目标格式。ASR 普遍接受 wav 与 mp3，webm 用于上传体积敏感的场景。 */
export const AUDIO_OUTPUT_FORMATS = ['wav', 'mp3', 'webm'] as const;

export type AudioOutputFormat = (typeof AUDIO_OUTPUT_FORMATS)[number];

export interface AudioProcessOptions {
  /** 输出格式；默认 wav。 */
  format: AudioOutputFormat;
  /** 重采样目标，默认 16000；ASR 模型普遍按 16 kHz 训练。 */
  sampleRate: number;
  /** 声道数，默认 1；课堂录音不需要立体声。 */
  channels: number;
  /** 是否启用降噪，默认 true。 */
  denoise: boolean;
  /**
   * 单段最大时长；0 表示不切分。
   * 切分按静音处对齐，找不到静音时按硬边界切，保证每段不超过该时长。
   */
  segmentSeconds: number;
}

export interface AudioProcessInput {
  /** 上传落盘后的原始音频绝对路径。 */
  sourcePath: string;
  /** 输出目录；由调用方保证存在且可写，通常位于 UPLOAD_DIR/tmp。 */
  outputDir: string;
}

/** 切段结果；时间相对原始媒体，与 ASR 分段的时间基准一致。 */
export interface AudioChunk {
  /** 相对原点的偏移；ASR 返回的分段需要加上该值才能对齐播放器。 */
  startMs: number;
  durationMs: number;
  /** 解码后的绝对路径，可直接交给 ASR provider。 */
  filePath: string;
  /** 实际发给 ASR 的 MIME。 */
  mimeType: string;
  sizeBytes: number;
}

/**
 * 预处理结果。
 * `chunks` 长度为 1 时表示未切分；长度大于 1 时调用方需按顺序转写再合并。
 */
export interface AudioProcessResult {
  chunks: AudioChunk[];
  /** 原始音频时长；探测失败、或 provider 不需要探测时为 null。 */
  sourceDurationMs: number | null;
  /** 输出总字节数，用于日志与成本对照。 */
  totalBytes: number;
}

export interface AudioProcessor {
  readonly name: string;
  /** 构造时确定的预处理参数；调用方不必自行拼装，避免各处默认值漂移。 */
  readonly options: AudioProcessOptions;
  process(input: AudioProcessInput): Promise<AudioProcessResult>;
}

export type AudioFailureKind =
  | 'timeout'
  | 'missing_binary'
  | 'unreadable'
  | 'unsupported'
  | 'process_failed'
  | 'invalid_output';

export interface AudioProcessorErrorOptions {
  kind: AudioFailureKind;
  /** true 表示 service 层可以按退避策略自动重试。 */
  retryable: boolean;
  exitCode?: number | null;
  /** ffmpeg 的 stderr 摘要；面向日志，不含用户可见文案。 */
  stderr?: string;
  cause?: unknown;
}

/** 适配器错误；消息面向日志与内部诊断，不直接返回给客户端。 */
export class AudioProcessorError extends Error {
  readonly kind: AudioFailureKind;
  readonly retryable: boolean;
  readonly exitCode: number | null;
  readonly stderr: string | null;

  constructor(message: string, options: AudioProcessorErrorOptions) {
    super(message, { cause: options.cause });
    this.name = 'AudioProcessorError';
    this.kind = options.kind;
    this.retryable = options.retryable;
    this.exitCode = options.exitCode ?? null;
    this.stderr = options.stderr ?? null;
  }
}

export interface FfmpegAudioProcessorOptions {
  /** ffmpeg 可执行文件绝对路径。 */
  executablePath: string;
  /** 单次 ffmpeg 调用的超时；超时后杀掉进程并抛 `timeout`。 */
  timeoutMs: number;
  /** 转码与切分参数。 */
  process: AudioProcessOptions;
}

/** 便于单元测试注入；生产使用 node:child_process 的 spawn。 */
export type SpawnLike = typeof import('node:child_process').spawn;