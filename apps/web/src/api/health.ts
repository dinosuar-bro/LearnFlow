import type { HealthDto } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchHealth(): Promise<HealthDto> {
  return apiRequest<HealthDto>('/health');
}
