import { v7 as uuidv7 } from 'uuid';
import type { ReviewRating, ReviewState } from '@learnflow/shared';
import type { Flashcard } from '../generated/prisma/client.js';
import type { DbClient } from '../db/client.js';

export interface CreateFlashcardData {
  id?: string;
  sourceKnowledgePointId?: string | null;
  front: string;
  back: string;
}

export function createFlashcardRepository(db: DbClient) {
  return {
    async createMany(recordingId: string, items: CreateFlashcardData[]): Promise<number> {
      if (items.length === 0) {
        return 0;
      }

      const result = await db.flashcard.createMany({
        data: items.map((item) => ({
          id: item.id ?? uuidv7(),
          recordingId,
          sourceKnowledgePointId: item.sourceKnowledgePointId ?? null,
          front: item.front,
          back: item.back,
          reviewState: 'new' satisfies ReviewState,
          reviewCount: 0,
        })),
      });
      return result.count;
    },

    findByRecordingId(recordingId: string, reviewState?: ReviewState): Promise<Flashcard[]> {
      return db.flashcard.findMany({
        where: {
          recordingId,
          ...(reviewState ? { reviewState } : {}),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    },

    findById(id: string): Promise<Flashcard | null> {
      return db.flashcard.findUnique({ where: { id } });
    },

    recordReview(id: string, rating: ReviewRating): Promise<Flashcard> {
      return db.flashcard.update({
        where: { id },
        data: {
          reviewState: rating,
          reviewCount: { increment: 1 },
          lastReviewedAt: new Date(),
        },
      });
    },

    async deleteByRecordingId(recordingId: string): Promise<number> {
      const result = await db.flashcard.deleteMany({ where: { recordingId } });
      return result.count;
    },

    deleteById(id: string): Promise<Flashcard> {
      return db.flashcard.delete({ where: { id } });
    },
  };
}

export type FlashcardRepository = ReturnType<typeof createFlashcardRepository>;
