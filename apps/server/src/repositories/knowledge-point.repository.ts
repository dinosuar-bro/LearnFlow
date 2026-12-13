import { v7 as uuidv7 } from 'uuid';
import type { KnowledgePoint } from '../generated/prisma/client.js';
import type { DbClient } from '../db/client.js';

export interface CreateKnowledgePointData {
  id?: string;
  sourceSegmentId?: string | null;
  title: string;
  content: string;
  sortOrder?: number;
}

export interface UpdateKnowledgePointData {
  title?: string;
  content?: string;
}

export function createKnowledgePointRepository(db: DbClient) {
  return {
    async createMany(recordingId: string, items: CreateKnowledgePointData[]): Promise<number> {
      if (items.length === 0) {
        return 0;
      }

      const result = await db.knowledgePoint.createMany({
        data: items.map((item, index) => ({
          id: item.id ?? uuidv7(),
          recordingId,
          sourceSegmentId: item.sourceSegmentId ?? null,
          title: item.title,
          content: item.content,
          sortOrder: item.sortOrder ?? index,
        })),
      });
      return result.count;
    },

    findByRecordingId(recordingId: string): Promise<KnowledgePoint[]> {
      return db.knowledgePoint.findMany({
        where: { recordingId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    },

    findById(id: string): Promise<KnowledgePoint | null> {
      return db.knowledgePoint.findUnique({ where: { id } });
    },

    update(id: string, data: UpdateKnowledgePointData): Promise<KnowledgePoint> {
      return db.knowledgePoint.update({ where: { id }, data });
    },

    async deleteByRecordingId(recordingId: string): Promise<number> {
      const result = await db.knowledgePoint.deleteMany({ where: { recordingId } });
      return result.count;
    },

    deleteById(id: string): Promise<KnowledgePoint> {
      return db.knowledgePoint.delete({ where: { id } });
    },
  };
}

export type KnowledgePointRepository = ReturnType<typeof createKnowledgePointRepository>;
