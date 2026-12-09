import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import {
  parseReviewFlashcardRequest,
  reviewFlashcard,
} from '../services/learning-content.service.js';

export interface FlashcardsRouterOptions {
  getDb: () => Promise<DbClient>;
}

/** 复习卡片最小交互：记录一次自评并递增复习次数。 */
export function createFlashcardsRouter(options: FlashcardsRouterOptions): Router {
  const router = Router();

  router.post('/:id/reviews', async (req, res) => {
    const rating = parseReviewFlashcardRequest(req.body);
    const db = await options.getDb();
    const flashcard = await reviewFlashcard(db, req.params.id, rating);
    res.status(200).json({ data: flashcard });
  });

  return router;
}