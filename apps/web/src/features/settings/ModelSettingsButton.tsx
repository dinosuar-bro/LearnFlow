import { Button, Tag, Tooltip } from 'antd';
import { useModelSettingsLauncher } from '../../hooks/model-settings-context';

/**
 * 页头入口：始终可见，并用一个小标签实时反映「是否已接入真实模型」，
 * 让用户不必打开弹窗就知道当前处于演示还是真实模式。
 */
export default function ModelSettingsButton() {
  const launcher = useModelSettingsLauncher();
  if (!launcher) {
    return null;
  }

  const { llm, asr } = launcher.settings ?? {};
  const demoCount = [llm, asr].filter((item) => item?.mode === 'mock').length;
  const notReady = [llm, asr].some((item) => item?.mode === 'openai-compatible' && !item.ready);

  const tooltip =
    demoCount > 0
      ? `${demoCount === 2 ? '两个' : '一个'}环节仍在演示模式，配置后才会使用真实结果`
      : notReady
        ? '已选择真实调用，但配置还不完整'
        : '已接入真实模型服务';

  return (
    <div className="flex items-center gap-2">
      <Tooltip title={tooltip}>
        <Tag
          className="!m-0 hidden sm:inline-block"
          color={demoCount > 0 ? 'orange' : notReady ? 'red' : 'green'}
        >
          {demoCount > 0 ? '演示模式' : notReady ? '配置待补全' : '真实模型'}
        </Tag>
      </Tooltip>
      <Button onClick={launcher.open} aria-label="配置模型 API">
        模型配置
      </Button>
    </div>
  );
}