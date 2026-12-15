import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

loadEnv({ quiet: true });

// Prisma CLI 与 apps/server/src/config/env.ts 使用同一个基准目录（apps/server）；
// 相对 file: 路径在这里解析，避免不同命令的工作目录造成两套数据库。
const databaseUrl = process.env.DATABASE_URL ?? 'file:../../data/learnflow.db';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: databaseUrl,
  },
});
