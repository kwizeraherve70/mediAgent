import type { Prisma, PrismaClient, StaffRole } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

/** Staff membership queries, always scoped by hospitalId. Accepts a transaction client. */
export function createStaffRepo(db: Db) {
  return {
    listMembers: (hospitalId: string) =>
      db.membership.findMany({
        where: { hospitalId },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              isActive: true,
              passwordHash: true,
              doctorProfiles: { where: { hospitalId }, select: { id: true } },
            },
          },
        },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      }),

    findMember: (hospitalId: string, userId: string) =>
      db.membership.findUnique({
        where: { userId_hospitalId: { userId, hospitalId } },
        include: { user: true },
      }),

    countActiveAdmins: (hospitalId: string) =>
      db.membership.count({
        where: { hospitalId, role: 'HOSPITAL_ADMIN', isActive: true, user: { isActive: true } },
      }),

    updateMember: (
      hospitalId: string,
      userId: string,
      data: { role?: StaffRole; isActive?: boolean },
    ) => db.membership.update({ where: { userId_hospitalId: { userId, hospitalId } }, data }),

    findUserByEmail: (email: string) => db.user.findUnique({ where: { email } }),

    createUser: (data: { email: string; fullName: string; phone?: string | null }) =>
      db.user.create({ data }),

    createMembership: (hospitalId: string, userId: string, role: StaffRole) =>
      db.membership.create({ data: { hospitalId, userId, role } }),

    findHospital: (hospitalId: string) =>
      db.hospital.findUniqueOrThrow({ where: { id: hospitalId }, select: { name: true } }),

    invalidateInvitations: (userId: string, at: Date) =>
      db.userToken.updateMany({
        where: { userId, type: 'INVITATION', usedAt: null },
        data: { usedAt: at },
      }),

    createInvitation: (userId: string, tokenHash: string, expiresAt: Date) =>
      db.userToken.create({ data: { userId, type: 'INVITATION', tokenHash, expiresAt } }),
  };
}

export type StaffRepo = ReturnType<typeof createStaffRepo>;
