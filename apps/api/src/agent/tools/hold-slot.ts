import { z } from 'zod';

import {
  appointmentForModel,
  defineTool,
  idArg,
  resolveWhen,
  whenArg,
  localTime,
  patientContext,
  type AgentServices,
  type AgentSession,
} from './context';

/**
 * Step 1 of booking: reserves the time for a few minutes. Nothing is booked until the patient
 * approves it in a later message and `confirmBooking` runs.
 */
export const holdSlot = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'holdSlot',
      description:
        'Reserve a free time for the patient for a few minutes. This does NOT book it: then read it back and ask them to confirm.',
      schema: z.object({ doctorId: idArg('doctorId'), startsAt: whenArg('startsAt') }),
    },
    async ({ doctorId, startsAt }) => {
      const ctx = patientContext(session);
      await services.directory.assertListedDoctor(session.hospitalId, doctorId);
      const { appointment } = await services.appointments.createHold(ctx, {
        doctorId,
        startsAt: resolveWhen(startsAt, session.timeZone),
        channel: session.bookingChannel,
      });
      session.ui.hold = appointment;
      const nameMissing = !appointment.patientName;
      // The booking service keeps one hold per patient, so earlier holds are gone.
      session.holds = [
        { appointmentId: appointment.id, createdAt: services.clock().toISOString() },
      ];
      return {
        hold: appointmentForModel(appointment, session.timeZone),
        holdExpires: appointment.holdExpiresAt
          ? localTime(appointment.holdExpiresAt, session.timeZone)
          : null,
        doctorApprovesBookings: appointment.doctorRequiresApproval,
        next: nameMissing
          ? 'Read these details back, ask the patient for their full name (needed to book), and ask them to confirm. Do not call confirmBooking until they reply yes.'
          : 'Read these details back and ask the patient to confirm. Their name is already on file: do not ask for it. When they reply yes, call confirmBooking.',
      };
    },
  );
