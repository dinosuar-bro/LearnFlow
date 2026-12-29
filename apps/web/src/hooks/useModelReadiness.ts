import { useQuery } from '@tanstack/react-query';
import type { ProviderKind } from '@learnflow/shared';
import { fetchHealth } from '../api/health';

export interface ModelReadiness {
  /** 服务端确认两个环节均已实际生效。 */
  allReady: boolean;
  pendingKinds: ProviderKind[];
  allMock: boolean;
  /** 任一待配环节未用演示模式，存在实际接入缺口。 */
  incompleteReal: boolean;
  /** 存在缺项，且没有环节使用演示模式。 */
  realOnly: boolean;
}

/** 状态由服务端校验真实配置后给出；不因测试连接失败、尚未发请求而提前隐藏。 */
export function useModelReadiness(): ModelReadiness | null {
  const { data } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 0,
    retry: false,
  });

  if (!data?.providers) {
    return null;
  }
  const kinds: readonly ProviderKind[] = ['asr', 'llm'];
  const ready = (kind: ProviderKind) => data.providers![kind] === 'real';
  const pendingKinds = kinds.filter((kind) => !ready(kind));
  const realMode = ready;
  const demoDefaults = (kind: ProviderKind) => data.demoDefaults?.[kind] ?? false;
  const mockState = (kind: ProviderKind) => !ready(kind) && (!realMode(kind) || demoDefaults(kind));
  const allMock = pendingKinds.every(mockState);

  return {
    allReady: pendingKinds.length === 0,
    pendingKinds,
    allMock,
    incompleteReal: pendingKinds.some((kind) => !mockState(kind)),
    realOnly: pendingKinds.length > 0 && pendingKinds.every((kind) => !mockState(kind)),
  };
}
