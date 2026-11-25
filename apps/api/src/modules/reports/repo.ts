import { Prisma, type PrismaClient } from '@mediagent/db';

/** Statuses of an appointment that took (or will take) a doctor's time. */
const BOOKED = ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] as const;
/** Tools whose success means the assistant changed a booking by itself. */
const RESOLVING_TOOLS = ['confirmBooking', 'rescheduleAppointment', 'cancelAppointment'];

export interface Window {
  hospitalId: string;
  /** UTC instants: [start, end). */
  start: Date;
  end: Date;
  timeZone: string;
}

/** Report queries. Every one filters by hospital (Invariant 4). */
export function createReportsRepo(db: PrismaClient) {
  return {
    bookingsByChannel: ({ hospitalId, start, end }: Window) =>
      db.appointment.groupBy({
        by: ['channel'],
        where: { hospitalId, createdAt: { gte: start, lt: end }, status: { not: 'HELD' } },
        _count: { _all: true },
      }),

    cancelledBookings: ({ hospitalId, start, end }: Window) =>
      db.appointment.count({
        where: { hospitalId, createdAt: { gte: start, lt: end }, status: 'CANCELLED' },
      }),

    /**
     * Conversations started in the window with at least one patient line, grouped by channel,
     * current handoff reason, whether a receptionist joined, and whether the assistant itself
     * completed a booking change.
     */
    conversationOutcomes: ({ hospitalId, start, end }: Window) =>
      db.$queryRaw<
        {
          channel: 'WEB' | 'WHATSAPP' | 'VOICE';
          handoff_reason: string | null;
          staff_joined: boolean;
          ai_action: boolean;
          count: bigint;
        }[]
      >`
        WITH c AS (
          SELECT
            c.id,
            c.channel,
            c.handoff_reason,
            EXISTS (
              SELECT 1 FROM messages m
              WHERE m.conversation_id = c.id AND m.role = 'SYSTEM' AND m.event = 'STAFF_JOINED'
            ) AS staff_joined,
            EXISTS (
              SELECT 1
              FROM messages m
              CROSS JOIN LATERAL jsonb_array_elements(
                CASE WHEN jsonb_typeof(m.tool_calls) = 'array' THEN m.tool_calls ELSE '[]'::jsonb END
              ) t
              WHERE m.conversation_id = c.id
                AND m.role = 'ASSISTANT'
                AND t->>'name' IN (${Prisma.join(RESOLVING_TOOLS)})
                AND t->>'ok' = 'true'
            ) AS ai_action
          FROM conversations c
          WHERE c.hospital_id = ${hospitalId}::uuid
            AND c.created_at >= ${start}
            AND c.created_at < ${end}
            AND EXISTS (
              SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role = 'PATIENT'
            )
        )
        SELECT channel, handoff_reason, staff_joined, ai_action, count(*)::bigint AS count
        FROM c
        GROUP BY channel, handoff_reason, staff_joined, ai_action
      `,

    /** Appointments that started in the window, by status. */
    startedByStatus: ({ hospitalId, start, end }: Window, now: Date) =>
      db.appointment.groupBy({
        by: ['status'],
        where: {
          hospitalId,
          startsAt: { gte: start, lt: end < now ? end : now },
          status: { in: ['CONFIRMED', 'COMPLETED', 'NO_SHOW'] },
        },
        _count: { _all: true },
      }),

    /** Everything utilization needs: doctors and their schedules, holidays, time off, bookings. */
    async utilizationInputs({ hospitalId, start, end }: Window, from: string, to: string) {
      const [doctors, holidays, timeBlocks, booked] = await Promise.all([
        db.doctor.findMany({
          where: { hospitalId },
          select: {
            id: true,
            slotMinutes: true,
            maxDailyBookings: true,
            user: { select: { fullName: true } },
            workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
            breaks: { select: { weekday: true, startMinute: true, endMinute: true } },
          },
        }),
        db.holiday.findMany({
          where: { hospitalId, date: { gte: new Date(from), lte: new Date(to) } },
          select: { date: true },
        }),
        db.timeBlock.findMany({
          where: { hospitalId, startsAt: { lt: end }, endsAt: { gt: start } },
          select: { doctorId: true, startsAt: true, endsAt: true },
        }),
        db.appointment.findMany({
          where: { hospitalId, startsAt: { gte: start, lt: end }, status: { in: [...BOOKED] } },
          select: { doctorId: true, startsAt: true, endsAt: true },
        }),
      ]);
      return { doctors, holidays, timeBlocks, booked };
    },

    /** Booked appointments by local start hour (0–23) and ISO weekday (1–7). */
    startPeaks: ({ hospitalId, start, end, timeZone }: Window) =>
      db.$queryRaw<{ hour: number; weekday: number; count: bigint }[]>`
        SELECT
          extract(hour FROM starts_at AT TIME ZONE ${timeZone})::int AS hour,
          extract(isodow FROM starts_at AT TIME ZONE ${timeZone})::int AS weekday,
          count(*)::bigint AS count
        FROM appointments
        WHERE hospital_id = ${hospitalId}::uuid
          AND starts_at >= ${start} AND starts_at < ${end}
          AND status::text IN (${Prisma.join([...BOOKED])})
        GROUP BY 1, 2
      `,

    /** Bookings by the local hour they were made. */
    bookingHours: ({ hospitalId, start, end, timeZone }: Window) =>
      db.$queryRaw<{ hour: number; count: bigint }[]>`
        SELECT extract(hour FROM created_at AT TIME ZONE ${timeZone})::int AS hour,
               count(*)::bigint AS count
        FROM appointments
        WHERE hospital_id = ${hospitalId}::uuid
          AND created_at >= ${start} AND created_at < ${end}
          AND status <> 'HELD'
        GROUP BY 1
      `,

    /** Reminder messages for appointments that started in the window, by delivery status. */
    reminderStatuses: ({ hospitalId, start, end }: Window, now: Date) =>
      db.notification.groupBy({
        by: ['status'],
        where: {
          hospitalId,
          kind: { in: ['REMINDER_24H', 'REMINDER_1H'] },
          appointment: { startsAt: { gte: start, lt: end < now ? end : now } },
        },
        _count: { _all: true },
      }),

    /** Attended / no-show split by whether a reminder reached the patient. */
    attendanceByReminder: ({ hospitalId, start, end }: Window, now: Date) =>
      db.$queryRaw<{ reminded: boolean; status: 'COMPLETED' | 'NO_SHOW'; count: bigint }[]>`
        SELECT
          EXISTS (
            SELECT 1 FROM notifications n
            WHERE n.appointment_id = a.id
              AND n.kind::text IN ('REMINDER_24H', 'REMINDER_1H')
              AND n.status = 'SENT'
          ) AS reminded,
          a.status,
          count(*)::bigint AS count
        FROM appointments a
        WHERE a.hospital_id = ${hospitalId}::uuid
          AND a.starts_at >= ${start} AND a.starts_at < ${end < now ? end : now}
          AND a.status::text IN ('COMPLETED', 'NO_SHOW')
        GROUP BY 1, 2
      `,
  };
}

export type ReportsRepo = ReturnType<typeof createReportsRepo>;
