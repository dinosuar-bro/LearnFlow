import { Alert, AutoComplete, Button, Input, Segmented, Space, Tag, Typography } from 'antd';
import type { ProviderKind, TestConnectionResultDto } from '@learnflow/shared';
import { PROVIDER_KIND_LABELS } from '@learnflow/shared';
import type { ProviderPreset } from './presets';
import { matchPreset } from './presets';
import {
  KEY_PLACEHOLDER_SAVED,
  keySourceLabel,
  type FieldError,
  type ProviderFormValues,
} from './form';

const { Text } = Typography;

export interface ProviderCardProps {
  kind: ProviderKind;
  values: ProviderFormValues;
  presets: ProviderPreset[];
  /** 服务端回显的打码密钥与来源；null 表示尚未加载。 */
  savedKeyMasked: string | null;
  savedKeySource: 'none' | 'env' | 'settings';
  errors: FieldError[];
  testing: boolean;
  testResult: TestConnectionResultDto | null;
  onChange: (patch: Partial<ProviderFormValues>) => void;
  onTest: () => void;
}

function errorOf(errors: FieldError[], field: string): string | null {
  return errors.find((item) => item.field === field)?.message ?? null;
}

function StatusHint({ result }: { result: TestConnectionResultDto | null }) {
  if (!result) {
    return null;
  }
  if (result.status === 'ok') {
    return (
      <Alert
        type="success"
        showIcon
        message={result.message}
        description={
          result.latencyMs !== null ? (
            <Text type="secondary" className="text-xs">
              耗时 {(result.latencyMs / 1000).toFixed(2)} 秒
            </Text>
          ) : null
        }
      />
    );
  }
  if (result.status === 'not_configured') {
    return <Alert type="info" showIcon message={result.message} />;
  }
  return <Alert type="error" showIcon message="连接失败" description={result.message} />;
}

/**
 * 单个 provider 的配置卡片。
 *
 * 密钥输入始终是 `Input.Password`：默认只显示圆点，不提供「查看明文」按钮，
 * 也不把服务端返回的打码值回填进输入框（否则用户一保存就会把 `sk-****1234` 存成密钥）。
 */
export default function ProviderCard({
  kind,
  values,
  presets,
  savedKeyMasked,
  savedKeySource,
  errors,
  testing,
  testResult,
  onChange,
  onTest,
}: ProviderCardProps) {
  const label = PROVIDER_KIND_LABELS[kind];
  const preset = matchPreset(presets, values.baseUrl);
  const isMock = values.mode === 'mock';
  const hasSavedKey = savedKeyMasked !== null;
  const sourceText = keySourceLabel(savedKeySource);

  const apiKeyError = errorOf(errors, `${kind}.apiKey`);
  const placeholder = isMock
    ? '演示模式无需密钥'
    : hasSavedKey
      ? KEY_PLACEHOLDER_SAVED
      : '粘贴 API 密钥（如 sk-...）';

  return (
    <section
      aria-label={`${label}配置`}
      className="rounded-lg border border-slate-200 bg-white p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">{label}</h3>
          <Text type="secondary" className="text-xs">
            {kind === 'llm'
              ? '把转写整理成知识点、待办与复习卡片'
              : '把课堂录音转成带时间戳的文字'}
          </Text>
        </div>
        <Segmented
          aria-label={`${label}运行模式`}
          value={values.mode}
          onChange={(mode) => onChange({ mode: mode as ProviderFormValues['mode'] })}
          options={[
            { label: '演示模式', value: 'mock' },
            { label: '真实调用', value: 'openai-compatible' },
          ]}
          disabled={testing}
        />
      </div>

      {isMock ? (
        <Alert
          type="info"
          showIcon
          message="演示模式使用固定示例，不会调用外部服务，也不需要密钥"
          description="想看真实效果时，切到「真实调用」并填写供应商的接口地址、密钥与模型名。"
        />
      ) : (
        <Space direction="vertical" size="middle" className="w-full">
          <div>
            <label
              htmlFor={`${kind}-preset`}
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              供应商预设
            </label>
            <AutoComplete
              id={`${kind}-preset`}
              className="w-full"
              value={preset?.label ?? ''}
              placeholder="选择常见供应商，或直接在下方填写自定义地址"
              options={presets.map((item) => ({ value: item.label, label: item.label }))}
              onChange={(value) => {
                const picked = presets.find((item) => item.label === value);
                if (picked) {
                  onChange({ baseUrl: picked.baseUrl, model: picked.models[0] ?? '' });
                }
              }}
            />
          </div>

          <div>
            <label
              htmlFor={`${kind}-baseUrl`}
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              接口地址
            </label>
            <Input
              id={`${kind}-baseUrl`}
              value={values.baseUrl}
              placeholder="https://api.siliconflow.cn/v1"
              status={errorOf(errors, `${kind}.baseUrl`) ? 'error' : undefined}
              onChange={(event) => onChange({ baseUrl: event.target.value })}
              disabled={testing}
            />
            {errorOf(errors, `${kind}.baseUrl`) ? (
              <Text type="danger" className="text-xs">
                {errorOf(errors, `${kind}.baseUrl`)}
              </Text>
            ) : (
              <Text type="secondary" className="text-xs">
                通常以 /v1 结尾；粘贴完整的
                {kind === 'llm' ? ' /chat/completions' : ' /audio/transcriptions'} 也能自动纠正。
              </Text>
            )}
          </div>

          <div>
            <label
              htmlFor={`${kind}-apiKey`}
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              API 密钥
            </label>
            <Input.Password
              id={`${kind}-apiKey`}
              value={values.apiKey}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              status={apiKeyError ? 'error' : undefined}
              onChange={(event) => onChange({ apiKey: event.target.value, useSavedKey: false })}
              disabled={testing}
            />
            <div
              className="mt-1 flex flex-wrap items-center gap-2"
              aria-live="polite"
              aria-atomic="true"
            >
              {apiKeyError ? (
                <Text type="danger" className="text-xs">
                  {apiKeyError}
                </Text>
              ) : hasSavedKey ? (
                <>
                  <Tag color="blue" className="!m-0">
                    当前密钥 {savedKeyMasked}
                  </Tag>
                  {sourceText ? (
                    <Text type="secondary" className="text-xs">
                      {sourceText}
                    </Text>
                  ) : null}
                  <Text type="secondary" className="text-xs">
                    留空即保留，重新粘贴可替换
                  </Text>
                </>
              ) : (
                <Text type="secondary" className="text-xs">
                  密钥只保存在本机后端，不会写进前端代码或日志。
                </Text>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor={`${kind}-model`}
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              模型名称
            </label>
            <AutoComplete
              id={`${kind}-model`}
              className="w-full"
              value={values.model}
              placeholder={preset?.models[0] ?? '填写供应商提供的模型名'}
              onChange={(value) => onChange({ model: value })}
              options={
                preset ? preset.models.map((model) => ({ value: model })) : []
              }
              disabled={testing}
            />
            {errorOf(errors, `${kind}.model`) ? (
              <Text type="danger" className="text-xs">
                {errorOf(errors, `${kind}.model`)}
              </Text>
            ) : null}
          </div>

          {preset?.note ? (
            <Alert type="warning" showIcon message={preset.note} className="!py-2" />
          ) : null}

          <div className="flex items-center gap-3">
            <Button onClick={onTest} loading={testing} disabled={testing}>
              测试连接
            </Button>
            <Text type="secondary" className="text-xs">
              会用当前填写的配置真实调用一次，只验证不保存。
            </Text>
          </div>

          <StatusHint result={testResult} />
        </Space>
      )}
    </section>
  );
}
