import { useQuery } from '@tanstack/react-query';
import { fetchHealth } from '../api/health';

export interface ProviderMode {
  asr: 'mock' | 'real';
  llm: 'mock' | 'real';
  /** 任一环节没有可实际调用的真实 provider 即为 true。 */
  isMock: boolean;
}

/** 后端不可达或未返回 providers 时返回 null，不把网络错误当成演示模式。 */
export function useProviderMode(): ProviderMode | null {
  const { data } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 60_000,
    retry: false,
  });

  if (!data?.providers) {
    return null;
  }
  return {
    asr: data.providers.asr,
    llm: data.providers.llm,
    isMock: data.providers.asr !== 'real' || data.providers.llm !== 'real',
  };
}
