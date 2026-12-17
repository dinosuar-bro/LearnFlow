import { useCallback, useMemo, useState, type ReactNode } from 'react';
import ModelSettingsModal from '../features/settings/ModelSettingsModal';
import { useModelSettings } from '../hooks/useModelSettings';
import { ModelSettingsContext, type ModelSettingsController } from './model-settings-context';

/**
 * 模型配置弹窗的唯一宿主：页头按钮、演示模式横幅与 `/settings` 页共用同一个实例，
 * 避免多处各自挂载一份、状态互相不同步。
 */
export function ModelSettingsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const query = useModelSettings();

  const openModal = useCallback(() => setOpen(true), []);
  const controller = useMemo<ModelSettingsController>(
    () => ({ open: openModal, settings: query.data, isOpen: open }),
    [openModal, query.data, open],
  );

  return (
    <ModelSettingsContext.Provider value={controller}>
      {children}
      <ModelSettingsModal open={open} onClose={() => setOpen(false)} />
    </ModelSettingsContext.Provider>
  );
}