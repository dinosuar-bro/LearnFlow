import { v7 as uuidv7 } from 'uuid';
import type { TodoStatus } from '@learnflow/shared';
import type { Todo as TodoEntity } from '../generated/prisma/client.js';
import type { DbClient } from '../db/client.js';

export interface CreateTodoData {
  id?: string;
  sourceKnowledgePointId?: string | null;
  title: string;
  detail?: string | null;
  dueAt?: Date | null;
}

export function createTodoRepository(db: DbClient) {
  return {
    async createMany(recordingId: string, items: CreateTodoData[]): Promise<number> {
      if (items.length === 0) {
        return 0;
      }

      const result = await db.todo.createMany({
        data: items.map((item) => ({
          id: item.id ?? uuidv7(),
          recordingId,
          sourceKnowledgePointId: item.sourceKnowledgePointId ?? null,
          title: item.title,
          detail: item.detail ?? null,
          dueAt: item.dueAt ?? null,
          status: 'pending',
        })),
      });
      return result.count;
    },

    findByRecordingId(recordingId: string, status?: TodoStatus): Promise<TodoEntity[]> {
      return db.todo.findMany({
        where: { recordingId, ...(status ? { status } : {}) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    },

    findById(id: string): Promise<TodoEntity | null> {
      return db.todo.findUnique({ where: { id } });
    },

    setStatus(id: string, status: TodoStatus): Promise<TodoEntity> {
      return db.todo.update({
        where: { id },
        data: {
          status,
          completedAt: status === 'completed' ? new Date() : null,
        },
      });
    },

    async deleteByRecordingId(recordingId: string): Promise<number> {
      const result = await db.todo.deleteMany({ where: { recordingId } });
      return result.count;
    },

    deleteById(id: string): Promise<TodoEntity> {
      return db.todo.delete({ where: { id } });
    },
  };
}

export type TodoRepository = ReturnType<typeof createTodoRepository>;
