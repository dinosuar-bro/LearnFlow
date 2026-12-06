import { createPrismaClient } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';

const prisma = await createPrismaClient();

try {
  const result = await seedDatabase(prisma);
  process.stdout.write(
    result.seeded ? `演示数据已写入：${result.recordingId}\n` : '演示数据已存在，跳过重复写入\n',
  );
} finally {
  await prisma.$disconnect();
}
