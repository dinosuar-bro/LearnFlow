import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FlashcardDto,
  KnowledgePointDto,
  ReorderKnowledgePointRequest,
  ReviewRating,
  TodoDto,
  TodoStatus,
  UpdateKnowledgePointRequest,
} from '@learnflow/shared';
import { fetchFlashcards, reviewFlashcard } from '../api/flashcards';
import {
  fetchKnowledgePoints,
  moveKnowledgePoint,
  updateKnowledgePoint,
} from '../api/knowledge-points';
import { fetchTodos, updateTodoStatus } from '../api/todos';

/**
 * 学习内容查询与最小交互。
 *
 * 待办在本地筛选与乐观更新，避免每次切换筛选都重新请求；写操作完成后仍会失效缓存，
 * 以服务端返回为准。卡片自评用服务端返回的 DTO 替换单张卡片，再失效整组缓存。
 */

const knowledgePointsKey = (recordingId: string) => ['knowledge-points', recordingId] as const;
const todosKey = (recordingId: string) => ['todos', recordingId] as const;
const flashcardsKey = (recordingId: string) => ['flashcards', recordingId] as const;

export function useKnowledgePoints(recordingId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: knowledgePointsKey(recordingId ?? ''),
    queryFn: () => fetchKnowledgePoints(recordingId as string),
    enabled: Boolean(recordingId) && enabled,
  });
}

export function useTodos(recordingId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: todosKey(recordingId ?? ''),
    queryFn: () => fetchTodos(recordingId as string),
    enabled: Boolean(recordingId) && enabled,
  });
}

export function useFlashcards(recordingId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: flashcardsKey(recordingId ?? ''),
    queryFn: () => fetchFlashcards(recordingId as string),
    enabled: Boolean(recordingId) && enabled,
  });
}

/** 编辑成功后用服务端返回的 DTO 替换单条知识点，再失效列表缓存以便重新排序/校验。 */
export function useUpdateKnowledgePoint(recordingId: string) {
  const queryClient = useQueryClient();
  const key = knowledgePointsKey(recordingId);

  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateKnowledgePointRequest }) =>
      updateKnowledgePoint(id, payload),

    onSuccess: (item) => {
      queryClient.setQueryData<KnowledgePointDto[]>(key, (items) =>
        items?.map((existing) => (existing.id === item.id ? item : existing)),
      );
    },

    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

/** 上移/下移：直接用服务端返回的整组顺序替换缓存，避免本地推算排序。 */
export function useMoveKnowledgePoint(recordingId: string) {
  const queryClient = useQueryClient();
  const key = knowledgePointsKey(recordingId);

  return useMutation({
    mutationFn: ({ id, direction }: { id: string; direction: ReorderKnowledgePointRequest['direction'] }) =>
      moveKnowledgePoint(id, direction),

    onSuccess: (items) => {
      queryClient.setQueryData<KnowledgePointDto[]>(key, items);
    },

    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

interface TodoMutationContext {
  previous?: TodoDto[];
}

export function useUpdateTodo(recordingId: string) {
  const queryClient = useQueryClient();
  const key = todosKey(recordingId);

  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: TodoStatus }) =>
      updateTodoStatus(id, status),

    onMutate: async ({ id, status }): Promise<TodoMutationContext> => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TodoDto[]>(key);
      queryClient.setQueryData<TodoDto[]>(key, (todos) =>
        todos?.map((todo) =>
          todo.id === id
            ? {
                ...todo,
                status,
                completedAt: status === 'completed' ? new Date().toISOString() : null,
              }
            : todo,
        ),
      );
      return { previous };
    },

    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData<TodoDto[]>(key, context.previous);
      }
    },

    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useReviewFlashcard(recordingId: string) {
  const queryClient = useQueryClient();
  const key = flashcardsKey(recordingId);

  return useMutation({
    mutationFn: ({ id, rating }: { id: string; rating: ReviewRating }) =>
      reviewFlashcard(id, rating),

    onSuccess: (card) => {
      queryClient.setQueryData<FlashcardDto[]>(key, (cards) =>
        cards?.map((item) => (item.id === card.id ? card : item)),
      );
    },

    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}