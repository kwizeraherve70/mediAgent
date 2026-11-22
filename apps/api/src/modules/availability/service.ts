import type { Prisma, PrismaClient } from '@mediagent/db';
import type {
  AvailabilityQuery,
  DepartmentAvailabilityDto,
  DoctorAvailabilityDto,
  SlotDto,
} from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import { addDays, localToUtc } from '@/lib/time';

import { computeSlots, type AvailabilityInput } from './engine';
import { createAvailabilityRepo } from './repo';

const DEFAULT_HORIZON_DAYS = 30;

type Db = PrismaClient | Prisma.TransactionClient;

const doctorNotFound = () => new AppError('DOCTOR_NOT_FOUND', 404, 'Doctor not found');

/**
 * Gathers inputs for the engine. Exported for the booking service, which calls it with a
 * transaction client while holding the doctor's lock.
 */
export async function loadAvailabilityInput(
  db: Db,
  hospitalId: string,
  doctorId: string,
  range: { from: string; to: string },
  now: Date,
  excludeAppointmentId?: string,
): Promise<{
  input: AvailabilityInput;
  doctor: { fullName: string; title: string; requiresApproval: boolean };
}> {
  const repo = createAvailabilityRepo(db);
  const doctor = await repo.findDoctor(hospitalId, doctorId);
  if (!doctor) throw doctorNotFound();

  const timeZone = doctor.hospital.timezone;
  const windowStart = localToUtc(range.from, 0, timeZone);
  const windowEnd = localToUtc(addDays(range.to, 1), 0, timeZone);
  const [holidays, timeBlocks, appointments] = await Promise.all([
    repo.holidays(hospitalId, range.from, range.to),
    repo.timeBlocks(hospitalId, doctorId, windowStart, windowEnd),
    repo.activeAppointments(
      hospitalId,
      doctorId,
      windowStart,
      windowEnd,
      now,
      excludeAppointmentId,
    ),
  ]);

  return {
    doctor: {
      fullName: doctor.user.fullName,
      title: doctor.title,
      requiresApproval: doctor.requiresApproval,
    },
    input: {
      timeZone,
      from: range.from,
      to: range.to,
      now,
      doctor: {
        slotMinutes: doctor.slotMinutes,
        minNoticeMinutes: doctor.minNoticeMinutes,
        maxDailyBookings: doctor.maxDailyBookings,
        // Inactive accounts or hospitals offer nothing.
        isBookable: doctor.isBookable && doctor.user.isActive && doctor.hospital.isActive,
      },
      horizonDays: doctor.hospital.bookingPolicy?.horizonDays ?? DEFAULT_HORIZON_DAYS,
      workingHours: doctor.workingHours,
      breaks: doctor.breaks,
      holidays,
      timeBlocks,
      appointments,
    },
  };
}

const toSlotDto =
  (doctorId: string) =>
  (s: { startsAt: Date; endsAt: Date }): SlotDto => ({
    doctorId,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
  });

/** Service methods take the hospitalId explicitly: the tenant router passes `req.tenant`, and the
 *  public booking router passes the id it resolved from the hospital's slug. */
export function createAvailabilityService(deps: { prisma: PrismaClient; clock: Clock }) {
  const { prisma, clock } = deps;
  const repo = createAvailabilityRepo(prisma);

  return {
    async forDoctor(
      hospitalId: string,
      doctorId: string,
      range: AvailabilityQuery,
    ): Promise<DoctorAvailabilityDto> {
      const { input } = await loadAvailabilityInput(prisma, hospitalId, doctorId, range, clock());
      return {
        doctorId,
        timezone: input.timeZone,
        slotMinutes: input.doctor.slotMinutes,
        slots: computeSlots(input).map(toSlotDto(doctorId)),
      };
    },

    /** Slots across every bookable doctor of a department, merged in time order. */
    async forDepartment(
      hospitalId: string,
      departmentId: string,
      range: AvailabilityQuery,
    ): Promise<DepartmentAvailabilityDto> {
      if (!(await repo.findDepartment(hospitalId, departmentId))) {
        throw new AppError('DEPARTMENT_NOT_FOUND', 404, 'Department not found');
      }
      const now = clock();
      const doctorIds = await repo.listDepartmentDoctorIds(hospitalId, departmentId);
      const results = await Promise.all(
        doctorIds.map(async (doctorId) => {
          const { input, doctor } = await loadAvailabilityInput(
            prisma,
            hospitalId,
            doctorId,
            range,
            now,
          );
          return {
            doctorId,
            doctor,
            timezone: input.timeZone,
            slots: computeSlots(input).map(toSlotDto(doctorId)),
          };
        }),
      );
      return {
        departmentId,
        timezone: results[0]?.timezone ?? 'Africa/Kigali',
        doctors: results.map((r) => ({
          doctorId: r.doctorId,
          fullName: r.doctor.fullName,
          title: r.doctor.title,
        })),
        slots: results
          .flatMap((r) => r.slots)
          .sort(
            (a, b) => a.startsAt.localeCompare(b.startsAt) || a.doctorId.localeCompare(b.doctorId),
          ),
      };
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
