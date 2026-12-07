import { Router } from 'express';
import type { ApiSuccess, HealthDto } from '@learnflow/shared';

export function createHealthRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const body: ApiSuccess<HealthDto> = { data: { status: 'ok' } };
    res.status(200).json(body);
  });

  return router;
}