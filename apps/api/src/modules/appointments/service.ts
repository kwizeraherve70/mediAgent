import type { AppointmentStatus, PrismaClient } from '@mediagent/db';
import type {
  AppointmentDto,
  CreateHoldInput,
  ListAppointmentsQuery,
  RescheduleInput,
  UpdateAppointmentStatusInput,
} from '@mediagent/shared';
import { createHoldSchema } from '@mediagent/shared';

import { addSeconds, type Clock } from '@/lib/clock';
import { isExclusionViolation, isUniqueViolation } from '@/lib/db-errors';
import { AppError } from '@/lib/errors';
import { utcToLocalDate } from '@/lib/time';
import type { AuditLogger } from '@/modules/audit/service';
import { findSlot } from '@/modules/availability/engine';
import { loadAvailabilityInput } from '@/modules/availability/service';
import { recordAppointmentEvent, type AppointmentEventType } from '@/modules/notifications/events';
import type { OutboxSignal } from '@/modules/notifications/queue';
import type { TenantContext } from '@/types/auth';

import { createAppointmentsRepo, type AppointmentRow, type AppointmentsRepo } from './repo';
import { assertTransition } from './state-machine';

const DEFAULT_HOLD_MINUTES = 5;
const DEFAULT_CANCEL_CUTOFF_MINUTES = 120;
/** Bookings for one doctor queue on a lock; give them room before giving up. */
const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

const notFound = () => new AppError('APPOINTMENT_NOT_FOUND', 404, 'Appointment not found');
const slotUnavailable = () =>
  new AppError('SLOT_UNAVAILABLE', 409, 'That time is no longer available. Please choose another.');
const holdExpired = () =>
  new AppError('HOLD_EXPIRED', 409, 'The time you picked was released. Please choose it again.');

export function toAppointmentDto(a: AppointmentRow): AppointmentDto {
  return {
    id: a.id,
    hospitalId: a.hospitalId,
    doctorId: a.doctorId,
    doctorName: a.doctor.user.fullName,
    departmentName: a.doctor.department?.name ?? null,
    doctorRequiresApproval: a.doctor.requiresApproval,
    patientId: a.patientId,
    patientName: a.patient.fullName,
    patientEmail: a.patient.email,
    patientPhone: a.patient.phoneE164,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt.toISOString(),
    status: a.status,
    channel: a.channel,
    holdExpiresAt: a.holdExpiresAt?.toISOString() ?? null,
    rescheduledFromId: a.rescheduledFromId,
    cancelReason: a.cancelReason,
    createdAt: a.createdAt.toISOString(),
  };
}

const isPatient = (ctx: TenantContext) => ctx.role === 'PATIENT';
const actorType = (ctx: TenantContext) =>
  isPatient(ctx) ? ('PATIENT' as const) : ('USER' as const);

/** Which notification event a staff status change produces. */
function statusEventType(from: AppointmentStatus, to: AppointmentStatus): AppointmentEventType {
  if (to === 'CONFIRMED') return 'appointment.approved';
  if (to === 'CANCELLED')
    return from === 'PENDING' ? 'appointment.declined' : 'appointment.cancelled';
  return 'appointment.closed';
}

export function createAppointmentsService(deps: {
  prisma: PrismaClient;
  audit: AuditLogger;
  clock: Clock;
  /** Wakes the outbox relay after a commit. Never awaited: it must not affect the booking. */
  signalOutbox: OutboxSignal;
  /** Patients booking online need a subscription that is not paused (Phase 12). */
  assertOnlineBooking?: (hospitalId: string) => Promise<void>;
}) {
  const { prisma, audit, clock, signalOutbox } = deps;
  const repo = createAppointmentsRepo(prisma);

  /** Loads an appointment the caller may see. Patients only see their own; others look absent. */
  async function getVisible(ctx: TenantContext, id: string, db: AppointmentsRepo = repo) {
    const appointment = await db.findById(ctx.hospitalId, id);
    if (!appointment || (isPatient(ctx) && appointment.patientId !== ctx.actorId)) throw notFound();
    return appointment;
  }

  /** Doctors may act only on their own appointments. */
  function assertDoctorOwns(ctx: TenantContext, appointment: AppointmentRow) {
    if (ctx.role === 'DOCTOR' && appointment.doctor.userId !== ctx.actorId) {
      throw new AppError('FORBIDDEN_ROLE', 403, 'You can only manage your own appointments');
    }
  }

  async function cancelCutoffMinutes(hospitalId: string) {
    return (
      (await repo.findBookingPolicy(hospitalId))?.cancelCutoffMinutes ??
      DEFAULT_CANCEL_CUTOFF_MINUTES
    );
  }

  /** Patients can't change appointments inside the cancellation cutoff (staff can). */
  async function assertPatientCanChange(ctx: TenantContext, appointment: AppointmentRow) {
    if (!isPatient(ctx)) return;
    const cutoff = await cancelCutoffMinutes(ctx.hospitalId);
    if (appointment.startsAt.getTime() - clock().getTime() < cutoff * 60_000) {
      throw new AppError(
        'CANCEL_CUTOFF_PASSED',
        409,
        'It is too close to the appointment to change it online. Please call the hospital.',
        { cutoffMinutes: cutoff },
      );
    }
  }

  /** Inside a transaction holding the doctor's lock: is `startsAt` a slot we'd offer right now? */
  async function assertSlotOffered(
    tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
    hospitalId: string,
    doctorId: string,
    startsAt: Date,
    now: Date,
  ) {
    // The slot's local date decides which day's schedule applies.
    const doctor = await createAppointmentsRepo(tx).findDoctor(hospitalId, doctorId);
    if (!doctor) throw new AppError('DOCTOR_NOT_FOUND', 404, 'Doctor not found');
    const hospital = await tx.hospital.findUniqueOrThrow({
      where: { id: hospitalId },
      select: { timezone: true },
    });
    const date = utcToLocalDate(startsAt, hospital.timezone);
    const { input, doctor: info } = await loadAvailabilityInput(
      tx,
      hospitalId,
      doctorId,
      { from: date, to: date },
      now,
    );
    const slot = findSlot(input, startsAt);
    if (!slot) throw slotUnavailable();
    return { slot, requiresApproval: info.requiresApproval };
  }

  return {
    /**
     * Holds a slot for a few minutes while the patient confirms.
     * Returns `{ appointment, replayed }` — `replayed` is true when an Idempotency-Key matched.
     */
    async createHold(ctx: TenantContext, raw: CreateHoldInput, idempotencyKey?: string) {
      const input = createHoldSchema.parse(raw);
      if (isPatient(ctx)) await deps.assertOnlineBooking?.(ctx.hospitalId);
      const patientId = isPatient(ctx) ? ctx.actorId : input.patientId;
      if (!patientId) {
        throw new AppError('PATIENT_REQUIRED', 400, 'Choose the patient this booking is for');
      }
      const patient = await repo.findPatient(ctx.hospitalId, patientId);
      if (!isPatient(ctx) && !patient) {
        throw new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');
      }
      if (patient?.erasedAt) {
        throw new AppError('PATIENT_ERASED', 409, 'This patient’s data was erased');
      }

      if (idempotencyKey) {
        const existing = await repo.findByIdempotencyKey(ctx.hospitalId, idempotencyKey);
        if (existing && existing.patientId === patientId)
          return { appointment: toAppointmentDto(existing), replayed: true };
        if (existing)
          throw new AppError('IDEMPOTENCY_KEY_REUSED', 409, 'This request key was already used');
      }

      const startsAt = new Date(input.startsAt);
      try {
        const appointment = await prisma.$transaction(async (tx) => {
          const txRepo = createAppointmentsRepo(tx);
          const now = clock();
          await txRepo.lockDoctor(input.doctorId);
          await txRepo.deleteExpiredHoldsForDoctor(input.doctorId, now);
          await txRepo.deletePatientHolds(ctx.hospitalId, patientId);

          const { slot } = await assertSlotOffered(
            tx,
            ctx.hospitalId,
            input.doctorId,
            startsAt,
            now,
          );
          const holdMinutes =
            (await txRepo.findBookingPolicy(ctx.hospitalId))?.holdMinutes ?? DEFAULT_HOLD_MINUTES;

          const created = await txRepo.create({
            hospitalId: ctx.hospitalId,
            doctorId: input.doctorId,
            patientId,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            status: 'HELD',
            channel: input.channel,
            holdExpiresAt: addSeconds(now, holdMinutes * 60),
            idempotencyKey: idempotencyKey ?? null,
            createdByType: actorType(ctx),
            createdById: ctx.actorId,
          });
          await txRepo.addEvent({
            appointmentId: created.id,
            hospitalId: ctx.hospitalId,
            fromStatus: null,
            toStatus: 'HELD',
            actorType: actorType(ctx),
            actorId: ctx.actorId,
          });
          return created;
        }, TX_OPTIONS);
        return { appointment: toAppointmentDto(appointment), replayed: false };
      } catch (error) {
        if (isExclusionViolation(error)) throw slotUnavailable();
        if (idempotencyKey && isUniqueViolation(error)) {
          const existing = await repo.findByIdempotencyKey(ctx.hospitalId, idempotencyKey);
          if (existing?.patientId === patientId)
            return { appointment: toAppointmentDto(existing), replayed: true };
        }
        throw error;
      }
    },

    /** Turns a hold into a booking: CONFIRMED, or PENDING when the doctor approves bookings. */
    async confirm(ctx: TenantContext, id: string): Promise<AppointmentDto> {
      const hold = await getVisible(ctx, id);
      if (hold.status !== 'HELD') {
        throw new AppError('INVALID_TRANSITION', 409, `This appointment is already ${hold.status}`);
      }
      const now = clock();
      if (!hold.holdExpiresAt || hold.holdExpiresAt <= now) {
        await repo.deleteHold(ctx.hospitalId, id);
        throw holdExpired();
      }
      if (!hold.patient.fullName) {
        throw new AppError(
          'PATIENT_PROFILE_INCOMPLETE',
          422,
          "Add the patient's name before booking",
        );
      }

      const target: AppointmentStatus = hold.doctor.requiresApproval ? 'PENDING' : 'CONFIRMED';
      assertTransition('HELD', target, ctx.role);

      await prisma.$transaction(async (tx) => {
        const txRepo = createAppointmentsRepo(tx);
        if (
          !(await txRepo.transition(
            ctx.hospitalId,
            id,
            'HELD',
            { status: target, holdExpiresAt: null },
            now,
          ))
        ) {
          throw holdExpired();
        }
        await txRepo.addEvent({
          appointmentId: id,
          hospitalId: ctx.hospitalId,
          fromStatus: 'HELD',
          toStatus: target,
          actorType: actorType(ctx),
          actorId: ctx.actorId,
        });
        await recordAppointmentEvent(
          tx,
          ctx.hospitalId,
          target === 'PENDING' ? 'appointment.requested' : 'appointment.confirmed',
          { appointmentId: id },
        );
      });
      signalOutbox();

      await audit.record({
        action: target === 'PENDING' ? 'appointment.requested' : 'appointment.confirmed',
        actorType: actorType(ctx),
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'appointment',
        entityId: id,
      });
      return toAppointmentDto(await getVisible(ctx, id));
    },

    /** Lets go of a hold before it expires. */
    async releaseHold(ctx: TenantContext, id: string): Promise<void> {
      const hold = await getVisible(ctx, id);
      if (hold.status !== 'HELD') {
        throw new AppError('INVALID_TRANSITION', 409, 'Only a held time can be released');
      }
      await repo.deleteHold(ctx.hospitalId, id);
    },

    async cancel(ctx: TenantContext, id: string, reason?: string): Promise<AppointmentDto> {
      const appointment = await getVisible(ctx, id);
      assertDoctorOwns(ctx, appointment);
      assertTransition(appointment.status, 'CANCELLED', ctx.role);
      await assertPatientCanChange(ctx, appointment);

      await prisma.$transaction(async (tx) => {
        const txRepo = createAppointmentsRepo(tx);
        const changed = await txRepo.transition(
          ctx.hospitalId,
          id,
          appointment.status,
          { status: 'CANCELLED', cancelReason: reason ?? null },
          clock(),
        );
        if (!changed)
          throw new AppError(
            'CONFLICT',
            409,
            'This appointment was just changed. Refresh and try again.',
          );
        await txRepo.addEvent({
          appointmentId: id,
          hospitalId: ctx.hospitalId,
          fromStatus: appointment.status,
          toStatus: 'CANCELLED',
          actorType: actorType(ctx),
          actorId: ctx.actorId,
          note: reason ?? null,
        });
        await recordAppointmentEvent(tx, ctx.hospitalId, 'appointment.cancelled', {
          appointmentId: id,
        });
      });
      signalOutbox();
      await audit.record({
        action: 'appointment.cancelled',
        actorType: actorType(ctx),
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'appointment',
        entityId: id,
      });
      return toAppointmentDto(await getVisible(ctx, id));
    },

    /**
     * Moves an appointment in ONE transaction: the old one is cancelled and the new one created
     * together, so the patient never ends up with both or neither.
     */
    async reschedule(
      ctx: TenantContext,
      id: string,
      input: RescheduleInput,
      idempotencyKey?: string,
    ): Promise<AppointmentDto> {
      if (idempotencyKey) {
        const existing = await repo.findByIdempotencyKey(ctx.hospitalId, idempotencyKey);
        if (existing && existing.rescheduledFromId === id) return toAppointmentDto(existing);
        if (existing)
          throw new AppError('IDEMPOTENCY_KEY_REUSED', 409, 'This request key was already used');
      }

      const current = await getVisible(ctx, id);
      assertDoctorOwns(ctx, current);
      if (current.status !== 'PENDING' && current.status !== 'CONFIRMED') {
        throw new AppError(
          'INVALID_TRANSITION',
          409,
          `A ${current.status} appointment cannot be rescheduled`,
        );
      }
      assertTransition(current.status, 'CANCELLED', ctx.role);
      await assertPatientCanChange(ctx, current);

      const targetDoctorId = input.doctorId ?? current.doctorId;
      const startsAt = new Date(input.startsAt);

      try {
        const created = await prisma.$transaction(async (tx) => {
          const txRepo = createAppointmentsRepo(tx);
          const now = clock();
          // Lock in a stable order so two reschedules between the same doctors can't deadlock.
          for (const doctorId of [...new Set([current.doctorId, targetDoctorId])].sort()) {
            await txRepo.lockDoctor(doctorId);
          }
          await txRepo.deleteExpiredHoldsForDoctor(targetDoctorId, now);

          if (
            !(await txRepo.transition(
              ctx.hospitalId,
              id,
              current.status,
              { status: 'CANCELLED', cancelReason: 'Rescheduled' },
              now,
            ))
          ) {
            throw new AppError(
              'CONFLICT',
              409,
              'This appointment was just changed. Refresh and try again.',
            );
          }
          // The old appointment is cancelled inside this transaction, so its own slot is offered again.
          const { slot, requiresApproval } = await assertSlotOffered(
            tx,
            ctx.hospitalId,
            targetDoctorId,
            startsAt,
            now,
          );
          const status: AppointmentStatus = requiresApproval ? 'PENDING' : 'CONFIRMED';

          const next = await txRepo.create({
            hospitalId: ctx.hospitalId,
            doctorId: targetDoctorId,
            patientId: current.patientId,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            status,
            channel: current.channel,
            rescheduledFromId: id,
            idempotencyKey: idempotencyKey ?? null,
            createdByType: actorType(ctx),
            createdById: ctx.actorId,
          });
          await txRepo.addEvent({
            appointmentId: id,
            hospitalId: ctx.hospitalId,
            fromStatus: current.status,
            toStatus: 'CANCELLED',
            actorType: actorType(ctx),
            actorId: ctx.actorId,
            note: `Rescheduled to ${next.id}`,
          });
          await txRepo.addEvent({
            appointmentId: next.id,
            hospitalId: ctx.hospitalId,
            fromStatus: null,
            toStatus: status,
            actorType: actorType(ctx),
            actorId: ctx.actorId,
            note: `Rescheduled from ${id}`,
          });
          await recordAppointmentEvent(tx, ctx.hospitalId, 'appointment.rescheduled', {
            appointmentId: next.id,
            previousAppointmentId: id,
          });
          return next;
        }, TX_OPTIONS);
        signalOutbox();

        await audit.record({
          action: 'appointment.rescheduled',
          actorType: actorType(ctx),
          actorId: ctx.actorId,
          hospitalId: ctx.hospitalId,
          entityType: 'appointment',
          entityId: created.id,
          metadata: { from: id },
        });
        return toAppointmentDto(created);
      } catch (error) {
        if (isExclusionViolation(error)) throw slotUnavailable();
        throw error;
      }
    },

    /** Staff transitions: approve or reject a pending booking, mark attendance. */
    async updateStatus(
      ctx: TenantContext,
      id: string,
      input: UpdateAppointmentStatusInput,
    ): Promise<AppointmentDto> {
      const appointment = await getVisible(ctx, id);
      assertDoctorOwns(ctx, appointment);
      assertTransition(appointment.status, input.status, ctx.role);
      if (
        (input.status === 'COMPLETED' || input.status === 'NO_SHOW') &&
        appointment.startsAt > clock()
      ) {
        throw new AppError(
          'TOO_EARLY',
          409,
          'Attendance can only be recorded once the appointment has started',
        );
      }

      await prisma.$transaction(async (tx) => {
        const txRepo = createAppointmentsRepo(tx);
        const changed = await txRepo.transition(
          ctx.hospitalId,
          id,
          appointment.status,
          {
            status: input.status,
            ...(input.status === 'CANCELLED' && { cancelReason: input.note ?? null }),
          },
          clock(),
        );
        if (!changed)
          throw new AppError(
            'CONFLICT',
            409,
            'This appointment was just changed. Refresh and try again.',
          );
        await txRepo.addEvent({
          appointmentId: id,
          hospitalId: ctx.hospitalId,
          fromStatus: appointment.status,
          toStatus: input.status,
          actorType: 'USER',
          actorId: ctx.actorId,
          note: input.note ?? null,
        });
        await recordAppointmentEvent(
          tx,
          ctx.hospitalId,
          statusEventType(appointment.status, input.status),
          { appointmentId: id },
        );
      });
      signalOutbox();
      await audit.record({
        action: `appointment.${input.status.toLowerCase()}`,
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'appointment',
        entityId: id,
      });
      return toAppointmentDto(await getVisible(ctx, id));
    },

    async get(ctx: TenantContext, id: string): Promise<AppointmentDto> {
      return toAppointmentDto(await getVisible(ctx, id));
    },

    /**
     * Patients see their own; doctors see their own; reception and admins see everyone's.
     * Holds are hidden unless asked for, and expired holds never appear.
     */
    async list(ctx: TenantContext, query: ListAppointmentsQuery): Promise<AppointmentDto[]> {
      const now = clock();
      let doctorId = query.doctorId;
      if (ctx.role === 'DOCTOR') {
        const mine = await repo.findDoctorByUser(ctx.hospitalId, ctx.actorId);
        if (!mine) return [];
        doctorId = mine.id;
      }
      const rows = await repo.list({
        hospitalId: ctx.hospitalId,
        ...(isPatient(ctx)
          ? { patientId: ctx.actorId }
          : query.patientId && { patientId: query.patientId }),
        ...(doctorId && { doctorId }),
        startsAt: {
          gte: query.from ? new Date(query.from) : new Date(now.getTime() - 86_400_000),
          ...(query.to && { lt: new Date(query.to) }),
        },
        ...(query.status
          ? { status: query.status, ...(query.status === 'HELD' && { holdExpiresAt: { gt: now } }) }
          : { status: { not: 'HELD' } }),
      });
      return rows.map(toAppointmentDto);
    },
  };
}

export type AppointmentsService = ReturnType<typeof createAppointmentsService>;
