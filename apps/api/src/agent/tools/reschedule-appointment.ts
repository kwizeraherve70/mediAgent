import { z } from 'zod';

import {
  appointmentForModel,
  defineTool,
  idArg,
  resolveWhen,
  whenArg,
  localTime,
  patientContext,
  requirePatientApproval,
  type AgentServices,
  type AgentSession,
} from './context';

/** Moves one of the patient's appointments; needs the patient's approval in a later message. */
export const rescheduleAppointment = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'rescheduleAppointment',
      description:
        "Move one of the patient's appointments to a free time. The first call only proposes it; call again with the same arguments after the patient agrees.",
      schema: z.object({
        appointmentId: idArg('appointmentId'),
        newStartsAt: whenArg('startsAt of the new free time'),
        doctorId: idArg('doctorId, to change doctor').optional(),
      }),
    },
    async ({ appointmentId, newStartsAt: when, doctorId }) => {
      const newStartsAt = resolveWhen(when, session.timeZone);
      const ctx = patientContext(session);
      const current = await services.appointments.get(ctx, appointmentId);
      if (doctorId) await services.directory.assertListedDoctor(session.hospitalId, doctorId);
      requirePatientApproval(
        session,
        services.clock(),
        `reschedule:${appointmentId}:${newStartsAt}:${doctorId ?? current.doctorId}`,
        {
          appointment: appointmentForModel(current, session.timeZone),
          newTime: localTime(newStartsAt, session.timeZone),
        },
      );
      const moved = await services.appointments.reschedule(ctx, appointmentId, {
        startsAt: newStartsAt,
        ...(doctorId && { doctorId }),
      });
      return { appointment: appointmentForModel(moved, session.timeZone) };
    },
  );
