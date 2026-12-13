import { spawn } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  AudioProcessorError,
  type AudioChunk,
  type AudioOutputFormat,
  type AudioProcessInput,
  type AudioProcessOptions,
  type AudioProcessResult,
  type AudioProcessor,
  type FfmpegAudioProcessorOptions,
  type SpawnLike,
} from './types.js';

/** ffmpeg 的 stderr 可能很长（含编码器横幅），只保留尾部用于诊断。 */
const STDERR_TAIL_BYTES = 2_000;

const OUTPUT_EXTENSION: Record<AudioOutputFormat, string> = {
  wav: 'wav',
  mp3: 'mp3',
  webm: 'webm',
};

const OUTPUT_MIME: Record<AudioOutputFormat, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  webm: 'audio/webm',
};

const OUTPUT_CODEC: Record<AudioOutputFormat, string[]> = {
  // 16 kHz PCM 单声道，ASR 直接可用，且不引入有损编码误差。
  wav: ['-c:a', 'pcm_s16le'],
  // 32 kbps 单声道对课堂人声足够，体积约为 wav 的 1/25。
  mp3: ['-c:a', 'libmp3lame', '-b:a', '32k'],
  // 32 kbps opus 在同码率下优于 mp3，但需要 libopus。
  webm: ['-c:a', 'libopus', '-b:a', '32k'],
};

interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > STDERR_TAIL_BYTES ? trimmed.slice(-STDERR_TAIL_BYTES) : trimmed;
}

/** ffmpeg 的失败文案按关键词归类；分类结果决定是否自动重试。 */
function classifyFailure(stderr: string): { kind: AudioProcessorError['kind']; retryable: boolean } {
  const lower = stderr.toLowerCase();
  if (lower.includes('no such file or directory') || lower.includes('permission denied')) {
    return { kind: 'unreadable', retryable: false };
  }
  if (
    lower.includes('invalid data found when processing input') ||
    lower.includes('could not find codec parameters') ||
    lower.includes('unknown encoder') ||
    lower.includes('no such filter')
  ) {
    return { kind: 'unsupported', retryable: false };
  }
  // 其余失败多为资源竞争（磁盘、临时文件句柄）或 ffmpeg 内部错误，重试通常有效。
  return { kind: 'process_failed', retryable: true };
}

function runFfmpeg(
  spawnImpl: SpawnLike,
  executablePath: string,
  args: string[],
  timeoutMs: number,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(executablePath, args, { windowsHide: true });
    } catch (error) {
      reject(
        new AudioProcessorError('无法启动 ffmpeg 进程', {
          kind: 'missing_binary',
          retryable: false,
          cause: error,
        }),
      );
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
      // 只在尾部保留，避免长音频的进度输出撑爆内存。
      if (stderr.length > STDERR_TAIL_BYTES * 4) {
        stderr = stderr.slice(-STDERR_TAIL_BYTES * 2);
      }
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish();
      const kind = error.code === 'ENOENT' ? 'missing_binary' : 'process_failed';
      reject(
        new AudioProcessorError(`ffmpeg 进程启动失败：${error.message}`, {
          kind,
          retryable: false,
          cause: error,
        }),
      );
    });

    child.on('close', (code) => {
      finish();
      if (timedOut) {
        reject(
          new AudioProcessorError(`ffmpeg 执行超时（${timeoutMs} ms）`, {
            kind: 'timeout',
            retryable: true,
            exitCode: code,
            stderr: tail(stderr),
          }),
        );
        return;
      }
      resolve({ stdout, stderr, exitCode: code });
    });
  });
}

/** 解析 `silencedetect` 输出的 `silence_start: 1.5` 与 `silence_end: 2.0`，按出现顺序配对成区间。 */
export function parseSilenceBounds(stderr: string): {
  starts: number[];
  ends: number[];
  intervals: { start: number; end: number }[];
} {
  const starts: number[] = [];
  const ends: number[] = [];
  const intervals: { start: number; end: number }[] = [];
  let pendingStart: number | null = null;

  const pattern = /silence_(start|end):\s*(-?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(stderr)) !== null) {
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value < 0) {
      continue;
    }
    if (match[1] === 'start') {
      starts.push(value);
      pendingStart = value;
    } else {
      ends.push(value);
      // 只有先出现 start 才有可配对区间；没有 start 的 end 视为残片。
      if (pendingStart !== null && value > pendingStart) {
        intervals.push({ start: pendingStart, end: value });
      }
      pendingStart = null;
    }
  }
  return { starts, ends, intervals };
}

/**
 * 在 `[minEnd, maxEnd]` 内挑选最靠近 `target` 的切点。
 *
 * 静音可能整个跨越目标窗口（例如长停顿横跨 3s 目标点），
 * 因此把「静音在窗口内的部分」裁到窗口里再取中点：既不越界，也不会截断词。
 * 两段静音之间有声音时不会误选。
 */
export function pickCutPoint(
  silence: { intervals: { start: number; end: number }[] },
  target: number,
  minEnd: number,
  maxEnd: number,
): number | null {
  let best: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const interval of silence.intervals) {
    const windowStart = Math.max(interval.start, minEnd);
    const windowEnd = Math.min(interval.end, maxEnd);
    if (windowEnd <= windowStart) {
      continue;
    }
    const candidate = (windowStart + windowEnd) / 2;
    const distance = Math.abs(candidate - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

function buildFilter(options: AudioProcessOptions): string {
  const filters: string[] = [];
  if (options.denoise) {
    // 80 Hz 高通去掉空调/桌面震动低频；afftdn 抑制稳态底噪，对课堂麦克风常见。
    filters.push('highpass=f=80');
    filters.push('afftdn=nf=-25');
  }
  filters.push(`aresample=${options.sampleRate}`);
  return filters.join(',');
}

function encodeArgs(options: AudioProcessOptions, outputPath: string): string[] {
  return [
    '-vn',
    '-sn',
    '-dn',
    '-af',
    buildFilter(options),
    '-ac',
    String(options.channels),
    ...OUTPUT_CODEC[options.format],
    outputPath,
  ];
}

async function probeDurationMs(
  spawnImpl: SpawnLike,
  executablePath: string,
  sourcePath: string,
  timeoutMs: number,
): Promise<number | null> {
  // 不依赖 ffprobe：ffmpeg -i 无输出参数会以退出码 1 结束，但 stderr 里带 Duration。
  let result: RunResult;
  try {
    result = await runFfmpeg(spawnImpl, executablePath, ['-hide_banner', '-i', sourcePath], timeoutMs);
  } catch {
    return null;
  }
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d{2})/.exec(result.stderr);
  if (!match) {
    return null;
  }
  const [, hours, minutes, seconds, centis] = match;
  return (
    Number(hours) * 3_600_000 +
    Number(minutes) * 60_000 +
    Number(seconds) * 1_000 +
    Number(centis) * 10
  );
}

async function detectSilence(
  spawnImpl: SpawnLike,
  executablePath: string,
  sourcePath: string,
  timeoutMs: number,
): Promise<{ intervals: { start: number; end: number }[] }> {
  try {
    const result = await runFfmpeg(
      spawnImpl,
      executablePath,
      [
        '-hide_banner',
        '-nostats',
        '-i',
        sourcePath,
        '-af',
        'silencedetect=noise=-35dB:d=0.6',
        '-f',
        'null',
        '-',
      ],
      timeoutMs,
    );
    return parseSilenceBounds(result.stderr);
  } catch {
    // 静音检测只是优化项：失败时退化成按时长硬切，不影响主链路。
    return { intervals: [] };
  }
}

export interface CutPlan {
  startMs: number;
  durationMs: number;
}

/**
 * 计算切分方案（单位毫秒）。
 * 先按 `segmentSeconds` 划出目标窗口，再在每个窗口尾部三分之一的静音里找切点；
 * 找不到静音就硬切，保证每段不超过上限。
 */
export function planCuts(
  totalDurationMs: number,
  segmentMs: number,
  silence: { intervals: { start: number; end: number }[] },
): CutPlan[] {
  if (segmentMs <= 0 || totalDurationMs <= 0) {
    return [{ startMs: 0, durationMs: Math.max(totalDurationMs, 0) }];
  }

  const cuts = [0];
  let cursorMs = 0;
  while (totalDurationMs - cursorMs > segmentMs) {
    const targetSeconds = (cursorMs + segmentMs) / 1_000;
    const minEndSeconds = (cursorMs + segmentMs * 0.6) / 1_000;
    const maxEndSeconds = (cursorMs + segmentMs) / 1_000;
    const picked = pickCutPoint(silence, targetSeconds, minEndSeconds, maxEndSeconds);
    const cutMs = picked === null ? cursorMs + segmentMs : Math.round(picked * 1_000);
    // 防止静音切点贴太近导致碎段。
    if (cutMs - cursorMs < segmentMs * 0.3) {
      cursorMs = Math.min(cursorMs + segmentMs, totalDurationMs);
    } else {
      cursorMs = cutMs;
    }
    cuts.push(cursorMs);
  }
  cuts.push(totalDurationMs);

  const plans: CutPlan[] = [];
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const startMs = cuts[index]!;
    const endMs = cuts[index + 1]!;
    if (endMs > startMs) {
      plans.push({ startMs, durationMs: endMs - startMs });
    }
  }
  return plans;
}

async function ensureOutputDirectory(outputDir: string): Promise<void> {
  await mkdir(outputDir, { recursive: true });
}

function segmentFileName(index: number, total: number, format: AudioOutputFormat): string {
  // 单段保持可读的文件名；多段带序号，按字典序即播放顺序。
  const extension = OUTPUT_EXTENSION[format];
  return total === 1 ? `normalized.${extension}` : `segment-${String(index).padStart(3, '0')}.${extension}`;
}

/**
 * 本地 FFmpeg 实现。
 *
 * 流程：探测时长 → 静音检测 → 逐段转码（降噪 + 重采样 + 单声道）。
 * 每段独立调用 ffmpeg，避免长音频单进程输出巨大文件时无法回报进度。
 */
export function createFfmpegAudioProcessor(
  options: FfmpegAudioProcessorOptions,
  deps: { spawnImpl?: SpawnLike } = {},
): AudioProcessor {
  const spawnImpl = deps.spawnImpl ?? spawn;
  const { executablePath, timeoutMs, process: processOptions } = options;

  return {
    name: 'local-ffmpeg',
    options: processOptions,

    async process(input: AudioProcessInput): Promise<AudioProcessResult> {
      try {
        await stat(input.sourcePath);
      } catch (error) {
        throw new AudioProcessorError('源音频不存在或不可读', {
          kind: 'unreadable',
          retryable: false,
          cause: error,
        });
      }

      await ensureOutputDirectory(input.outputDir);

      const durationMs = await probeDurationMs(spawnImpl, executablePath, input.sourcePath, timeoutMs);
      const segmentMs = processOptions.segmentSeconds * 1_000;

      let plans: CutPlan[];
      if (segmentMs > 0 && durationMs !== null) {
        const silence = await detectSilence(spawnImpl, executablePath, input.sourcePath, timeoutMs);
        plans = planCuts(durationMs, segmentMs, silence);
      } else {
        plans = [{ startMs: 0, durationMs: durationMs ?? 0 }];
      }

      const chunks: AudioChunk[] = [];
      for (const [index, plan] of plans.entries()) {
        const outputPath = path.join(
          input.outputDir,
          segmentFileName(index, plans.length, processOptions.format),
        );

        const args = ['-hide_banner', '-nostdin', '-y', '-ss', (plan.startMs / 1_000).toFixed(3)];
        if (plan.durationMs > 0) {
          args.push('-t', (plan.durationMs / 1_000).toFixed(3));
        }
        args.push('-i', input.sourcePath, ...encodeArgs(processOptions, outputPath));

        const result = await runFfmpeg(spawnImpl, executablePath, args, timeoutMs);
        if (result.exitCode !== 0) {
          const failure = classifyFailure(result.stderr);
          throw new AudioProcessorError(
            `ffmpeg 转码失败（第 ${index + 1}/${plans.length} 段，退出码 ${String(result.exitCode)}）`,
            {
              kind: failure.kind,
              retryable: failure.retryable,
              exitCode: result.exitCode,
              stderr: tail(result.stderr),
            },
          );
        }

        const info = await stat(outputPath).catch(() => null);
        if (!info || !info.isFile() || info.size === 0) {
          throw new AudioProcessorError(`ffmpeg 未产出有效文件（第 ${index + 1} 段）`, {
            kind: 'invalid_output',
            retryable: true,
            exitCode: result.exitCode,
          });
        }

        chunks.push({
          startMs: plan.startMs,
          durationMs: plan.durationMs || (durationMs ?? 0),
          filePath: outputPath,
          mimeType: OUTPUT_MIME[processOptions.format],
          sizeBytes: info.size,
        });
      }

      return {
        chunks,
        sourceDurationMs: durationMs,
        totalBytes: chunks.reduce((sum, chunk) => sum + chunk.sizeBytes, 0),
      };
    },
  };
}