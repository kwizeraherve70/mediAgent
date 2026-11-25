import type { Prisma, PrismaClient } from '@mediagent/db';

/**
 * Tenant-scoped queries: every function takes the hospitalId it may touch (Invariant 4).
 * The hospitalId always comes from `req.tenant`, never from the request body.
 */
export function createHospitalsRepo(prisma: PrismaClient) {
  return {
    findById: (hospitalId: string) => prisma.hospital.findUnique({ where: { id: hospitalId } }),

    /** The active hospital a Vapi phone number belongs to. */
    findByVapiNumber: (vapiPhoneNumberId: string) =>
      prisma.hospital.findFirst({ where: { vapiPhoneNumberId, isActive: true } }),

    /** The active hospital a WhatsApp number (Meta phone number id) belongs to. */
    findByWhatsAppNumber: (phoneNumberId: string) =>
      prisma.hospital.findFirst({
        where: { whatsappPhoneNumberId: phoneNumberId, isActive: true },
      }),

    findActiveBySlug: (slug: string) =>
      prisma.hospital.findFirst({ where: { slug, isActive: true } }),

    update: (hospitalId: string, data: Prisma.HospitalUpdateInput) =>
      prisma.hospital.update({ where: { id: hospitalId }, data }),

    listOperatingHours: (hospitalId: string) =>
      prisma.operatingHours.findMany({ where: { hospitalId }, orderBy: { weekday: 'asc' } }),

    replaceOperatingHours: (
      hospitalId: string,
      days: { weekday: number; openMinute: number; closeMinute: number }[],
    ) =>
      prisma.$transaction([
        prisma.operatingHours.deleteMany({ where: { hospitalId } }),
        prisma.operatingHours.createMany({ data: days.map((d) => ({ hospitalId, ...d })) }),
      ]),

    listHolidays: (hospitalId: string, from: Date) =>
      prisma.holiday.findMany({
        where: { hospitalId, date: { gte: from } },
        orderBy: { date: 'asc' },
      }),

    countActiveAppointmentsBetween: (hospitalId: string, start: Date, end: Date, now: Date) =>
      prisma.appointment.count({
        where: {
          hospitalId,
          startsAt: { gte: start, lt: end },
          OR: [
            { status: { in: ['PENDING', 'CONFIRMED'] } },
            { status: 'HELD', holdExpiresAt: { gt: now } },
          ],
        },
      }),

    createHoliday: (hospitalId: string, date: Date, name: string) =>
      prisma.holiday.create({ data: { hospitalId, date, name } }),

    /** Returns the number of rows deleted (0 when the holiday isn't in this hospital). */
    async deleteHoliday(hospitalId: string, holidayId: string): Promise<number> {
      const { count } = await prisma.holiday.deleteMany({ where: { id: holidayId, hospitalId } });
      return count;
    },

    findBookingPolicy: (hospitalId: string) =>
      prisma.bookingPolicy.findUnique({ where: { hospitalId } }),

    upsertBookingPolicy: (
      hospitalId: string,
      data: { horizonDays: number; cancelCutoffMinutes: number; holdMinutes: number },
    ) =>
      prisma.bookingPolicy.upsert({
        where: { hospitalId },
        update: data,
        create: { hospitalId, ...data },
      }),
  };
}

export type HospitalsRepo = ReturnType<typeof createHospitalsRepo>;
