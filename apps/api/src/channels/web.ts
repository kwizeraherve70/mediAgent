import { Router, type Request, type RequestHandler, type Response } from 'express';

import type { ConversationModel as Conversation, Prisma } from '@mediagent/db';
import {
  hospitalSlugSchema,
  sendChatMessageSchema,
  startChatSchema,
  VISITOR_TOKEN_HEADER,
  type ChatHistoryResponse,
  type ChatStreamEvent,
  type StartChatResponse,
} from '@mediagent/shared';

import type { Agent } from '@/agent/graph';
import { AppError } from '@/lib/errors';
import type { TokenSigner } from '@/lib/jwt';
import type { Logger } from '@/lib/logger';
import type { RateLimiter } from '@/lib/rate-limiter';
import { rateLimit } from '@/middleware/rate-limit';
import {
  toChatConversationDto,
  toChatMessageDto,
  type ConversationsService,
} from '@/modules/conversations/service';
import type { PublicBookingService } from '@/modules/public-booking/service';

export interface WebChatDeps {
  /** Null when no Groq key is configured: the chat answers 503 AGENT_UNAVAILABLE. */
  agent: Agent | null;
  directory: PublicBookingService;
  conversations: ConversationsService;
  signer: TokenSigner;
  rateLimiter: RateLimiter;
  logger: Logger;
}

/** Keeps proxies from closing a quiet stream while the model thinks. */
const HEARTBEAT_MS = 15_000;

const agentUnavailable = () =>
  new AppError(
    'AGENT_UNAVAILABLE',
    503,
    'The booking assistant is not available right now. You can still book online.',
  );

/**
 * The web chat channel, mounted at /public/hospitals/:slug/chat. It only translates HTTP into
 * agent turns and back (no business logic):
 *   POST /conversations                              start (visitor token returned once)
 *   GET  /conversations/:conversationId/messages      history
 *   POST /conversations/:conversationId/messages      send; answers with server-sent events
 * Ownership is the visitor token (`x-visitor-token`); a patient access token, when sent, links
 * the conversation to that verified patient.
 */
export function createWebChatRouter(deps: WebChatDeps): Router {
  const { agent, directory, conversations, signer, logger } = deps;

  const hospitalOf = (req: Request) =>
    directory.hospitalBySlug(hospitalSlugSchema.parse(req.params.slug));

  /** The signed-in patient of this hospital, if the request carries their token. */
  async function patientOf(req: Request, hospitalId: string): Promise<string | null> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    const claims = await signer.verify(header.slice('Bearer '.length));
    return claims.typ === 'patient' && claims.hid === hospitalId ? claims.sub : null;
  }

  async function ownedConversation(req: Request, hospitalId: string): Promise<Conversation> {
    const token = req.get(VISITOR_TOKEN_HEADER);
    if (!token) throw new AppError('VISITOR_TOKEN_REQUIRED', 401, 'Missing conversation token');
    const conversation = await conversations.findByVisitorToken(hospitalId, token);
    if (!conversation || conversation.id !== req.params.conversationId) {
      throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found');
    }
    return conversation;
  }

  const start: RequestHandler = async (req, res) => {
    if (!agent) throw agentUnavailable();
    const { locale } = startChatSchema.parse(req.body ?? {});
    const hospital = await hospitalOf(req);
    const patientId = await patientOf(req, hospital.id);
    const { conversation, visitorToken } = await conversations.startWeb(hospital.id, {
      locale,
      ...(patientId && { patientId }),
    });
    const body: StartChatResponse = {
      conversation: toChatConversationDto(conversation),
      visitorToken,
    };
    res.status(201).json(body);
  };

  const history: RequestHandler = async (req, res) => {
    const hospital = await hospitalOf(req);
    const conversation = await ownedConversation(req, hospital.id);
    const messages = await conversations.history(hospital.id, conversation.id);
    const body: ChatHistoryResponse = {
      conversation: toChatConversationDto(conversation),
      messages: messages.map(toChatMessageDto),
    };
    res.json(body);
  };

  const send: RequestHandler = async (req, res) => {
    const { text } = sendChatMessageSchema.parse(req.body);
    const hospital = await hospitalOf(req);
    let conversation = await ownedConversation(req, hospital.id);
    const patientId = await patientOf(req, hospital.id);

    if (conversation.patientId && patientId && conversation.patientId !== patientId) {
      throw new AppError('CONVERSATION_OWNED', 403, 'This conversation belongs to another patient');
    }
    if (!conversation.patientId && patientId) {
      conversation = await conversations.attachPatient(hospital.id, conversation.id, patientId);
    }
    if (conversation.state === 'CLOSED') {
      throw new AppError('CONVERSATION_CLOSED', 409, 'This conversation is closed');
    }
    if (conversation.state === 'AI' && !agent) throw agentUnavailable();

    const release = await conversations.lockTurn(hospital.id, conversation.id);
    if (!release) {
      throw new AppError('TURN_IN_PROGRESS', 409, 'Please wait for the reply to your last message');
    }

    const stream = openEventStream(res);
    try {
      const patientMessage = await conversations.addMessage(hospital.id, conversation.id, {
        role: 'PATIENT',
        content: text,
      });
      stream.send({ type: 'accepted', message: toChatMessageDto(patientMessage) });

      if (conversation.state === 'HUMAN' || !agent) {
        // A receptionist is answering (Phase 7); the assistant stays quiet.
        stream.send({ type: 'waiting', conversation: toChatConversationDto(conversation) });
        return;
      }

      // Identity for the agent: the verified patient only when this request proves it.
      const verifiedPatient =
        conversation.patientId && conversation.patientId === patientId ? patientId : null;
      const result = await agent.runTurn({
        conversation: {
          id: conversation.id,
          hospitalId: hospital.id,
          locale: conversation.locale,
          channel: 'WEB',
          patientId: verifiedPatient,
        },
        hospital: { name: hospital.name, timeZone: hospital.timezone },
        patientName: verifiedPatient
          ? await conversations.patientName(hospital.id, verifiedPatient)
          : null,
        text,
        onProgress: (tool) => stream.send({ type: 'progress', tool }),
      });

      const reply = await conversations.addMessage(hospital.id, conversation.id, {
        role: 'ASSISTANT',
        content: result.reply,
        ...(result.toolLog.length > 0 && {
          toolCalls: result.toolLog as unknown as Prisma.InputJsonValue,
        }),
      });
      const latest = await conversations.get(hospital.id, conversation.id);
      stream.send({
        type: 'reply',
        message: toChatMessageDto(reply),
        conversation: toChatConversationDto(latest),
        ui: result.ui,
        emergency: result.emergency,
      });
    } catch (error) {
      logger.error({ err: error, conversationId: conversation.id }, 'web chat turn failed');
      stream.send(
        error instanceof AppError
          ? { type: 'error', code: error.code, message: error.message }
          : {
              type: 'error',
              code: 'CHAT_FAILED',
              message: 'Something went wrong. Please try again.',
            },
      );
    } finally {
      await release().catch((err: unknown) =>
        logger.error({ err, conversationId: conversation.id }, 'failed to release chat turn'),
      );
      stream.close();
    }
  };

  const byConversation = (req: Request) => String(req.params.conversationId);
  const router = Router({ mergeParams: true });
  router.post(
    '/conversations',
    rateLimit(deps.rateLimiter, { name: 'chat-start', limit: 10, windowSeconds: 600 }),
    start,
  );
  router.get('/conversations/:conversationId/messages', history);
  router.post(
    '/conversations/:conversationId/messages',
    rateLimit(deps.rateLimiter, { name: 'chat-ip', limit: 40, windowSeconds: 600 }),
    rateLimit(deps.rateLimiter, {
      name: 'chat-conversation',
      limit: 20,
      windowSeconds: 600,
      key: byConversation,
    }),
    send,
  );
  return router;
}

/** Server-sent events over the response; every stream ends with a `done` event. */
function openEventStream(res: Response) {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  const send = (event: ChatStreamEvent) => {
    if (!res.writableEnded) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  return {
    send,
    close() {
      clearInterval(heartbeat);
      send({ type: 'done' });
      res.end();
    },
  };
}
