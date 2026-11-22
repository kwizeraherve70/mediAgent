import type { Prisma, PrismaClient } from '@mediagent/db';

export function createDepartmentsRepo(prisma: PrismaClient) {
  const withCount = { _count: { select: { doctors: true } } } as const;
  return {
    list: (hospitalId: string, includeInactive: boolean) =>
      prisma.department.findMany({
        where: { hospitalId, ...(!includeInactive && { isActive: true }) },
        include: withCount,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),

    findById: (hospitalId: string, id: string) =>
      prisma.department.findFirst({ where: { id, hospitalId }, include: withCount }),

    create: (hospitalId: string, data: Omit<Prisma.DepartmentUncheckedCreateInput, 'hospitalId'>) =>
      prisma.department.create({ data: { ...data, hospitalId }, include: withCount }),

    /** Scoped update: the where clause includes hospitalId so a foreign id updates nothing. */
    async update(hospitalId: string, id: string, data: Prisma.DepartmentUpdateManyMutationInput) {
      const { count } = await prisma.department.updateMany({ where: { id, hospitalId }, data });
      return count;
    },
  };
}

export type DepartmentsRepo = ReturnType<typeof createDepartmentsRepo>;
