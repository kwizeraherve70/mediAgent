import type { PrismaClient } from '@mediagent/db';
import {
  CHANNELS,
  CONVERSATION_CHANNELS,
  HANDOFF_REASONS,
  REPORT_MAX_DAYS,
  type AttendanceDto,
  type ReportDto,
  type ReportQuery,
} from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import { addDays, eachDate, localToUtc, utcToLocalDate } from '@/lib/time';
import { computeSlots } from '@/modules/availability/engine';

import { createReportsRepo, type Window } from './repo';

/** Default report period: the last 30 days, today included. */
const DEFAULT_DAYS = 30;

const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const attendance = (attended: number, noShow: number): AttendanceDto => ({
  attended,
  noShow,
  noShowRate: rate(noShow, attended + noShow),
});
const minutes = (a: { startsAt: Date; endsAt: Date }) =>
  Math.round((a.endsAt.getTime() - a.startsAt.getTime()) / 60_000);

/**
 * The hospital's reports for a period of local days. Definitions (also on the page):
 * bookings = appointments created in the period that got past "held"; the assistant resolved a
 * conversation when it completed a booking change itself with no person involved; no-show rate =
 * no-shows / (attended + no-shows) of appointments that took place; utilization = booked minutes /
 * the doctor's schedule capacity (the availability engine without bookings, notice or horizon).
 */
export function createReportsService(deps: { prisma: PrismaClient; clock: Clock }) {
  const repo = createReportsRepo(deps.prisma);

  async function timeZoneOf(hospitalId: string) {
    const hospital = await deps.prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { timezone: true },
    });
    if (!hospital) throw new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');
    return hospital.timezone;
  }

  /** Capacity: the minutes each doctor's schedule offered in the period. */
  async function utilization(window: Window, from: string, to: string) {
    const inputs = await repo.utilizationInputs(window, from, to);
    const holidays = inputs.holidays.map((h) => h.date.toISOString().slice(0, 10));
    const bookedBy = new Map<string, number>();
    for (const a of inputs.booked) {
      bookedBy.set(a.doctorId, (bookedBy.get(a.doctorId) ?? 0) + minutes(a));
    }
    const doctors = inputs.doctors
      .map((doctor) => {
        const slots = computeSlots({
          timeZone: window.timeZone,
          from,
          to,
          // Capacity only: no notice period, no horizon, no bookings, every day counted.
          now: new Date(0),
          horizonDays: 1_000_000,
          doctor: {
            slotMinutes: doctor.slotMinutes,
            minNoticeMinutes: 0,
            maxDailyBookings: null,
            isBookable: true,
          },
          workingHours: doctor.workingHours,
          breaks: doctor.breaks,
          holidays,
          timeBlocks: inputs.timeBlocks.filter((b) => b.doctorId === doctor.id),
          appointments: [],
        });
        // A daily booking cap limits capacity too.
        const perDay = new Map<string, number>();
        for (const s of slots) {
          const day = utcToLocalDate(s.startsAt, window.timeZone);
          perDay.set(day, (perDay.get(day) ?? 0) + 1);
        }
        let capacitySlots = 0;
        for (const count of perDay.values()) {
          capacitySlots +=
            doctor.maxDailyBookings === null ? count : Math.min(count, doctor.maxDailyBookings);
        }
        const capacityMinutes = capacitySlots * doctor.slotMinutes;
        const bookedMinutes = bookedBy.get(doctor.id) ?? 0;
        return {
          doctorId: doctor.id,
          name: doctor.user.fullName,
          bookedMinutes,
          capacityMinutes,
          rate: rate(bookedMinutes, capacityMinutes),
        };
      })
      .filter((d) => d.capacityMinutes > 0 || d.bookedMinutes > 0)
      .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || a.name.localeCompare(b.name));
    const booked = doctors.reduce((sum, d) => sum + d.bookedMinutes, 0);
    const capacity = doctors.reduce((sum, d) => sum + d.capacityMinutes, 0);
    return {
      doctors,
      overall: { bookedMinutes: booked, capacityMinutes: capacity, rate: rate(booked, capacity) },
    };
  }

  return {
    async report(hospitalId: string, query: ReportQuery): Promise<ReportDto> {
      const timeZone = await timeZoneOf(hospitalId);
      const now = deps.clock();
      const today = utcToLocalDate(now, timeZone);
      const to = query.to ?? today;
      const from = query.from ?? addDays(to, -(DEFAULT_DAYS - 1));
      if (from > to) {
        throw new AppError('INVALID_RANGE', 400, 'The start date must not be after the end date');
      }
      const days = eachDate(from, to).length;
      if (days > REPORT_MAX_DAYS) {
        throw new AppError(
          'RANGE_TOO_LONG',
          400,
          `A report covers at most ${REPORT_MAX_DAYS} days`,
        );
      }
      const window: Window = {
        hospitalId,
        start: localToUtc(from, 0, timeZone),
        end: localToUtc(addDays(to, 1), 0, timeZone),
        timeZone,
      };

      const [
        byChannel,
        cancelled,
        outcomes,
        started,
        util,
        startPeaks,
        bookingHours,
        reminderStatuses,
        byReminder,
      ] = await Promise.all([
        repo.bookingsByChannel(window),
        repo.cancelledBookings(window),
        repo.conversationOutcomes(window),
        repo.startedByStatus(window, now),
        utilization(window, from, to),
        repo.startPeaks(window),
        repo.bookingHours(window),
        repo.reminderStatuses(window, now),
        repo.attendanceByReminder(window, now),
      ]);

      // Bookings
      const channelCount = new Map(byChannel.map((r) => [r.channel, r._count._all]));
      const bookingsTotal = byChannel.reduce((sum, r) => sum + r._count._all, 0);

      // Assistant outcomes
      let total = 0;
      let resolved = 0;
      let handedOver = 0;
      const convChannel = new Map<string, number>();
      const reasons = new Map<string, number>();
      for (const row of outcomes) {
        const n = Number(row.count);
        total += n;
        convChannel.set(row.channel, (convChannel.get(row.channel) ?? 0) + n);
        if (row.handoff_reason) {
          reasons.set(row.handoff_reason, (reasons.get(row.handoff_reason) ?? 0) + n);
        }
        if (row.handoff_reason || row.staff_joined) handedOver += n;
        else if (row.ai_action) resolved += n;
      }

      // Attendance
      const status = new Map(started.map((r) => [r.status, r._count._all]));
      const attended = status.get('COMPLETED') ?? 0;
      const noShow = status.get('NO_SHOW') ?? 0;

      // Peaks
      const byStartHour = Array.from({ length: 24 }, () => 0);
      const byStartWeekday = Array.from({ length: 7 }, () => 0);
      for (const row of startPeaks) {
        byStartHour[row.hour] = (byStartHour[row.hour] ?? 0) + Number(row.count);
        byStartWeekday[row.weekday - 1] =
          (byStartWeekday[row.weekday - 1] ?? 0) + Number(row.count);
      }
      const byBookingHour = Array.from({ length: 24 }, () => 0);
      for (const row of bookingHours) byBookingHour[row.hour] = Number(row.count);

      // Reminders
      const reminder = new Map(reminderStatuses.map((r) => [r.status, r._count._all]));
      const split = (reminded: boolean, s: 'COMPLETED' | 'NO_SHOW') =>
        Number(byReminder.find((r) => r.reminded === reminded && r.status === s)?.count ?? 0);

      return {
        range: { from, to, timeZone, days },
        bookings: {
          total: bookingsTotal,
          byChannel: CHANNELS.map((channel) => ({
            channel,
            count: channelCount.get(channel) ?? 0,
          })),
          cancelled,
        },
        assistant: {
          total,
          byChannel: CONVERSATION_CHANNELS.map((channel) => ({
            channel,
            count: convChannel.get(channel) ?? 0,
          })),
          resolved,
          handedOver,
          other: total - resolved - handedOver,
          resolutionRate: rate(resolved, total),
          handoffRate: rate(handedOver, total),
          handoffReasons: HANDOFF_REASONS.map((reason) => ({
            reason,
            count: reasons.get(reason) ?? 0,
          })).filter((r) => r.count > 0),
        },
        attendance: {
          ...attendance(attended, noShow),
          unmarked: status.get('CONFIRMED') ?? 0,
        },
        utilization: util,
        peaks: { byStartHour, byStartWeekday, byBookingHour },
        reminders: {
          sent: reminder.get('SENT') ?? 0,
          failed: reminder.get('FAILED') ?? 0,
          skipped: reminder.get('SKIPPED') ?? 0,
          withReminder: attendance(split(true, 'COMPLETED'), split(true, 'NO_SHOW')),
          withoutReminder: attendance(split(false, 'COMPLETED'), split(false, 'NO_SHOW')),
        },
      };
    },
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
