import { Router } from 'express';

import type { Logger } from '@/lib/logger';
import { requireRole } from '@/middleware/guards';

import { createConversationsController } from './controller';
import type { ConversationEvents } from './events';
import type { ConversationsService } from './service';

/**
 * The reception inbox, mounted at /hospitals/:hospitalId/conversations. Reception and admins.
 *   GET  /?view=attention|recent|review|closed   conversations (≤ 100)
 *   GET  /events                                 live changes (server-sent events)
 *   GET  /:conversationId                        conversation + messages with tool calls
 *   POST /:conversationId/takeover               AI → HUMAN, assigned to the caller
 *   POST /:conversationId/handback               HUMAN → AI, handoff request answered
 *   POST /:conversationId/close                  → CLOSED
 *   POST /:conversationId/messages { text }      reply (HUMAN, caller assigned)
 *   POST /:conversationId/review                 mark the flagged work reviewed
 *   POST /:conversationId/patient { patientId }  link the chat to the patient reception confirmed
 */
export function createConversationsRouter(deps: {
  service: ConversationsService;
  events: ConversationEvents;
  logger: Logger;
  streamMaxMs?: number;
}): Router {
  const c = createConversationsController(deps);
  const desk = requireRole('RECEPTIONIST', 'HOSPITAL_ADMIN');

  const router = Router({ mergeParams: true });
  router.use(desk);
  router.get('/', c.list);
  router.get('/events', c.events);
  router.get('/:conversationId', c.get);
  router.post('/:conversationId/takeover', c.takeOver);
  router.post('/:conversationId/handback', c.handBack);
  router.post('/:conversationId/close', c.close);
  router.post('/:conversationId/messages', c.send);
  router.post('/:conversationId/review', c.review);
  router.post('/:conversationId/patient', c.linkPatient);
  return router;
}
