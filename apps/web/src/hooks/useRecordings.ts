import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FailedStage, RecordingStatus } from '@learnflow/shared';
import {
  deleteRecording,
  fetchRecording,
  fetchRecordings,
  retryTranscription,
} from '../api/recordings';

const PAGE_SIZE = 20;

export function useRecordings(status?: RecordingStatus) {
  return useInfiniteQuery({
    queryKey: ['recordings', status ?? 'all'],
    queryFn: ({ pageParam }) =>
      fetchRecordings({
        ...(status ? { status } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
        limit: PAGE_SIZE,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  });
}

export function useRecording(id: string | undefined) {
  return useQuery({
    queryKey: ['recording', id],
    queryFn: () => fetchRecording(id as string),
    enabled: Boolean(id),
  });
}

export function useDeleteRecording() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => deleteRecording(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['recordings'] }),
        queryClient.invalidateQueries({ queryKey: ['recording'] }),
      ]);
    },
  });
}

/** 手动重试：成功后更新详情缓存，并清掉旧的转写/学习内容缓存，等待重新生成。 */
export function useRetryTranscription(id: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ stage, force }: { stage?: FailedStage; force?: boolean } = {}) =>
      retryTranscription(id as string, stage, force ?? false),
    onSuccess: async (recording) => {
      queryClient.setQueryData(['recording', id], recording);
      queryClient.removeQueries({ queryKey: ['transcript', id] });
      queryClient.removeQueries({ queryKey: ['knowledge-points', id] });
      queryClient.removeQueries({ queryKey: ['todos', id] });
      queryClient.removeQueries({ queryKey: ['flashcards', id] });
      await queryClient.invalidateQueries({ queryKey: ['recordings'] });
    },
  });
}