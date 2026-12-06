import { Router } from 'express';
import type { ApiSuccess, HealthDto } from '@learnflow/shared';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const body: ApiSuccess<HealthDto> = { data: { status: 'ok' } };
  res.status(200).json(body);
});
