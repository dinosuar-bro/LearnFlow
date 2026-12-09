import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { parseUpdateTodoRequest, updateTodoStatus } from '../services/learning-content.service.js';

export interface TodosRouterOptions {
  getDb: () => Promise<DbClient>;
}

/** 待办最小交互：只允许切换状态。 */
export function createTodosRouter(options: TodosRouterOptions): Router {
  const router = Router();

  router.patch('/:id', async (req, res) => {
    const status = parseUpdateTodoRequest(req.body);
    const db = await options.getDb();
    const todo = await updateTodoStatus(db, req.params.id, status);
    res.status(200).json({ data: todo });
  });

  return router;
}