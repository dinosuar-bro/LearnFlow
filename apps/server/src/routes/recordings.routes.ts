import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { AppError } from '../lib/app-error.js';
import { logger, toLogError } from '../lib/logger.js';
import { parseRecordingListQuery } from '../lib/pagination.js';
import { parseRangeHeader } from '../lib/range.js';
import { receiveAudioUpload } from '../middleware/upload.js';
import {
  createRecordingFromUpload,
  deleteRecording,
  getRecording,
  getRecordingModel,
  listRecordings,
  parseRetryStageRequest,
  parseForceOverwrite,
  retryRecording,
} from '../services/recording.service.js';
import {
  cleanupTempFile,
  statAudioFile,
} from '../services/storage.service.js';
import {
  listFlashcards,
  listKnowledgePoints,
  listTodos,
  parseReviewStateQuery,
  parseTodoStatusQuery,
} from '../services/learning-content.service.js';
import { getTranscript } from '../services/transcript.service.js';

export interface RecordingsRouterOptions {
  getDb: () => Promise<DbClient>;
  uploadDir: string;
  maxUploadBytes: number;
  /** 建档成功后异步投递转写任务；HTTP 响应不等待转写完成。 */
  enqueueTranscription: (recordingId: string) => void;
  /** 按失败阶段重试时投递结构化任务。 */
  enqueueExtraction: (recordingId: string) => void;
}

/** 录音生命周期路由：只做参数解析与响应，业务逻辑在 recording.service。 */
export function createRecordingsRouter(options: RecordingsRouterOptions): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const upload = await receiveAudioUpload(req, {
      uploadDir: options.uploadDir,
      maxFileBytes: options.maxUploadBytes,
    });

    let committed = false;
    try {
      const db = await options.getDb();
      const recording = await createRecordingFromUpload(db, options.uploadDir, upload);
      committed = true;
      options.enqueueTranscription(recording.id);
      res.status(201).json({ data: recording });
    } finally {
      if (!committed) {
        await cleanupTempFile(upload.file.tempPath);
      }
    }
  });

  router.get('/', async (req, res) => {
    const query = parseRecordingListQuery(req.query as Record<string, unknown>);
    const db = await options.getDb();
    const page = await listRecordings(db, query);
    res.status(200).json({ data: page.items, meta: page.meta });
  });

  router.get('/:id/audio', async (req, res) => {
    const db = await options.getDb();
    const recording = await getRecordingModel(db, req.params.id);
    const file = await statAudioFile(options.uploadDir, recording.filePath);
    const range = parseRangeHeader(req.headers.range, file.sizeBytes);

    if (range.kind === 'invalid') {
      throw new AppError('RANGE_NOT_SATISFIABLE', '音频范围不可满足', {
        headers: { 'Content-Range': `bytes */${file.sizeBytes}` },
      });
    }

    const stream =
      range.kind === 'range'
        ? createReadStream(file.absolutePath, { start: range.start, end: range.end })
        : createReadStream(file.absolutePath);

    // 先确认文件能打开再发响应头，避免文件被删除时把音频 Content-Type 带进错误体。
    try {
      await once(stream, 'open');
    } catch (error) {
      stream.destroy();
      throw error;
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', recording.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, no-cache');

    if (range.kind === 'range') {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${file.sizeBytes}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(file.sizeBytes));
    }

    if (req.method === 'HEAD') {
      stream.destroy();
      res.end();
      return;
    }

    try {
      await pipeline(stream, res);
    } catch (error) {
      // 客户端拖动进度条或关闭页面会主动断开，属于正常中断。
      if (!res.headersSent) {
        throw error;
      }
      logger.warn('audio_stream_aborted', {
        recordingId: recording.id,
        error: toLogError(error),
      });
    }
  });

  router.get('/:id/transcript', async (req, res) => {
    const db = await options.getDb();
    const transcript = await getTranscript(db, req.params.id);
    res.status(200).json({ data: transcript });
  });

  router.get('/:id/knowledge-points', async (req, res) => {
    const db = await options.getDb();
    const items = await listKnowledgePoints(db, req.params.id);
    res.status(200).json({ data: items });
  });

  router.get('/:id/todos', async (req, res) => {
    const status = parseTodoStatusQuery(req.query as Record<string, unknown>);
    const db = await options.getDb();
    const items = await listTodos(db, req.params.id, status);
    res.status(200).json({ data: items });
  });

  router.get('/:id/flashcards', async (req, res) => {
    const reviewState = parseReviewStateQuery(req.query as Record<string, unknown>);
    const db = await options.getDb();
    const items = await listFlashcards(db, req.params.id, reviewState);
    res.status(200).json({ data: items });
  });

  router.post('/:id/retry', async (req, res) => {
    const stage = parseRetryStageRequest(req.body);
    const forceOverwrite = parseForceOverwrite(req.body);
    const db = await options.getDb();
    const result = await retryRecording(db, req.params.id, stage, { forceOverwrite });
    if (result.stage === 'structuring') {
      options.enqueueExtraction(req.params.id);
    } else {
      options.enqueueTranscription(req.params.id);
    }
    res.status(202).json({ data: result.recording });
  });

  router.get('/:id', async (req, res) => {
    const db = await options.getDb();
    const recording = await getRecording(db, req.params.id);
    res.status(200).json({ data: recording });
  });

  router.delete('/:id', async (req, res) => {
    const db = await options.getDb();
    await deleteRecording(db, options.uploadDir, req.params.id);
    res.status(204).end();
  });

  return router;
}