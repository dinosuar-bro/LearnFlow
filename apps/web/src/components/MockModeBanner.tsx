import { Alert, Button } from 'antd';
import { useProviderMode } from '../hooks/useProviderMode';
import { useModelSettingsLauncher } from '../hooks/model-settings-context';

function describe(mode: 'mock' | 'real'): string {
  return mode === 'mock' ? 'Mock（固定示例）' : '真实调用';
}

/**
 * 演示模式提示：Mock provider 返回与音频无关的固定夹具，
 * 不提示的话用户会把「链路跑通」误当成「转写正确」。
 * 文案里只给「点按钮」的路径，不让用户去找 .env。
 */
export default function MockModeBanner() {
  const mode = useProviderMode();
  const launcher = useModelSettingsLauncher();
  if (!mode?.isMock) {
    return null;
  }

  return (
    <Alert
      type="warning"
      showIcon
      className="mb-6"
      message="演示模式：转写与知识点是固定示例，与上传的音频无关"
      description={
        <span>
          当前 ASR：{describe(mode.asr)}；内容整理：{describe(mode.llm)}。
          {launcher
            ? '点右侧「去配置模型」，粘贴供应商的 API 密钥即可切换为真实调用，保存后立即生效。'
            : '在「模型配置」中粘贴供应商的 API 密钥即可切换为真实调用。'}
        </span>
      }
      action={
        launcher ? (
          <Button size="small" type="primary" onClick={launcher.open}>
            去配置模型
          </Button>
        ) : null
      }
    />
  );
}