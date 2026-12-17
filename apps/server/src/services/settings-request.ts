import {
  PROVIDER_KINDS,
  SETTINGS_LIMITS,
  type ProviderKind,
  type TestConnectionInput,
  type UpdateModelSettingsInput,
  type UpdateTargetSettingsInput,
} from '@learnflow/shared';
import { AppError } from '../lib/app-error.js';

/**
 * 配置接口的请求体校验。
 *
 * 只做「结构与类型」校验：字段是否够用、值是否合法由 settings service 统一判断，
 * 避免路由层和业务层各写一套规则。
 */

function invalid(message: string, field?: string): AppError {
  return new AppError(
    'VALIDATION_ERROR',
    message,
    field ? { details: [{ field, message }] } : {},
  );
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('请求体必须是 JSON 对象');
  }
  return value as Record<string, unknown>;
}

function readString(value: unknown, field: string, maxLength: number): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw invalid(`${field} 必须是字符串`, field);
  }
  if (value.length > maxLength) {
    throw invalid(`${field} 不能超过 ${maxLength} 个字符`, field);
  }
  return value;
}

function readTarget(value: unknown, kind: ProviderKind): UpdateTargetSettingsInput {
  const record = asObject(value);
  const mode = record.mode;
  if (mode !== 'mock' && mode !== 'openai-compatible' && mode !== 'keep') {
    throw invalid('mode 必须是 mock / openai-compatible / keep', `${kind}.mode`);
  }

  const target: UpdateTargetSettingsInput = {
    mode,
    baseUrl: readString(record.baseUrl, `${kind}.baseUrl`, SETTINGS_LIMITS.baseUrl),
    model: readString(record.model, `${kind}.model`, SETTINGS_LIMITS.model),
  };

  // 密钥三态：缺省 = 沿用；null = 沿用（前端明确「未修改」）；空串 = 清除。
  if (record.apiKey === null) {
    return { ...target, apiKey: null };
  }
  if (record.apiKey !== undefined) {
    target.apiKey = readString(record.apiKey, `${kind}.apiKey`, SETTINGS_LIMITS.apiKey);
  }
  return target;
}

export function parseUpdateSettingsRequest(body: unknown): UpdateModelSettingsInput {
  const record = asObject(body);
  if (record.llm === undefined && record.asr === undefined) {
    throw invalid('请求体至少包含 llm 或 asr 之一');
  }
  return {
    ...(record.llm !== undefined ? { llm: readTarget(record.llm, 'llm') } : {}),
    ...(record.asr !== undefined ? { asr: readTarget(record.asr, 'asr') } : {}),
  };
}

export function parseTestConnectionRequest(body: unknown): TestConnectionInput {
  const record = asObject(body);
  const kind = record.kind;
  if (typeof kind !== 'string' || !(PROVIDER_KINDS as readonly string[]).includes(kind)) {
    throw invalid('kind 必须是 llm 或 asr', 'kind');
  }
  return { kind: kind as ProviderKind, ...readTarget(record, kind as ProviderKind) };
}