/** Appointment lifecycle — see context/architecture-context.md (Data Model). */
export const APPOINTMENT_STATUSES = [
  'HELD',
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Statuses that occupy a slot and are covered by the DB exclusion constraint. */
export const ACTIVE_APPOINTMENT_STATUSES = [
  'HELD',
  'PENDING',
  'CONFIRMED',
] as const satisfies readonly AppointmentStatus[];
