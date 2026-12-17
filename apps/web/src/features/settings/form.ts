import type {
  ProviderKind,
  ProviderSettingsDto,
  UpdateModelSettingsInput,
  UpdateTargetSettingsInput,
} from '@learnflow/shared';

/**
 * 表单状态与接口载荷之间的转换。
 *
 * 密钥的处理是本文件最重要的约束：
 * - 从不用服务端返回的「打码值」回填输入框（否则会把星号当成密钥保存）；
 * - 输入框为空 = 沿用已保存的密钥，提交时省略该字段；
 * - 只有用户真正输入了新内容才提交 apiKey。
 */

export interface ProviderFormValues {
  mode: 'mock' | 'openai-compatible';
  baseUrl: string;
  model: string;
  /** 用户本次输入的新密钥；空串表示「不修改」。 */
  apiKey: string;
  /** 用已保存的密钥做一次连通性测试时，提交这个占位符告诉后端「沿用已保存密钥」。 */
  useSavedKey: boolean;
}

export function toFormValues(dto: ProviderSettingsDto): ProviderFormValues {
  return {
    mode: dto.mode,
    baseUrl: dto.baseUrl,
    model: dto.model,
    apiKey: '',
    useSavedKey: false,
  };
}

export interface FieldError {
  field: string;
  message: string;
}

/** 保存前就地校验；与服务端规则保持一致，但目的是「不用等一次往返」。 */
export function validateForm(kind: ProviderKind, values: ProviderFormValues): FieldError[] {
  if (values.mode === 'mock') {
    return [];
  }

  const errors: FieldError[] = [];
  const baseUrl = values.baseUrl.trim();
  if (!baseUrl) {
    errors.push({ field: `${kind}.baseUrl`, message: '请填写接口地址' });
  } else if (!/^https?:\/\//u.test(baseUrl)) {
    errors.push({ field: `${kind}.baseUrl`, message: '接口地址需以 http:// 或 https:// 开头' });
  } else {
    try {
      new URL(baseUrl);
    } catch {
      errors.push({ field: `${kind}.baseUrl`, message: '接口地址格式不正确' });
    }
  }

  if (!values.model.trim()) {
    errors.push({ field: `${kind}.model`, message: '请填写模型名称' });
  }

  const apiKey = values.apiKey.trim();
  if (apiKey && /\s/u.test(apiKey)) {
    errors.push({ field: `${kind}.apiKey`, message: '密钥里不应有空格或换行' });
  } else if (apiKey && apiKey.length < 8) {
    errors.push({ field: `${kind}.apiKey`, message: '密钥看起来不完整，请确认已粘贴完整' });
  } else if (!apiKey && !values.useSavedKey) {
    errors.push({ field: `${kind}.apiKey`, message: '请粘贴 API 密钥' });
  }

  return errors;
}

/** 生成提交载荷；`apiKey` 只在用户输入了新密钥时出现。 */
export function toUpdatePayload(
  kind: ProviderKind,
  values: ProviderFormValues,
): UpdateTargetSettingsInput {
  const apiKey = values.apiKey.trim();
  return {
    mode: values.mode,
    baseUrl: values.baseUrl.trim(),
    model: values.model.trim(),
    ...(apiKey ? { apiKey } : values.useSavedKey ? { apiKey: null } : {}),
  };
}

function isDirty(current: ProviderSettingsDto, values: ProviderFormValues): boolean {
  return (
    current.mode !== values.mode ||
    current.baseUrl !== values.baseUrl.trim() ||
    current.model !== values.model.trim() ||
    // 有输入就算脏；即便内容恰好等于旧密钥，也只是多一次保存。
    values.apiKey.trim().length > 0
  );
}

/** 只提交改动过的 provider，避免把未改动的密钥原样回传。 */
export function buildSavePayload(
  forms: Record<ProviderKind, ProviderFormValues>,
  current: Record<ProviderKind, ProviderSettingsDto>,
): UpdateModelSettingsInput | null {
  const payload: UpdateModelSettingsInput = {};
  let changed = false;
  for (const kind of ['llm', 'asr'] as const) {
    if (isDirty(current[kind], forms[kind])) {
      payload[kind] = toUpdatePayload(kind, forms[kind]);
      changed = true;
    }
  }
  return changed ? payload : null;
}

export const KEY_PLACEHOLDER_SAVED = '已保存，留空表示不修改';

/** 密钥来源的中文说明：界面要区分「网页保存的」和「.env 里的」。 */
export function keySourceLabel(source: ProviderSettingsDto['apiKeySource']): string | null {
  if (source === 'settings') {
    return '网页保存';
  }
  if (source === 'env') {
    return '来自 .env';
  }
  return null;
}