import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RecordingStatus } from '@learnflow/shared';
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

/** 手动重试转写：成功后把详情缓存更新为 transcribing，并清掉旧转写缓存。 */
export function useRetryTranscription(id: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => retryTranscription(id as string),
    onSuccess: async (recording) => {
      queryClient.setQueryData(['recording', id], recording);
      queryClient.removeQueries({ queryKey: ['transcript', id] });
      await queryClient.invalidateQueries({ queryKey: ['recordings'] });
    },
  });
}