import { z } from 'zod';

import {
  appointmentForModel,
  defineTool,
  patientContext,
  type AgentServices,
  type AgentSession,
} from './context';

/** The signed-in patient's own upcoming appointments (never anyone else's). */
export const lookupMyAppointments = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'lookupMyAppointments',
      description:
        "The signed-in patient's upcoming appointments (confirmed or waiting for the doctor's approval).",
      schema: z.object({}),
    },
    async () => {
      const ctx = patientContext(session);
      const now = services.clock();
      const upcoming = (await services.appointments.list(ctx, { from: now.toISOString() })).filter(
        (a) => a.status === 'CONFIRMED' || a.status === 'PENDING',
      );
      return { appointments: upcoming.map((a) => appointmentForModel(a, session.timeZone)) };
    },
  );
