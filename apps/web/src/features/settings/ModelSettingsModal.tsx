import { useEffect, useState } from 'react';
import { Alert, App, Button, Modal, Spin, Typography } from 'antd';
import type {
  ModelSettingsDto,
  ProviderKind,
  TestConnectionResultDto,
  UpdateTargetSettingsInput,
} from '@learnflow/shared';
import {
  useModelSettings,
  useResetModelSettings,
  useSaveModelSettings,
  useTestModelConnection,
} from '../../hooks/useModelSettings';
import { ApiError } from '../../lib/http';
import { getErrorMessage } from '../../lib/error-messages';
import ProviderCard from './ProviderCard';
import { ASR_PRESETS, LLM_PRESETS } from './presets';
import {
  buildSavePayload,
  toFormValues,
  toUpdatePayload,
  validateForm,
  type FieldError,
  type ProviderFormValues,
} from './form';

const { Paragraph, Text } = Typography;

type Forms = Record<ProviderKind, ProviderFormValues>;

function formsFrom(dto: ModelSettingsDto): Forms {
  return { llm: toFormValues(dto.llm), asr: toFormValues(dto.asr) };
}

/**
 * 模型 API 配置弹窗。
 *
 * 交互约定：
 * - 打开时拉取当前配置；表单在获取成功后才渲染，避免「空表单闪烁后被覆盖」；
 * - 保存前就地校验，缺项定位到具体字段；
 * - 保存成功后自动跑一次连通性测试，把「保存了但密钥是错的」当场暴露；
 * - 密钥输入框永远为空，打码值只作为标签展示，不会被当成新密钥提交。
 */
export default function ModelSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const query = useModelSettings();
  const saveMutation = useSaveModelSettings();
  const resetMutation = useResetModelSettings();
  const testMutation = useTestModelConnection();

  const [forms, setForms] = useState<Forms | null>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [results, setResults] = useState<Record<ProviderKind, TestConnectionResultDto | null>>({
    llm: null,
    asr: null,
  });
  const [testingKind, setTestingKind] = useState<ProviderKind | null>(null);

  // 每次打开或服务端数据变化都重置表单：关闭时未保存的密钥不能跨次保留。
  useEffect(() => {
    if (open && query.data) {
      setForms(formsFrom(query.data));
      setErrors([]);
      setResults({ llm: null, asr: null });
    }
  }, [open, query.data]);

  const busy = saveMutation.isPending || resetMutation.isPending || testingKind !== null;

  const update = (kind: ProviderKind, patch: Partial<ProviderFormValues>) => {
    setForms((previous) =>
      previous ? { ...previous, [kind]: { ...previous[kind], ...patch } } : previous,
    );
    // 用户改动后清掉该字段的错误，避免「已经改了还红着」。
    setErrors((previous) => previous.filter((item) => !item.field.startsWith(`${kind}.`)));
    // 配置变了，旧的测试结论不再可信。
    setResults((previous) => ({ ...previous, [kind]: null }));
  };

  const runTest = async (
    kind: ProviderKind,
    values: ProviderFormValues,
    source: 'manual' | 'after-save',
  ) => {
    const fieldErrors = validateForm(kind, values);
    if (fieldErrors.length > 0) {
      setErrors(fieldErrors);
      return null;
    }
    setTestingKind(kind);
    try {
      const result = await testMutation.mutateAsync({
        kind,
        ...buildTarget(kind, values),
      });
      setResults((previous) => ({ ...previous, [kind]: result }));
      if (source === 'after-save' && result.status === 'ok') {
        void message.success(`${kind === 'llm' ? '内容整理' : '语音转写'}：${result.message}`);
      }
      return result;
    } catch (error) {
      setResults((previous) => ({ ...previous, [kind]: null }));
      void message.error(getErrorMessage(error));
      return null;
    } finally {
      setTestingKind(null);
    }
  };

  const handleSave = async () => {
    if (!forms || !query.data) {
      return;
    }
    const allErrors = [...validateForm('llm', forms.llm), ...validateForm('asr', forms.asr)];
    if (allErrors.length > 0) {
      setErrors(allErrors);
      void message.warning('还有配置项需要补全，已定位到对应字段');
      return;
    }

    const payload = buildSavePayload(forms, { llm: query.data.llm, asr: query.data.asr });
    if (!payload) {
      void message.info('配置没有变化');
      return;
    }

    try {
      const saved = await saveMutation.mutateAsync(payload);
      setForms(formsFrom(saved));
      setErrors([]);
      void message.success('配置已保存并立即生效，之后新建的任务会使用新配置');

      // 只对「本次改成真实调用」的 provider 自动测一次，演示模式没有可测的东西。
      const realKinds = (Object.keys(payload) as ProviderKind[]).filter(
        (kind) => saved[kind].mode === 'openai-compatible',
      );
      await Promise.all(realKinds.map((kind) => runTest(kind, formsFrom(saved)[kind], 'after-save')));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.details) {
        // 服务端明细的 field 形如 `llm.baseUrl`，直接映射到卡片下方。
        const details = (error.details as Array<{ field?: string; message?: string }>)
          .filter((item) => typeof item.field === 'string' && typeof item.message === 'string')
          .map((item) => ({ field: item.field!, message: item.message! }));
        if (details.length > 0) {
          setErrors(details);
          return;
        }
      }
      void message.error(getErrorMessage(error));
    }
  };

  const handleReset = async () => {
    try {
      const dto = await resetMutation.mutateAsync();
      setForms(formsFrom(dto));
      setErrors([]);
      setResults({ llm: null, asr: null });
      void message.success('已恢复为 apps/server/.env 中的配置');
    } catch (error) {
      void message.error(getErrorMessage(error));
    }
  };

  const executeTest = (kind: ProviderKind) => {
    if (!forms) {
      return;
    }
    void runTest(kind, forms[kind], 'manual');
  };

  const loaded = query.data ?? null;

  return (
    <Modal
      open={open}
      title="模型 API 配置"
      width={760}
      onCancel={busy ? undefined : onClose}
      maskClosable={!busy}
      destroyOnHidden
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="mr-auto"
            danger
            disabled={!loaded?.persisted || busy}
            loading={resetMutation.isPending}
            onClick={() =>
              Modal.confirm({
                title: '恢复为 .env 中的配置？',
                content: '网页里保存的模型配置与密钥都会被清除，apps/server/.env 不受影响。',
                okText: '恢复',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => handleReset(),
              })
            }
          >
            恢复为 .env 配置
          </Button>
          <Button onClick={onClose} disabled={resetMutation.isPending}>
            关闭
          </Button>
          <Button
            type="primary"
            onClick={() => void handleSave()}
            loading={saveMutation.isPending}
            disabled={testingKind !== null || resetMutation.isPending}
          >
            保存并测试连接
          </Button>
        </div>
      }
    >
      {query.isError ? (
        <Alert
          type="error"
          showIcon
          message="读取配置失败"
          description={getErrorMessage(query.error)}
          action={
            <Button size="small" onClick={() => void query.refetch()}>
              重试
            </Button>
          }
        />
      ) : query.isPending || !forms || !loaded ? (
        <div className="flex justify-center py-12">
          <Spin tip="正在读取配置…" />
        </div>
      ) : (
        <div className="space-y-4">
          <Alert
            type="info"
            showIcon
            message="密钥只保存在本机后端"
            description={
              <span>
                填写后点「保存并测试连接」即立即生效，无需重启服务，也不用改{' '}
                <code>apps/server/.env</code>。密钥保存在 <code>data/runtime-settings.json</code>
                （已加入 .gitignore），接口只返回打码后的尾号，不会进入前端代码或日志。
              </span>
            }
          />
          {loaded.persistedError ? (
            <Alert type="warning" showIcon message="网页配置未被使用" description={loaded.persistedError} />
          ) : loaded.persisted && !loaded.persistedError ? (
            <Paragraph type="secondary" className="!mb-0 text-xs">
              当前部分字段来自网页保存的配置；未填写的项继续沿用 <code>.env</code>。
            </Paragraph>
          ) : null}

          <ProviderCard
            kind="llm"
            values={forms.llm}
            presets={LLM_PRESETS}
            savedKeyMasked={loaded.llm.apiKeyMasked}
            savedKeySource={loaded.llm.apiKeySource}
            errors={errors}
            testing={testingKind === 'llm'}
            testResult={results.llm}
            onChange={(patch) => update('llm', patch)}
            onTest={() => executeTest('llm')}
          />
          <ProviderCard
            kind="asr"
            values={forms.asr}
            presets={ASR_PRESETS}
            savedKeyMasked={loaded.asr.apiKeyMasked}
            savedKeySource={loaded.asr.apiKeySource}
            errors={errors}
            testing={testingKind === 'asr'}
            testResult={results.asr}
            onChange={(patch) => update('asr', patch)}
            onTest={() => executeTest('asr')}
          />

          {loaded.llm.issues.length > 0 || loaded.asr.issues.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              message="当前已保存的配置还不能真实调用"
              description={
                <ul className="!mb-0 list-disc pl-4 text-sm">
                  {loaded.llm.issues.map((issue) => (
                    <li key={`llm-${issue}`}>内容整理：{issue}</li>
                  ))}
                  {loaded.asr.issues.map((issue) => (
                    <li key={`asr-${issue}`}>语音转写：{issue}</li>
                  ))}
                </ul>
              }
            />
          ) : null}

          <Text type="secondary" className="text-xs">
            提示：模型名与服务能力以供应商当期文档为准；内容整理需要模型支持 JSON 输出。
          </Text>
        </div>
      )}
    </Modal>
  );
}

/** 与保存共用同一份载荷构造，保证「测的就是接下来要保存的那份」。 */
function buildTarget(kind: ProviderKind, values: ProviderFormValues): UpdateTargetSettingsInput {
  return toUpdatePayload(kind, values);
}
