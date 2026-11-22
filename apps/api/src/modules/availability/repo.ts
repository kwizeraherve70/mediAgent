import type { Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

/** Loads everything the availability engine needs. Accepts a transaction client so booking can
 *  recompute availability inside its locked transaction. Every query is scoped by hospitalId. */
export function createAvailabilityRepo(db: Db) {
  return {
    findDoctor: (hospitalId: string, doctorId: string) =>
      db.doctor.findFirst({
        where: { id: doctorId, hospitalId },
        include: {
          user: { select: { fullName: true, isActive: true } },
          workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
          breaks: { select: { weekday: true, startMinute: true, endMinute: true } },
          hospital: { select: { timezone: true, isActive: true, bookingPolicy: true } },
        },
      }),

    listDepartmentDoctorIds: async (hospitalId: string, departmentId: string) =>
      (
        await db.doctor.findMany({
          where: { hospitalId, departmentId, isBookable: true, department: { isActive: true } },
          select: { id: true },
        })
      ).map((d) => d.id),

    findDepartment: (hospitalId: string, departmentId: string) =>
      db.department.findFirst({ where: { id: departmentId, hospitalId }, select: { id: true } }),

    holidays: async (hospitalId: string, from: string, to: string) =>
      (
        await db.holiday.findMany({
          where: {
            hospitalId,
            date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
          },
          select: { date: true },
        })
      ).map((h) => h.date.toISOString().slice(0, 10)),

    timeBlocks: (hospitalId: string, doctorId: string, start: Date, end: Date) =>
      db.timeBlock.findMany({
        where: { hospitalId, doctorId, startsAt: { lt: end }, endsAt: { gt: start } },
        select: { startsAt: true, endsAt: true },
      }),

    /** Active appointments in the window: PENDING/CONFIRMED, plus holds that haven't expired. */
    activeAppointments: (
      hospitalId: string,
      doctorId: string,
      start: Date,
      end: Date,
      now: Date,
      excludeId?: string,
    ) =>
      db.appointment.findMany({
        where: {
          hospitalId,
          doctorId,
          startsAt: { lt: end },
          endsAt: { gt: start },
          ...(excludeId && { id: { not: excludeId } }),
          OR: [
            { status: { in: ['PENDING', 'CONFIRMED'] } },
            { status: 'HELD', holdExpiresAt: { gt: now } },
          ],
        },
        select: { startsAt: true, endsAt: true },
      }),
  };
}

export type AvailabilityRepo = ReturnType<typeof createAvailabilityRepo>;
