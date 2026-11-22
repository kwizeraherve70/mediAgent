import type { Prisma, PrismaClient } from '@mediagent/db';

/** Patient queries. Every query filters by hospitalId (Invariant 4). */
export function createPatientsRepo(prisma: PrismaClient) {
  return {
    search: (hospitalId: string, q: string | undefined, limit: number) => {
      const digits = q?.replace(/[\s()-]/g, '') ?? '';
      const looksLikePhone = /^\+?\d{3,}$/.test(digits);
      const where: Prisma.PatientWhereInput = {
        hospitalId,
        ...(q && {
          OR: looksLikePhone
            ? [{ phoneE164: { contains: digits.replace(/^\+/, '') } }]
            : [
                { fullName: { contains: q, mode: 'insensitive' } },
                { hospitalPatientId: { equals: q, mode: 'insensitive' } },
                { email: { equals: q.toLowerCase() } },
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

    findByPhone: (hospitalId: string, phoneE164: string) =>
      prisma.patient.findUnique({ where: { hospitalId_phoneE164: { hospitalId, phoneE164 } } }),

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
