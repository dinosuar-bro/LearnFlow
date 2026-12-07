import { useQuery } from '@tanstack/react-query';
import { fetchTranscript } from '../api/transcripts';
import { ApiError } from '../lib/http';

/**
 * 读取转写；404 表示尚未生成（转写失败或任务刚结束），按“无数据”处理，
 * 避免在失败横幅下面再叠一个 404 错误页。
 */
export function useTranscript(recordingId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['transcript', recordingId],
    queryFn: async () => {
      try {
        return await fetchTranscript(recordingId as string);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: Boolean(recordingId) && enabled,
  });
}