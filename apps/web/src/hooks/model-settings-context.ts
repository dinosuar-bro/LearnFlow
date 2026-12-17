import { createContext, useContext } from 'react';
import type { ModelSettingsDto } from '@learnflow/shared';

export interface ModelSettingsController {
  open: () => void;
  /** 最近一次拉到的配置；横幅用它决定是否提示「去配置」。 */
  settings: ModelSettingsDto | undefined;
  /** 弹窗是否打开：`/settings` 页面借此在关闭后返回列表。 */
  isOpen: boolean;
}

export const ModelSettingsContext = createContext<ModelSettingsController | null>(null);

/** 在 Provider 之外使用时返回 null，调用方据此不渲染入口。 */
export function useModelSettingsLauncher(): ModelSettingsController | null {
  return useContext(ModelSettingsContext);
}