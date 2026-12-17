import { createPrismaClient } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';

const prisma = await createPrismaClient();

try {
  const result = await seedDatabase(prisma);
  process.stdout.write(
    result.removed
      ? `已移除演示数据：${result.recordingId}\n`
      : '没有找到演示数据，无需清理（新库首次使用即为空列表）\n',
  );
} finally {
  await prisma.$disconnect();
}