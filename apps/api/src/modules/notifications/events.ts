import { z } from 'zod';

import type { Prisma } from '@mediagent/db';

/** Booking changes that produce patient notifications. Written to the outbox in the same transaction. */
export const APPOINTMENT_EVENT_TYPES = [
  'appointment.confirmed',
  'appointment.requested',
  'appointment.approved',
  'appointment.declined',
  'appointment.cancelled',
  'appointment.rescheduled',
  'appointment.closed',
] as const;
export type AppointmentEventType = (typeof APPOINTMENT_EVENT_TYPES)[number];

export const appointmentEventPayloadSchema = z.object({
  appointmentId: z.uuid(),
  /** Set on `appointment.rescheduled`: the appointment that was replaced. */
  previousAppointmentId: z.uuid().optional(),
});
export type AppointmentEventPayload = z.infer<typeof appointmentEventPayloadSchema>;

/**
 * Records a booking change in the outbox. Must be called with the transaction client of the change
 * itself, so the event exists if and only if the change committed (Invariant: notifications never
 * run inside a booking transaction — only this row is written there).
 */
export async function recordAppointmentEvent(
  tx: Prisma.TransactionClient,
  hospitalId: string,
  type: AppointmentEventType,
  payload: AppointmentEventPayload,
): Promise<void> {
  await tx.outboxEvent.create({ data: { hospitalId, type, payload } });
}
