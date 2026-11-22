import type { Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

const doctorInclude = {
  user: { select: { id: true, fullName: true, email: true, isActive: true, passwordHash: true } },
  department: { select: { id: true, name: true } },
} as const;

/** Doctor queries. Every query filters by hospitalId (Invariant 4). Accepts a transaction client. */
export function createDoctorsRepo(db: Db) {
  return {
    list: (hospitalId: string, filter: { departmentId?: string | undefined }) =>
      db.doctor.findMany({
        where: { hospitalId, ...(filter.departmentId && { departmentId: filter.departmentId }) },
        include: doctorInclude,
        orderBy: { user: { fullName: 'asc' } },
      }),

    findById: (hospitalId: string, id: string) =>
      db.doctor.findFirst({ where: { id, hospitalId }, include: doctorInclude }),

    findByUser: (hospitalId: string, userId: string) =>
      db.doctor.findUnique({ where: { hospitalId_userId: { hospitalId, userId } } }),

    create: (data: Prisma.DoctorUncheckedCreateInput) =>
      db.doctor.create({ data, include: doctorInclude }),

    update: (hospitalId: string, id: string, data: Prisma.DoctorUncheckedUpdateManyInput) =>
      db.doctor.updateMany({ where: { id, hospitalId }, data }),

    findActiveDepartment: (hospitalId: string, id: string) =>
      db.department.findFirst({ where: { id, hospitalId, isActive: true }, select: { id: true } }),

    getSchedule: async (hospitalId: string, doctorId: string) => {
      const order = [{ weekday: 'asc' as const }, { startMinute: 'asc' as const }];
      const select = { weekday: true, startMinute: true, endMinute: true } as const;
      const [workingHours, breaks] = await Promise.all([
        db.workingHours.findMany({ where: { hospitalId, doctorId }, orderBy: order, select }),
        db.scheduleBreak.findMany({ where: { hospitalId, doctorId }, orderBy: order, select }),
      ]);
      return { workingHours, breaks };
    },

    replaceSchedule: async (
      hospitalId: string,
      doctorId: string,
      schedule: {
        workingHours: { weekday: number; startMinute: number; endMinute: number }[];
        breaks: { weekday: number; startMinute: number; endMinute: number }[];
      },
    ) => {
      await db.workingHours.deleteMany({ where: { hospitalId, doctorId } });
      await db.scheduleBreak.deleteMany({ where: { hospitalId, doctorId } });
      await db.workingHours.createMany({
        data: schedule.workingHours.map((r) => ({ hospitalId, doctorId, ...r })),
      });
      await db.scheduleBreak.createMany({
        data: schedule.breaks.map((r) => ({ hospitalId, doctorId, ...r })),
      });
    },

    listTimeBlocks: (hospitalId: string, doctorId: string, endingAfter: Date) =>
      db.timeBlock.findMany({
        where: { hospitalId, doctorId, endsAt: { gt: endingAfter } },
        orderBy: { startsAt: 'asc' },
        take: 200,
      }),

    createTimeBlock: (data: Prisma.TimeBlockUncheckedCreateInput) => db.timeBlock.create({ data }),

    /** Active appointments (excluding expired holds) that overlap a period. */
    activeAppointmentsBetween: (
      hospitalId: string,
      doctorId: string,
      start: Date,
      end: Date,
      now: Date,
    ) =>
      db.appointment.findMany({
        where: {
          hospitalId,
          doctorId,
          startsAt: { lt: end },
          endsAt: { gt: start },
          OR: [
            { status: { in: ['PENDING', 'CONFIRMED'] } },
            { status: 'HELD', holdExpiresAt: { gt: now } },
          ],
        },
        select: { id: true, startsAt: true },
        orderBy: { startsAt: 'asc' },
      }),

    lockDoctor: (doctorId: string) =>
      db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`doctor:${doctorId}`}, 0))`,

    async deleteTimeBlock(hospitalId: string, doctorId: string, id: string): Promise<number> {
      const { count } = await db.timeBlock.deleteMany({ where: { id, doctorId, hospitalId } });
      return count;
    },
  };
}

export type DoctorsRepo = ReturnType<typeof createDoctorsRepo>;
