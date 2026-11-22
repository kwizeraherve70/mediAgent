import type { AppointmentStatus } from '@mediagent/db';

import { AppError } from '@/lib/errors';
import type { TenantContext } from '@/types/auth';

export type TransitionActor = TenantContext['role'] | 'SYSTEM';

const STAFF: TransitionActor[] = ['HOSPITAL_ADMIN', 'RECEPTIONIST', 'DOCTOR', 'SUPER_ADMIN'];
const EVERYONE: TransitionActor[] = [...STAFF, 'PATIENT'];

/**
 * Allowed transitions and who may make them.
 *
 *   HELD ──confirm──▶ CONFIRMED (or PENDING when the doctor approves bookings)
 *   PENDING ──approve──▶ CONFIRMED          PENDING ──reject/cancel──▶ CANCELLED
 *   CONFIRMED ──▶ COMPLETED | NO_SHOW (staff, after the start time)
 *   CONFIRMED ──cancel──▶ CANCELLED
 *   COMPLETED, NO_SHOW, CANCELLED are final.
 *
 * Releasing or expiring a hold deletes it (holds aren't appointments yet), so HELD has no CANCELLED edge.
 * Extra rules that depend on data (a doctor may only act on their own appointments, patients must
 * respect the cancellation cutoff, COMPLETED needs the start time to have passed) live in the service.
 */
const TRANSITIONS: Record<
  AppointmentStatus,
  Partial<Record<AppointmentStatus, TransitionActor[]>>
> = {
  HELD: { PENDING: EVERYONE, CONFIRMED: EVERYONE },
  PENDING: { CONFIRMED: STAFF, CANCELLED: EVERYONE },
  CONFIRMED: { CANCELLED: EVERYONE, COMPLETED: STAFF, NO_SHOW: STAFF },
  COMPLETED: {},
  NO_SHOW: {},
  CANCELLED: {},
};

export const ACTIVE_STATUSES: AppointmentStatus[] = ['HELD', 'PENDING', 'CONFIRMED'];

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: TransitionActor,
) {
  return TRANSITIONS[from][to]?.includes(actor) ?? false;
}

export function assertTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: TransitionActor,
): void {
  const allowed = TRANSITIONS[from][to];
  if (!allowed) {
    throw new AppError(
      'INVALID_TRANSITION',
      409,
      `An appointment that is ${from} cannot become ${to}`,
      { from, to },
    );
  }
  if (!allowed.includes(actor)) {
    throw new AppError('FORBIDDEN_ROLE', 403, 'Your role does not allow this change');
  }
}
