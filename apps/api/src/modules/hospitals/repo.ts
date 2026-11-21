import type { PrismaClient } from '@mediagent/db';

/**
 * Tenant-scoped queries: every function takes the hospitalId it is allowed to read (Invariant 4).
 * The hospitalId always comes from `req.tenant`, never from the request body.
 */
export function createHospitalsRepo(prisma: PrismaClient) {
  return {
    findById: (hospitalId: string) => prisma.hospital.findUnique({ where: { id: hospitalId } }),

    findActiveBySlug: (slug: string) =>
      prisma.hospital.findFirst({ where: { slug, isActive: true } }),

    listMembers: (hospitalId: string) =>
      prisma.membership.findMany({
        where: { hospitalId },
        include: { user: { select: { id: true, fullName: true, email: true, isActive: true } } },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      }),
  };
}

export type HospitalsRepo = ReturnType<typeof createHospitalsRepo>;
