import { createPrismaClient } from './client.js';

/** 进程级单例；仅供应用入口、路由与 service 使用，测试请用 createPrismaClient 自建连接。 */
export const prisma = await createPrismaClient();
