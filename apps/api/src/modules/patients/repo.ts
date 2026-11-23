import type { Prisma, PrismaClient } from '@mediagent/db';

/** Patient queries. Every query filters by hospitalId (Invariant 4). */
export function createPatientsRepo(prisma: PrismaClient) {
  return {
    search: (hospitalId: string, q: string | undefined, limit: number) => {
      const digits = q?.replace(/[\s()-]/g, '') ?? '';
      const looksLikePhone = /^\+?\d{3,}$/.test(digits);
      const looksLikeEmail = q?.includes('@') ?? false;
      const where: Prisma.PatientWhereInput = {
        hospitalId,
        ...(q && {
          OR: looksLikePhone
            ? [{ phoneE164: { contains: digits.replace(/^\+/, '') } }]
            : looksLikeEmail
              ? [{ email: { contains: q.toLowerCase() } }]
              : [
                  { fullName: { contains: q, mode: 'insensitive' } },
                  { hospitalPatientId: { equals: q, mode: 'insensitive' } },
                  { email: { startsWith: q.toLowerCase() } },
                ],
        }),
      };
      return prisma.patient.findMany({
        where,
        orderBy: q ? [{ fullName: 'asc' }] : [{ createdAt: 'desc' }],
        take: limit,
      });
    },

    findById: (hospitalId: string, id: string) =>
      prisma.patient.findFirst({ where: { id, hospitalId } }),

    findByEmail: (hospitalId: string, email: string) =>
      prisma.patient.findUnique({ where: { hospitalId_email: { hospitalId, email } } }),

    findByHospitalPatientId: (hospitalId: string, hospitalPatientId: string) =>
      prisma.patient.findUnique({
        where: { hospitalId_hospitalPatientId: { hospitalId, hospitalPatientId } },
      }),

    create: (data: Prisma.PatientUncheckedCreateInput) => prisma.patient.create({ data }),

    /** Scoped update: a foreign id updates nothing. */
    update: async (hospitalId: string, id: string, data: Prisma.PatientUpdateManyMutationInput) =>
      (await prisma.patient.updateMany({ where: { id, hospitalId }, data })).count,
  };
}

export type PatientsRepo = ReturnType<typeof createPatientsRepo>;
