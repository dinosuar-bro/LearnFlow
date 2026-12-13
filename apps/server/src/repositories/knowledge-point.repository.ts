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
  sortOrder?: number;
  manuallyEditedAt?: Date | null;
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

    /**
     * 按给定顺序重排一条录音下的全部知识点：先按新位置写入临时负值避免唯一冲突，
     * 再写回最终序号。调用方必须传入该录音的全部 id（缺项会被其它记录按原顺序补在后面）。
     */
    async reorder(recordingId: string, orderedIds: string[]): Promise<void> {
      const existing = await db.knowledgePoint.findMany({
        where: { recordingId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      const known = new Set(existing.map((item) => item.id));
      const ordered = orderedIds.filter((id) => known.has(id));
      for (const item of existing) {
        if (!ordered.includes(item.id)) {
          ordered.push(item.id);
        }
      }

      await db.$transaction(async (tx) => {
        for (const [index, id] of ordered.entries()) {
          await tx.knowledgePoint.update({ where: { id }, data: { sortOrder: index } });
        }
      });
    },

    async deleteByRecordingId(recordingId: string): Promise<number> {
      const result = await db.knowledgePoint.deleteMany({ where: { recordingId } });
      return result.count;
    },

    /** 统计一条录音下被用户手动编辑过的知识点数量。 */
    countManuallyEdited(recordingId: string): Promise<number> {
      return db.knowledgePoint.count({
        where: { recordingId, manuallyEditedAt: { not: null } },
      });
    },

    deleteById(id: string): Promise<KnowledgePoint> {
      return db.knowledgePoint.delete({ where: { id } });
    },
  };
}

export type KnowledgePointRepository = ReturnType<typeof createKnowledgePointRepository>;
