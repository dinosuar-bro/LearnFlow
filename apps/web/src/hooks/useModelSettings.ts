import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TestConnectionInput, UpdateModelSettingsInput } from '@learnflow/shared';
import {
  fetchModelSettings,
  resetModelSettings,
  saveModelSettings,
  testModelConnection,
} from '../api/settings';

/** 配置查询的 key：保存/清除后要一并刷新健康检查，演示模式横幅才会立刻消失。 */
export const MODEL_SETTINGS_QUERY_KEY = ['model-settings'] as const;

/**
 * 模型配置。
 * `staleTime: 0` + 页面进入时重新拉取：配置可能被 .env 或另一个标签页改过。
 */
export function useModelSettings() {
  return useQuery({
    queryKey: MODEL_SETTINGS_QUERY_KEY,
    queryFn: fetchModelSettings,
    staleTime: 0,
    retry: false,
  });
}

function useRefreshAfterChange() {
  const queryClient = useQueryClient();
  return async () => {
    // 保存后模式可能变化，健康检查（demo 横幅）必须同步刷新。
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: MODEL_SETTINGS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: ['health'] }),
    ]);
  };
}

export function useSaveModelSettings() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (input: UpdateModelSettingsInput) => saveModelSettings(input),
    onSuccess: async () => {
      await refresh();
    },
  });
}

export function useResetModelSettings() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: () => resetModelSettings(),
    onSuccess: async () => {
      await refresh();
    },
  });
}

export function useTestModelConnection() {
  return useMutation({
    mutationFn: (input: TestConnectionInput) => testModelConnection(input),
  });
}