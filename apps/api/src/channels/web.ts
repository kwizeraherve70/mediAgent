import { Router, type Request, type RequestHandler } from 'express';

import type {
  ConversationModel as Conversation,
  MessageModel as Message,
  Prisma,
} from '@mediagent/db';
import {
  hospitalSlugSchema,
  sendChatMessageSchema,
  startChatSchema,
  VISITOR_TOKEN_HEADER,
  type ChatHistoryResponse,
  type ChatLiveEvent,
  type ChatStreamEvent,
  type StartChatResponse,
} from '@mediagent/shared';

import type { Agent } from '@/agent/graph';
import { AppError } from '@/lib/errors';
import type { TokenSigner } from '@/lib/jwt';
import type { Logger } from '@/lib/logger';
import type { RateLimiter } from '@/lib/rate-limiter';
import { openEventStream } from '@/lib/sse';
import { rateLimit } from '@/middleware/rate-limit';
import type { ConversationEvents } from '@/modules/conversations/events';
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
  /** Live changes, for the patient's events stream (a receptionist's replies). */
  events: ConversationEvents;
  /** How long a live stream stays open before the browser reconnects. */
  streamMaxMs?: number;
  signer: TokenSigner;
  rateLimiter: RateLimiter;
  logger: Logger;
}

/** A live stream ends after this long; the browser reconnects and reads the history again. */
const LIVE_STREAM_MAX_MS = 10 * 60_000;
/** Hand-back note: at most this many lines, each shortened to this many characters. */
const HANDOVER_LINES = 16;
const HANDOVER_LINE_LENGTH = 400;

/**
 * What the assistant missed while a receptionist handled the chat: the lines since its last
 * reply, if the chat was handed back since then. Null when there is nothing to tell.
 */
export function handoverTranscript(messages: Message[], currentMessageId: string): string | null {
  const lastReply = messages.findLastIndex((m) => m.role === 'ASSISTANT');
  const missed = messages.slice(lastReply + 1).filter((m) => m.id !== currentMessageId);
  if (!missed.some((m) => m.role === 'SYSTEM' && m.event === 'STAFF_LEFT')) return null;
  const lines = missed
    .filter((m) => m.role === 'PATIENT' || m.role === 'STAFF')
    .map((m) => {
      const text = m.content.replace(/\s+/g, ' ').trim().slice(0, HANDOVER_LINE_LENGTH);
      return `${m.role === 'PATIENT' ? 'Patient' : 'Reception'}: ${text}`;
    })
    .slice(-HANDOVER_LINES);
  return lines.length > 0 ? lines.join('\n') : null;
}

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
 *   GET  /conversations/:conversationId/events        live: a receptionist's replies and state
 * Ownership is the visitor token (`x-visitor-token`); a patient access token, when sent, links
 * the conversation to that verified patient.
 */
export function createWebChatRouter(deps: WebChatDeps): Router {
  const { agent, directory, conversations, events, signer, logger } = deps;
  const streamMaxMs = deps.streamMaxMs ?? LIVE_STREAM_MAX_MS;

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

    const stream = openEventStream<ChatStreamEvent>(res);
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
      const handover = handoverTranscript(
        await conversations.history(hospital.id, conversation.id),
        patientMessage.id,
      );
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
        ...(handover && { handover }),
        onProgress: (tool) => stream.send({ type: 'progress', tool }),
      });

      const reply = await conversations.addMessage(hospital.id, conversation.id, {
        role: 'ASSISTANT',
        content: result.reply,
        ...(result.toolLog.length > 0 && {
          toolCalls: result.toolLog as unknown as Prisma.InputJsonValue,
        }),
        ...(result.guardrail && { event: result.guardrail }),
      });
      if (result.guardrail) {
        await conversations.flagForReview(hospital.id, conversation.id, result.guardrail);
      }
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
      stream.send({ type: 'done' });
      stream.close();
    }
  };

  /** What happens in the conversation outside the patient's own requests, live. */
  const live: RequestHandler = async (req, res) => {
    const hospital = await hospitalOf(req);
    const conversation = await ownedConversation(req, hospital.id);
    let unsubscribe = () => undefined as void;
    const stream = openEventStream<ChatLiveEvent>(res, { onClose: () => unsubscribe() });
    let queue = Promise.resolve();
    unsubscribe = events.subscribe(hospital.id, (change) => {
      if (change.conversationId !== conversation.id) return;
      queue = queue
        .then(async () => {
          if (stream.closed) return;
          if (change.kind === 'message') {
            const message = await conversations.message(hospital.id, change.messageId);
            if (message) stream.send({ type: 'message', message: toChatMessageDto(message) });
            return;
          }
          const latest = await conversations.get(hospital.id, conversation.id);
          stream.send({ type: 'conversation', conversation: toChatConversationDto(latest) });
          if (latest.state === 'CLOSED') stream.close();
        })
        .catch((error: unknown) =>
          logger.warn({ err: error, conversationId: conversation.id }, 'chat stream failed'),
        );
    });
    const timer = setTimeout(() => stream.close(), streamMaxMs);
    res.on('close', () => clearTimeout(timer));
    stream.send({ type: 'ready' });
  };

  const byConversation = (req: Request) => String(req.params.conversationId);
  const router = Router({ mergeParams: true });
  router.post(
    '/conversations',
    rateLimit(deps.rateLimiter, { name: 'chat-start', limit: 10, windowSeconds: 600 }),
    start,
  );
  router.get('/conversations/:conversationId/messages', history);
  router.get(
    '/conversations/:conversationId/events',
    rateLimit(deps.rateLimiter, { name: 'chat-live', limit: 60, windowSeconds: 600 }),
    live,
  );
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
