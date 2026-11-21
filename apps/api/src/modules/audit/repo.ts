import type { Prisma, PrismaClient } from '@mediagent/db';

export function createAuditRepo(prisma: PrismaClient) {
  return {
    insert: (data: Prisma.AuditLogUncheckedCreateInput) => prisma.auditLog.create({ data }),
  };
}
