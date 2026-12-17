import type {
  ModelSettingsDto,
  TestConnectionInput,
  TestConnectionResultDto,
  UpdateModelSettingsInput,
} from '@learnflow/shared';
import { apiRequest } from '../lib/http';

/** 读取当前生效的模型配置（密钥为打码值）。 */
export function fetchModelSettings(): Promise<ModelSettingsDto> {
  return apiRequest<ModelSettingsDto>('/settings');
}

/** 保存模型配置；只提交改动过的字段与密钥。 */
export function saveModelSettings(input: UpdateModelSettingsInput): Promise<ModelSettingsDto> {
  return apiRequest<ModelSettingsDto>('/settings', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

/** 清除网页保存的配置，回退到 apps/server/.env。 */
export function resetModelSettings(): Promise<ModelSettingsDto> {
  return apiRequest<ModelSettingsDto>('/settings', { method: 'DELETE' });
}

/** 用「待保存」的配置真调一次供应商，只验证不改配置。 */
export function testModelConnection(
  input: TestConnectionInput,
): Promise<TestConnectionResultDto> {
  return apiRequest<TestConnectionResultDto>('/settings/test', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}