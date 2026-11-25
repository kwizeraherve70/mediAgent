import { z } from 'zod';

import { defineTool, type AgentServices, type AgentSession } from './context';

/**
 * Flags the conversation for the reception team. Emergencies are detected by the guardrail
 * before the model runs, so the model cannot pick EMERGENCY here.
 */
export const requestHuman = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'requestHuman',
      description:
        'Ask a receptionist to take over: when the patient asks for a person, when the request is outside appointment scheduling, or when you are not sure how to help.',
      schema: z.object({
        reason: z.enum(['PATIENT_REQUEST', 'OUT_OF_SCOPE', 'LOW_CONFIDENCE']),
      }),
    },
    async ({ reason }) => {
      await services.conversations.flagForHandoff(
        session.hospitalId,
        session.conversationId,
        reason,
      );
      return {
        flagged: true,
        next:
          session.bookingChannel !== 'VOICE'
            ? 'Tell the patient a receptionist will reply in this chat as soon as possible.'
            : session.canTransfer
              ? 'Tell the caller you are connecting them to reception now.'
              : 'Tell the caller a receptionist will call them back on this number as soon as possible.',
      };
    },
  );
