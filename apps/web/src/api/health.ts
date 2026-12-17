import type { HealthDto } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

/** 读取服务端实际使用的 provider 模式，用于提示「演示模式」。 */
export function fetchHealth(): Promise<HealthDto> {
  return apiRequest<HealthDto>('/health');
}
