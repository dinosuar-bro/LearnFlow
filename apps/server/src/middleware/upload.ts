import path from 'node:path';
import type { Request } from 'express';
import { AppError } from '../lib/app-error.js';
import {
  detectAudioFamily,
  familyForExtension,
  familyForMimeType,
  getAudioExtension,
  isAllowedAudioMimeType,
  sanitizeOriginalFilename,
} from '../lib/file-type.js';
import type { MultipartFile, MultipartFileMeta } from '../lib/multipart.js';
import { parseMultipartUpload } from '../lib/multipart.js';

export interface ReceivedUpload {
  fields: Record<string, string>;
  file: MultipartFile;
}

export interface ReceiveUploadOptions {
  uploadDir: string;
  maxFileBytes: number;
}

/**
 * 接收 multipart 上传：文件先写入 storage/tmp，业务层确认后再原子移动到正式目录。
 * 扩展名、MIME、magic bytes 三者在流式写入过程中尽早校验，失败时解析器负责清理临时文件。
 */
export async function receiveAudioUpload(
  req: Request,
  options: ReceiveUploadOptions,
): Promise<ReceivedUpload> {
  return parseMultipartUpload(req, req.headers['content-type'], {
    tempDir: path.join(options.uploadDir, 'tmp'),
    maxFileBytes: options.maxFileBytes,
    fileFieldName: 'audio',
    validateFilePart,
    validateFileContent,
  });
}

function validateFilePart(meta: MultipartFileMeta): void {
  const filename = sanitizeOriginalFilename(meta.filename);
  if (!filename) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '文件名不能为空');
  }

  if (filename.length > 255) {
    throw new AppError('VALIDATION_ERROR', '文件名长度不能超过 255 个字符');
  }

  const extension = getAudioExtension(filename);
  if (!extension) {
    throw new AppError(
      'UNSUPPORTED_MEDIA_TYPE',
      '不支持的音频格式，仅支持 mp3、m4a、wav、webm',
    );
  }

  if (!isAllowedAudioMimeType(meta.mimeType)) {
    throw new AppError(
      'UNSUPPORTED_MEDIA_TYPE',
      '文件 MIME 类型不受支持，仅支持 mp3、m4a、wav、webm',
    );
  }

  const mimeFamily = familyForMimeType(meta.mimeType);
  if (!mimeFamily || mimeFamily !== familyForExtension(extension)) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '文件 MIME 类型与扩展名不一致');
  }
}

function validateFileContent(header: Buffer, meta: MultipartFileMeta): void {
  const extension = getAudioExtension(sanitizeOriginalFilename(meta.filename));
  if (!extension) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '不支持的音频格式');
  }

  const detected = detectAudioFamily(header);
  if (!detected || detected !== familyForExtension(extension)) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '文件内容与扩展名不一致，可能不是有效的音频文件');
  }
}