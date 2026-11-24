import { z } from 'zod';

import {
  appointmentForModel,
  defineTool,
  idArg,
  patientContext,
  requirePatientApproval,
  type AgentServices,
  type AgentSession,
} from './context';

/** Cancels one of the patient's appointments; needs the patient's approval in a later message. */
export const cancelAppointment = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'cancelAppointment',
      description:
        "Cancel one of the patient's appointments. The first call only proposes it; call again after the patient agrees.",
      schema: z.object({
        appointmentId: idArg('appointmentId'),
        reason: z.string().trim().max(300).optional(),
      }),
    },
    async ({ appointmentId, reason }) => {
      const ctx = patientContext(session);
      const current = await services.appointments.get(ctx, appointmentId);
      requirePatientApproval(session, services.clock(), `cancel:${appointmentId}`, {
        appointment: appointmentForModel(current, session.timeZone),
      });
      const cancelled = await services.appointments.cancel(ctx, appointmentId, reason);
      return { appointment: appointmentForModel(cancelled, session.timeZone) };
    },
  );
