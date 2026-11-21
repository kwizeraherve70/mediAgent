import { createPrismaClient, type PrismaClient } from '@mediagent/db';

export type { PrismaClient };

export function createDatabase(databaseUrl: string): PrismaClient {
  return createPrismaClient(databaseUrl);
}

export async function pingDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
