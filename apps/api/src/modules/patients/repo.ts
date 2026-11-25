import type { Prisma, PrismaClient } from '@mediagent/db';

import { recordConsent } from './consent';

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

    /**
     * The patient a WhatsApp sender is at this hospital. By number (the identity): one record with
     * that phone → it (opt-in recorded, notifications switched to WhatsApp, BSUID remembered);
     * none → a new record keyed by the number; several (a shared family phone) → ambiguous. A
     * sender known only by BSUID (a WhatsApp username, no visible number) is found only if
     * reception linked that BSUID to one patient before; otherwise ambiguous, never created.
     * Serialised per sender, so two first messages at once create one record.
     */
    resolveWhatsAppSender: (
      hospitalId: string,
      sender: { phone: string | null; userId: string | null },
      options: { locale: Prisma.PatientCreateInput['locale']; at: Date },
    ) =>
      prisma.$transaction(async (tx) => {
        const key = sender.phone ?? sender.userId ?? '';
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa:${hospitalId}:${key}`}))`;
        const where = sender.phone
          ? { hospitalId, phoneE164: sender.phone }
          : { hospitalId, whatsappUserId: sender.userId ?? '-' };
        const matches = await tx.patient.findMany({
          where,
          select: { id: true, whatsappOptInAt: true, whatsappUserId: true },
          take: 2,
        });
        if (matches.length > 1) return { patientId: null, created: false, ambiguous: true };
        const [match] = matches;
        if (match) {
          const learnUserId = sender.userId && match.whatsappUserId !== sender.userId;
          if (!match.whatsappOptInAt || learnUserId) {
            await tx.patient.updateMany({
              where: { id: match.id, hospitalId },
              data: {
                ...(!match.whatsappOptInAt && {
                  whatsappOptInAt: options.at,
                  preferredChannel: 'WHATSAPP' as const,
                }),
                ...(learnUserId && { whatsappUserId: sender.userId }),
              },
            });
          }
          return { patientId: match.id, created: false, ambiguous: false };
        }
        if (!sender.phone) return { patientId: null, created: false, ambiguous: true };
        const created = await tx.patient.create({
          data: {
            hospitalId,
            phoneE164: sender.phone,
            whatsappUserId: sender.userId,
            locale: options.locale,
            preferredChannel: 'WHATSAPP',
            whatsappOptInAt: options.at,
          },
        });
        return { patientId: created.id, created: true, ambiguous: false };
      }),

    recordConsent: (input: Parameters<typeof recordConsent>[1]) => recordConsent(prisma, input),

    /** Patients with this phone at the hospital (at most `limit`). */
    findByPhone: (hospitalId: string, phoneE164: string, limit = 2) =>
      prisma.patient.findMany({
        where: { hospitalId, phoneE164 },
        select: { id: true, fullName: true },
        take: limit,
      }),

    /** Scoped update: a foreign id updates nothing. */
    update: async (hospitalId: string, id: string, data: Prisma.PatientUpdateManyMutationInput) =>
      (await prisma.patient.updateMany({ where: { id, hospitalId }, data })).count,
  };
}

export type PatientsRepo = ReturnType<typeof createPatientsRepo>;
