import { z } from 'zod';

import { defineTool, patientContext, type AgentServices, type AgentSession } from './context';

/** Bookings need the patient's name; this saves the one they give in the chat. */
export const savePatientName = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'savePatientName',
      description:
        "Save the signed-in patient's full name exactly as they wrote it. Needed before a booking can be confirmed.",
      schema: z.object({ fullName: z.string().trim().min(2).max(120) }),
    },
    async ({ fullName }) => {
      const ctx = patientContext(session);
      const savedName = await services.patients.saveOwnName(ctx, fullName);
      return session.holds.length > 0
        ? {
            savedName,
            next: 'A time is held for this patient. If they already said yes to it, call confirmBooking now; otherwise ask them to confirm it. Never say it is booked before confirmBooking succeeds.',
          }
        : { savedName };
    },
  );
