import { Alert, Button } from 'antd';
import { PROVIDER_KIND_LABELS } from '@learnflow/shared';
import { useProviderMode } from '../hooks/useProviderMode';
import { useModelReadiness } from '../hooks/useModelReadiness';
import { useModelSettingsLauncher } from '../hooks/model-settings-context';

const KINDS = ['asr', 'llm'] as const;

/**
 * 演示模式提示：Mock provider 返回与音频无关的固定夹具，
 * 不提示的话用户会把「链路跑通」误当成「转写正确」。
 * 文案里只给「点按钮」的路径，不让用户去找 .env。
 */
export default function MockModeBanner() {
  const mode = useProviderMode();
  const readiness = useModelReadiness();
  const settings = useModelSettingsLauncher();
  if (!mode?.isMock || readiness?.allReady) {
    return null;
  }
  const launcher = settings && settings.settings?.persistedError ? null : settings;
  const pendingKinds = readiness?.pendingKinds ?? KINDS;
  const otherProvider = pendingKinds.length === 1 ? KINDS.find((kind) => kind !== pendingKinds[0]) : undefined;
  const pendingKind = pendingKinds.length === 1 ? pendingKinds[0] : undefined;
  const settingsData = settings?.settings;
  const demoSettings = pendingKinds.some((kind) => {
    const provider = settingsData?.[kind];
    return provider?.mode === 'mock'
      || (provider?.apiKeySource === 'none' && provider.issues.some(
        (issue) => issue.startsWith('请填写 API 密钥'),
      ));
  });
  const pendingProviders = pendingKind !== undefined && (mode[pendingKind] === 'mock' || demoSettings);
  const readySummary = otherProvider && mode[otherProvider] === 'real'
    ? `${PROVIDER_KIND_LABELS[otherProvider]}已接入真实模型。`
    : '';
  const summary = pendingProviders && pendingKind === 'asr'
    ? `${readySummary}语音转写仍使用固定示例，与上传的音频无关。`
    : pendingProviders
      ? `${readySummary}内容整理仍使用固定示例。`
      : `${readySummary}${readiness?.realOnly ? '请求仍未成功，请检查模型配置后重试。' : '请补全模型配置，以使用真实模型。'}`;

  return (
    <Alert
      type="warning"
      showIcon
      className="mb-6"
      message={readiness?.realOnly
        ? '模型连接尚未成功，请检查模型配置'
        : demoSettings
          ? `使用真实的${pendingKind === 'asr' ? '语音转写' : '内容整理'}服务需填写 API 密钥`
          : readiness?.incompleteReal
            ? '模型配置还有缺项，补全后即可使用真实模型'
            : readiness?.allMock
              ? '模型尚未接入完整，当前仍使用演示结果'
              : `${PROVIDER_KIND_LABELS[pendingKind ?? 'llm']}尚未接入真实模型`}
      description={
        <span>
          {summary}
          {launcher
            ? '点右侧「去配置模型」，补齐真实调用配置并保存，之后新建的任务会使用真实模型。'
            : '在「模型配置」中补齐真实调用配置并保存，之后新建的任务会使用真实模型。'}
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
