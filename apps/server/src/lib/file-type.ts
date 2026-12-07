import path from 'node:path';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_AUDIO_MIME_TYPES,
  type AllowedAudioExtension,
} from '@learnflow/shared';

/** 内部按容器族比较扩展名、MIME 与 magic bytes，避免三者各说各话。 */
export type AudioFamily = 'mp3' | 'mp4' | 'wav' | 'webm';

const EXTENSION_FAMILY: Record<AllowedAudioExtension, AudioFamily> = {
  mp3: 'mp3',
  m4a: 'mp4',
  wav: 'wav',
  webm: 'webm',
};

const MIME_FAMILY: Record<string, AudioFamily> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'mp4',
  'audio/x-m4a': 'mp4',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
};

/** 至少需要 12 字节才能识别 ftyp/RIFF；多读几字节便于后续扩展。 */
export const AUDIO_HEADER_BYTES = 16;

export function getAudioExtension(filename: string): AllowedAudioExtension | null {
  const extension = path.extname(filename).slice(1).toLowerCase();
  return (ALLOWED_AUDIO_EXTENSIONS as readonly string[]).includes(extension)
    ? (extension as AllowedAudioExtension)
    : null;
}

export function familyForExtension(extension: AllowedAudioExtension): AudioFamily {
  return EXTENSION_FAMILY[extension];
}

export function familyForMimeType(mimeType: string): AudioFamily | null {
  return MIME_FAMILY[mimeType.toLowerCase()] ?? null;
}

export function isAllowedAudioMimeType(mimeType: string): boolean {
  return (ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(mimeType.toLowerCase());
}

/**
 * 依据文件头识别真实音频容器。
 * 只做 MVP 需要的四种格式；返回 null 表示不是受支持的音频。
 */
export function detectAudioFamily(header: Buffer): AudioFamily | null {
  if (header.length >= 3 && header.subarray(0, 3).toString('latin1') === 'ID3') {
    return 'mp3';
  }

  // MPEG 音频帧同步：11 位全 1，且 layer 位不能为 00。
  if (header.length >= 2 && header[0] === 0xff && (header[1]! & 0xe0) === 0xe0) {
    if ((header[1]! & 0x06) !== 0) {
      return 'mp3';
    }
  }

  // MP4/M4A：第 4～8 字节为 ftyp box。
  if (header.length >= 12 && header.subarray(4, 8).toString('latin1') === 'ftyp') {
    return 'mp4';
  }

  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString('latin1') === 'RIFF' &&
    header.subarray(8, 12).toString('latin1') === 'WAVE'
  ) {
    return 'wav';
  }

  // WebM/Matroska EBML 头。
  if (
    header.length >= 4 &&
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3
  ) {
    return 'webm';
  }

  return null;
}

/** Windows 下用户可能把完整路径塞进 filename，统一只保留最后一段。 */
export function sanitizeOriginalFilename(filename: string): string {
  const base = path.win32.basename(filename.replaceAll('/', '\\')).trim();
  // 去掉控制字符，避免日志与响应头注入；其余字符交给长度校验。
  return base.replace(/\p{Cc}/gu, '');
}