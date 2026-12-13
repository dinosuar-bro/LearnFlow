import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import {
  moveKnowledgePoint,
  parseMoveKnowledgePointRequest,
  parseUpdateKnowledgePointRequest,
  updateKnowledgePoint,
} from '../services/learning-content.service.js';

export interface KnowledgePointsRouterOptions {
  getDb: () => Promise<DbClient>;
}

/** 可选 `If-Unmodified-Since` 风格的乐观锁：请求体里的 expectedUpdatedAt。 */
function readExpectedUpdatedAt(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const value = (body as Record<string, unknown>).expectedUpdatedAt;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 知识点编辑：改标题/内容，以及上移/下移排序；校验在服务层，不存在返回 404。 */
export function createKnowledgePointsRouter(options: KnowledgePointsRouterOptions): Router {
  const router = Router();

  router.patch('/:id', async (req, res) => {
    const expectedUpdatedAt = readExpectedUpdatedAt(req.body);
    const data = parseUpdateKnowledgePointRequest(req.body);
    const db = await options.getDb();
    const knowledgePoint = await updateKnowledgePoint(db, req.params.id, data, {
      ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
    });
    res.status(200).json({ data: knowledgePoint });
  });

  router.patch('/:id/reorder', async (req, res) => {
    const direction = parseMoveKnowledgePointRequest(req.body);
    const db = await options.getDb();
    const items = await moveKnowledgePoint(db, req.params.id, direction);
    res.status(200).json({ data: items });
  });

  return router;
}