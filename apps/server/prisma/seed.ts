import { createPrismaClient } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { env } from '../src/config/env.js';

const prisma = await createPrismaClient();

try {
  const result = await seedDatabase(prisma);
  process.stdout.write(
    result.seeded
      ? `演示数据已写入：${result.recordingId}\n演示音频：${env.uploadDir}\n`
      : result.repairedAudio
        ? `演示数据已存在，已修正演示音频记录：${result.recordingId}\n演示音频：${env.uploadDir}\n`
        : `演示数据已存在，跳过重复写入（演示音频已就位）：${result.recordingId}\n`,
  );
} finally {
  await prisma.$disconnect();
}
