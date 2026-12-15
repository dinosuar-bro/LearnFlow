import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../config/env.js';

/** 仓储工厂同时接受普通客户端与事务客户端，便于把多条写入放进同一事务。 */
export type DbClient = PrismaClient | Prisma.TransactionClient;

/** better-sqlite3 不会自动创建目录；首次启动时补齐 data/ 等父目录。 */
function ensureDatabaseDirectory(databaseUrl: string): void {
  if (!databaseUrl.startsWith('file:')) {
    return;
  }

  const raw = databaseUrl.slice('file:'.length);
  if (raw === ':memory:' || raw.startsWith('//')) {
    return;
  }

  mkdirSync(path.dirname(raw), { recursive: true });
}

/**
 * 创建 Prisma 客户端并开启 SQLite 外键约束。
 * better-sqlite3 默认 `foreign_keys=OFF`，Prisma 7 的驱动适配器不会自动开启；
 * 不开启时迁移里的 ON DELETE CASCADE / SET NULL 不会生效。
 */
export async function createPrismaClient(
  databaseUrl: string = env.databaseUrl,
): Promise<PrismaClient> {
  ensureDatabaseDirectory(databaseUrl);
  const adapter = new PrismaBetterSqlite3({ url: databaseUrl });
  const client = new PrismaClient({ adapter });
  await client.$executeRawUnsafe('PRAGMA foreign_keys = ON');
  return client;
}
