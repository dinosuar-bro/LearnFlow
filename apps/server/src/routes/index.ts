import { Router } from 'express';
import { healthRouter } from './health.routes.js';

/** `/api/v1` 下的路由注册入口；功能分支只在这里追加一行。 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
