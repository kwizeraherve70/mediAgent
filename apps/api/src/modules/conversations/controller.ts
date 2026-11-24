import type { Request, RequestHandler } from 'express';
import { z } from 'zod';

import {
  linkConversationPatientSchema,
  listInboxQuerySchema,
  staffChatMessageSchema,
  type InboxStreamEvent,
} from '@mediagent/shared';

import type { Logger } from '@/lib/logger';
import { openEventStream } from '@/lib/sse';
import { getTenant } from '@/middleware/guards';

import type { ConversationChange, ConversationEvents } from './events';
import type { ConversationsService, StaffActor } from './service';

const idParam = z.uuid();

/** A live stream ends after this long; the client reconnects with a fresh access token. */
export const INBOX_STREAM_MAX_MS = 10 * 60_000;

export function createConversationsController(deps: {
  service: ConversationsService;
  events: ConversationEvents;
  logger: Logger;
  streamMaxMs?: number;
}) {
  const { service, events, logger } = deps;
  const streamMaxMs = deps.streamMaxMs ?? INBOX_STREAM_MAX_MS;

  const actorOf = (req: Request): StaffActor => {
    const tenant = getTenant(req);
    return { hospitalId: tenant.hospitalId, userId: tenant.actorId };
  };
  const conversationId = (req: Request) => idParam.parse(req.params.conversationId);
  const detail = (req: Request) =>
    service.inboxDetail(getTenant(req).hospitalId, conversationId(req));

  return {
    list: (async (req, res) => {
      const { view } = listInboxQuerySchema.parse(req.query);
      res.json({ items: await service.listInbox(getTenant(req).hospitalId, view) });
    }) satisfies RequestHandler,

    get: (async (req, res) => {
      res.json(await detail(req));
    }) satisfies RequestHandler,

    takeOver: (async (req, res) => {
      await service.takeOver(actorOf(req), conversationId(req));
      res.json(await detail(req));
    }) satisfies RequestHandler,

    handBack: (async (req, res) => {
      await service.handBack(actorOf(req), conversationId(req));
      res.json(await detail(req));
    }) satisfies RequestHandler,

    close: (async (req, res) => {
      await service.closeByStaff(actorOf(req), conversationId(req));
      res.json(await detail(req));
    }) satisfies RequestHandler,

    linkPatient: (async (req, res) => {
      const { patientId } = linkConversationPatientSchema.parse(req.body);
      await service.linkPatient(actorOf(req), conversationId(req), patientId);
      res.json(await detail(req));
    }) satisfies RequestHandler,

    review: (async (req, res) => {
      await service.markReviewed(actorOf(req), conversationId(req));
      res.json(await detail(req));
    }) satisfies RequestHandler,

    send: (async (req, res) => {
      const { text } = staffChatMessageSchema.parse(req.body);
      const actor = actorOf(req);
      const message = await service.sendStaffMessage(actor, conversationId(req), text);
      res.status(201).json(await service.inboxMessage(actor.hospitalId, message.id));
    }) satisfies RequestHandler,

    /**
     * Live inbox: every change in this hospital's conversations, as server-sent events, in the
     * order they happened. Ends after `streamMaxMs` so access is re-checked on reconnect.
     */
    events: (async (req, res) => {
      const { hospitalId } = getTenant(req);
      let unsubscribe = () => undefined as void;
      const stream = openEventStream<InboxStreamEvent>(res, { onClose: () => unsubscribe() });
      let queue = Promise.resolve();

      const push = async (change: ConversationChange) => {
        if (change.kind === 'message') {
          const message = await service.inboxMessage(hospitalId, change.messageId);
          if (message) {
            stream.send({ type: 'message', conversationId: change.conversationId, message });
          }
        }
        // A new message also moves the conversation (last line, last activity).
        stream.send({
          type: 'conversation',
          conversation: await service.inboxConversation(hospitalId, change.conversationId),
        });
      };

      unsubscribe = events.subscribe(hospitalId, (change) => {
        queue = queue
          .then(() => (stream.closed ? undefined : push(change)))
          .catch((error: unknown) =>
            logger.warn({ err: error, change }, 'inbox stream could not send a change'),
          );
      });
      const timer = setTimeout(() => stream.close(), streamMaxMs);
      res.on('close', () => clearTimeout(timer));
      stream.send({ type: 'ready' });
    }) satisfies RequestHandler,
  };
}
