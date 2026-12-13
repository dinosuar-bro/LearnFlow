import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import {
  parseUpdateKnowledgePointRequest,
  updateKnowledgePoint,
} from '../services/learning-content.service.js';

export interface KnowledgePointsRouterOptions {
  getDb: () => Promise<DbClient>;
}

/** 知识点编辑：只允许改标题与内容，校验在服务层，不存在返回 404。 */
export function createKnowledgePointsRouter(options: KnowledgePointsRouterOptions): Router {
  const router = Router();

  router.patch('/:id', async (req, res) => {
    const data = parseUpdateKnowledgePointRequest(req.body);
    const db = await options.getDb();
    const knowledgePoint = await updateKnowledgePoint(db, req.params.id, data);
    res.status(200).json({ data: knowledgePoint });
  });

  return router;
}