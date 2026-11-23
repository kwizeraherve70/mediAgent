import type { AppointmentStatus, Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

export const appointmentInclude = {
  doctor: {
    select: {
      userId: true,
      requiresApproval: true,
      user: { select: { fullName: true } },
      department: { select: { name: true } },
    },
  },
  patient: { select: { fullName: true, email: true, phoneE164: true } },
} as const;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

/** Appointment queries, always scoped by hospitalId. Accepts a transaction client. */
export function createAppointmentsRepo(db: Db) {
  return {
    /**
     * Serialises bookings per doctor for the rest of the transaction, so the daily-cap check and the
     * insert happen atomically. Overlap protection does not depend on this lock — the exclusion
     * constraint enforces it regardless.
     */
    lockDoctor: (doctorId: string) =>
      db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`doctor:${doctorId}`}, 0))`,

    findById: (hospitalId: string, id: string) =>
      db.appointment.findFirst({ where: { id, hospitalId }, include: appointmentInclude }),

    findByIdempotencyKey: (hospitalId: string, idempotencyKey: string) =>
      db.appointment.findUnique({
        where: { hospitalId_idempotencyKey: { hospitalId, idempotencyKey } },
        include: appointmentInclude,
      }),

    findPatient: (hospitalId: string, patientId: string) =>
      db.patient.findFirst({ where: { id: patientId, hospitalId } }),

    findDoctor: (hospitalId: string, doctorId: string) =>
      db.doctor.findFirst({ where: { id: doctorId, hospitalId } }),

    findBookingPolicy: (hospitalId: string) =>
      db.bookingPolicy.findUnique({ where: { hospitalId } }),

    deleteExpiredHoldsForDoctor: (doctorId: string, now: Date) =>
      db.appointment.deleteMany({
        where: { doctorId, status: 'HELD', holdExpiresAt: { lte: now } },
      }),

    /** A patient keeps at most one hold per hospital: a new hold replaces the previous one. */
    deletePatientHolds: (hospitalId: string, patientId: string) =>
      db.appointment.deleteMany({ where: { hospitalId, patientId, status: 'HELD' } }),

    create: (data: Prisma.AppointmentUncheckedCreateInput) =>
      db.appointment.create({ data, include: appointmentInclude }),

    /** Compare-and-set: changes status only if it is still `from` (and, for holds, unexpired). */
    async transition(
      hospitalId: string,
      id: string,
      from: AppointmentStatus,
      data: Prisma.AppointmentUncheckedUpdateManyInput,
      now: Date,
    ): Promise<boolean> {
      const { count } = await db.appointment.updateMany({
        where: {
          id,
          hospitalId,
          status: from,
          ...(from === 'HELD' && { holdExpiresAt: { gt: now } }),
        },
        data,
      });
      return count === 1;
    },

    deleteHold: (hospitalId: string, id: string) =>
      db.appointment.deleteMany({ where: { id, hospitalId, status: 'HELD' } }),

    addEvent: (data: Prisma.AppointmentEventUncheckedCreateInput) =>
      db.appointmentEvent.create({ data }),

    list: (where: Prisma.AppointmentWhereInput) =>
      db.appointment.findMany({
        where,
        include: appointmentInclude,
        orderBy: { startsAt: 'asc' },
        take: 500,
      }),

    findDoctorByUser: (hospitalId: string, userId: string) =>
      db.doctor.findUnique({
        where: { hospitalId_userId: { hospitalId, userId } },
        select: { id: true },
      }),
  };
}

export type AppointmentsRepo = ReturnType<typeof createAppointmentsRepo>;
