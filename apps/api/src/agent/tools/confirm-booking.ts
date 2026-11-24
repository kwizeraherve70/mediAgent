import { z } from 'zod';

import {
  appointmentForModel,
  defineTool,
  idArg,
  patientContext,
  ToolRefusal,
  type AgentServices,
  type AgentSession,
} from './context';

/**
 * Step 2 of booking. Enforced in code, not by the prompt: the hold must have been made in this
 * conversation, belong to this patient, and the patient must have written since it was made.
 */
export const confirmBooking = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'confirmBooking',
      description:
        'Book the held time, only after the patient said yes to it in their latest message.',
      schema: z.object({ appointmentId: idArg('appointmentId from holdSlot') }),
    },
    async ({ appointmentId }) => {
      const ctx = patientContext(session);
      const hold = session.holds.find((h) => h.appointmentId === appointmentId);
      if (!hold) {
        throw new ToolRefusal(
          'UNKNOWN_HOLD',
          'That time is not held in this conversation. Hold a time with holdSlot first.',
        );
      }
      if (Date.parse(hold.createdAt) >= session.turnStartedAt.getTime()) {
        throw new ToolRefusal(
          'PATIENT_APPROVAL_NEEDED',
          'The time was held in this same reply. Ask the patient to confirm it; book only after they answer yes.',
        );
      }
      const appointment = await services.appointments.confirm(ctx, appointmentId);
      session.holds = session.holds.filter((h) => h.appointmentId !== appointmentId);
      session.ui.booked = appointment;
      delete session.ui.hold;
      return {
        appointment: appointmentForModel(appointment, session.timeZone),
        outcome:
          appointment.status === 'PENDING'
            ? 'REQUESTED: the doctor must approve it. Say it is requested, not confirmed; the patient will get an email when the doctor decides.'
            : 'CONFIRMED: the patient will get a confirmation email.',
      };
    },
  );
