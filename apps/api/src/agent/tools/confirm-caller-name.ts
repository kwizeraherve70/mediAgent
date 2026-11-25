import { z } from 'zod';

import {
  defineTool,
  MAX_NAME_ATTEMPTS,
  ToolRefusal,
  type AgentServices,
  type AgentSession,
} from './context';

/** Lowercase words without accents or punctuation: "Éric  HABIMANA-K." → ["eric", "habimana", "k"]. */
export function nameWords(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
}

/**
 * The spoken name matches the record when every word of the record's name was said, in any
 * order ("Habimana Eric" = "Eric Habimana"). One-letter words (initials) are ignored.
 */
export function namesMatch(recorded: string, spoken: string): boolean {
  const required = nameWords(recorded).filter((w) => w.length > 1);
  const said = new Set(nameWords(spoken));
  return required.length > 0 && required.every((w) => said.has(w));
}

/**
 * Voice only: the caller ID matches one patient; the caller proves it is them by saying their
 * full name. The tool never reveals the name on record. Two wrong names → reception.
 */
export const confirmCallerName = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'confirmCallerName',
      description:
        'Phone calls only: check the full name the caller gave against the patient registered with their phone number, before anything personal (booking, their appointments).',
      schema: z.object({ fullName: z.string().min(2).max(120) }),
    },
    async ({ fullName }) => {
      if (session.patientId) return { confirmed: true, next: 'The caller is already confirmed.' };
      const candidate = session.callerCandidateId;
      const attempts = session.nameAttempts ?? 0;
      if (!candidate || attempts >= MAX_NAME_ATTEMPTS) {
        throw new ToolRefusal(
          'CANNOT_CONFIRM_CALLER',
          'This caller cannot be confirmed by name. Do not ask again; offer to connect them with reception.',
        );
      }
      const recorded = await services.conversations.patientName(session.hospitalId, candidate);
      if (recorded && namesMatch(recorded, fullName)) {
        await services.conversations.attachPatient(
          session.hospitalId,
          session.conversationId,
          candidate,
        );
        session.patientId = candidate;
        return {
          confirmed: true,
          next: 'Confirmed. You can now help with their bookings and appointments.',
        };
      }
      session.nameAttempts = attempts + 1;
      if (session.nameAttempts >= MAX_NAME_ATTEMPTS) {
        await services.conversations.flagForHandoff(
          session.hospitalId,
          session.conversationId,
          'IDENTITY_UNCLEAR',
        );
        throw new ToolRefusal(
          'NAME_NOT_CONFIRMED',
          'The name does not match and no tries are left. Do not ask again and do not say whose number it is; offer to connect them with reception.',
        );
      }
      throw new ToolRefusal(
        'NAME_NOT_CONFIRMED',
        'The name does not match the record for this number. Ask them once more for their full name as registered. Never say the registered name.',
      );
    },
  );
